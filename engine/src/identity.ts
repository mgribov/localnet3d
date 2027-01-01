/** Which addresses and hardware addresses are one host, and what it is called. */
import { inRange, isLinkLocal, isMadeUp, isOneHost, isOneMac, isPrivate, isV6, sortAddresses, toRange } from "./addresses.ts";
import type { Range } from "./addresses.ts";
import type { HostKind } from "./facts.ts";
import type { ShapeName } from "./shapes.ts";
import { guessKind } from "./makers.ts";

export interface GroupSetting { name: string; ranges: string[]; /** on the same cable or Wi-Fi, so hardware addresses are the devices' own */ direct?: boolean }
export interface HostSetting {
  /** an address, a hardware address, or a name */
  match: string;
  name?: string; kind?: HostKind; private?: boolean; shape?: ShapeName;
  /** its checks are about the internet connection itself, and color the gate */
  gate?: boolean;
  /** its link may be slow or down while it sleeps */
  sleeper?: boolean;
  /** its Bluetooth address, or the number of a beacon it sends */
  bluetooth?: string;
  /** other addresses and hardware addresses of the same device */
  also?: string[];
  /** the link speed it should have, in bits per second */
  link?: number;
}
export interface KnownHost { id: string; macs: string[];
  /** with the time each was last seen */
  addresses: ([string, number] | string)[]; names: [string, string][]; kinds: [string, HostKind][]; maker?: string; label?: string;
  /** the fastest link it had, and on which switch port */
  best?: { port: string; speed: number } | number;
  /** the setting that made it private. It stays so with another address. */
  hiddenBy?: string; /** other identities it announces */ aliases?: string[]; /** it has answered or said something itself, and was not only asked for */ spoke?: true; /** ids of those who asked for it, while it hasn't */ asked?: string[]; first: number; last: number }

export interface Entry extends Omit<KnownHost, "macs" | "addresses" | "names" | "kinds" | "aliases"> {
  macs: Set<string>; addresses: Map<string, number>;
  /** input id -> value */
  names: Map<string, string>; kinds: Map<string, HostKind>; sources: Map<string, number>;
  why?: string;
  aliases: Set<string>;
  /** input id -> a name somebody gave it there */
  given: Map<string, string>;
}

const DAY = 86_400_000, RECENT = 600_000;
/** Addresses outside of the own networks that somebody asked for, and that never answered. */
export const UNANSWERED = "Never answered";
export const INTERNET = "Internet", OTHER = "Other local";

export class HostBook {
  readonly entries = new Map<string, Entry>();
  private byAddress = new Map<string, Entry>();
  private byMac = new Map<string, Entry>();
  private byAlias = new Map<string, Entry>();
  private routers = new Set<string>();
  private groups: { name: string; direct: boolean; ranges: Range[] }[];
  private ranges: Range[];
  /** set by the engine: moves everything known about one host to another */
  onJoin: (from: string, to: string) => void = () => {};
  /** set by the engine: an address belongs to another host now */
  onMove: (address: string, from: string, to: string) => void = () => {};

  private settings: HostSetting[];
  private order: string[];

  constructor(groups: GroupSetting[], settings: HostSetting[], order: string[], known: KnownHost[] = []) {
    this.settings = settings;
    this.order = order;
    this.groups = groups.map((g) => ({ name: g.name, direct: !!g.direct, ranges: g.ranges.map((r) => toRange(r)).filter((r) => r !== undefined) }));
    this.ranges = this.groups.flatMap((g) => g.ranges);
    for (const k of known) {
      const { aliases = [], ...own } = k, e: Entry = { ...own, aliases: new Set(aliases), given: new Map(), macs: new Set(k.macs), addresses: new Map(k.addresses.map((a) => (typeof a === "string" ? [a, k.last] : a))), names: new Map(k.names), kinds: new Map(k.kinds), sources: new Map() };
      this.entries.set(e.id, e);
      for (const m of e.macs) this.byMac.set(m, e);
      for (const a of e.aliases) this.byAlias.set(a, e);
      for (const a of e.addresses.keys()) this.byAddress.set(a, e);
    }
  }

  known(): KnownHost[] {
    return [...this.entries.values()].filter((e) => this.group(e) !== INTERNET || e.label)
      .map(({ sources: _, why: __, given: ___, aliases, ...e }) => ({ ...e, ...(aliases.size && { aliases: [...aliases] }), macs: [...e.macs], addresses: [...e.addresses], names: [...e.names], kinds: [...e.kinds] }));
  }

  isHost(address: string): boolean { return isOneHost(address, this.ranges); }
  find(address: string): Entry | undefined { return this.byAddress.get(address); }
  /** Two that turned out to be one device. */
  unite(a: Entry, b: Entry): Entry { return a === b ? a : this.join(a, b); }
  /** Puts together what the settings say is one. */
  uniteAll(): void { for (const s of this.settings) if (s.also?.length) { const at = (x: string) => this.byMac.get(x.toLowerCase()) ?? this.byAddress.get(x.toLowerCase()); let e = at(s.match) ?? [...this.entries.values()].find((x) => this.setting(x)?.match === s.match); for (const x of s.also) { const o = at(x); if (e && o) e = this.unite(e, o); } } }

  /** Notes another identity. The device that said so last has it. */
  name(e: Entry, alias: string): void { const old = this.byAlias.get(alias); if (old === e) return; old?.aliases.delete(alias); if (e.aliases.size >= 24) { const first = e.aliases.values().next().value!; e.aliases.delete(first); this.byAlias.delete(first); } e.aliases.add(alias); this.byAlias.set(alias, e); }
  /** Somebody who is known already, by what is surest first. */
  recognize(by: { alias?: string[] | undefined; mac?: string | undefined; address?: string | undefined }): Entry | undefined {
    const sure = by.alias?.map((a) => this.byAlias.get(a)).find((e) => e) ?? (by.mac ? this.byMac.get(by.mac) : undefined), there = by.address ? this.byAddress.get(by.address) : undefined;
    return sure ?? (there && (!by.mac || !there.macs.size) ? there : undefined); // with another hardware address, it is somebody else by now
  }
  findMac(mac: string): Entry | undefined { return this.byMac.get(mac); }

  /** The host with this address or hardware address, new if needed. Undefined for broadcasts and the like. */
  see(address: string | undefined, mac: string | undefined, at: number, source: string, routes = false, sure = false): Entry | undefined {
    if (address && !this.isHost(address)) return undefined;
    if (mac && !isOneMac(mac)) mac = undefined;
    if (!address && !mac) return undefined;
    if (mac && routes) this.routers.add(mac);
    if (mac && address && !sure && !this.owns(address, mac)) mac = undefined;
    let left: Entry | undefined;

    const byMac = mac ? this.byMac.get(mac) : undefined;
    let e = address ? this.byAddress.get(address) : byMac;
    if (e && mac && byMac !== e) {
      if (byMac && !e.macs.size) e = this.join(e, byMac); // first seen in traffic, now recognized
      else if (e.macs.size) { // the address belongs to another device now
        e.addresses.delete(address!);
        this.byAddress.delete(address!);
        left = e;
        e = byMac;
      }
    }
    e ??= byMac ?? this.create(mac ?? address!, at);
    if (address) { e.addresses.set(address, Math.max(at, e.addresses.get(address) ?? 0)); this.byAddress.set(address, e); if (left) this.onMove(address, left.id, e.id); }
    if (mac) { e.macs.add(mac); this.byMac.set(mac, e); }
    e.last = Math.max(e.last, at);
    e.sources.set(source, Math.max(e.sources.get(source) ?? 0, at));
    return e;
  }

  /** Whether a hardware address seen with an address is that host's own, or only that of the router in between. */
  private owns(address: string, mac: string): boolean {
    if (isLinkLocal(address) || this.groups.some((g) => g.direct && g.ranges.some((r) => inRange(address, r)))) return true;
    if (!isV6(address)) { this.routers.add(mac); return false; }
    return !this.routers.has(mac);
  }

  private create(id: string, at: number): Entry {
    while (this.entries.has(id)) id += "+"; // the address was another device's first name
    const e: Entry = { id, macs: new Set(), addresses: new Map(), names: new Map(), given: new Map(), aliases: new Set(), kinds: new Map(), sources: new Map(), first: at, last: at };
    this.entries.set(id, e);
    return e;
  }

  private join(from: Entry, to: Entry): Entry {
    const [keep, drop] = from.first < to.first ? [from, to] : [to, from];
    for (const [a, t] of drop.addresses) { keep.addresses.set(a, Math.max(t, keep.addresses.get(a) ?? 0)); this.byAddress.set(a, keep); }
    for (const m of drop.macs) { keep.macs.add(m); this.byMac.set(m, keep); }
    for (const [k, v] of drop.names) if (!keep.names.has(k)) keep.names.set(k, v);
    for (const a of drop.aliases) { keep.aliases.add(a); this.byAlias.set(a, keep); }
    for (const [k, v] of drop.given) if (!keep.given.has(k)) keep.given.set(k, v);
    for (const [k, v] of drop.kinds) if (!keep.kinds.has(k)) keep.kinds.set(k, v);
    for (const [k, v] of drop.sources) keep.sources.set(k, Math.max(v, keep.sources.get(k) ?? 0));
    keep.maker ??= drop.maker;
    keep.label ??= drop.label;
    keep.hiddenBy ??= drop.hiddenBy;
    keep.why ??= drop.why;
    if (drop.spoke) keep.spoke = true;
    this.entries.delete(drop.id);
    this.onJoin(drop.id, keep.id);
    return keep;
  }

  private remove(e: Entry): void {
    this.entries.delete(e.id);
    for (const a of e.aliases) if (this.byAlias.get(a) === e) this.byAlias.delete(a);
    for (const a of e.addresses.keys()) if (this.byAddress.get(a) === e) this.byAddress.delete(a);
    for (const m of e.macs) if (this.byMac.get(m) === e) this.byMac.delete(m);
  }

  /** Forgets hosts that have been silent for long, unless `keep` says otherwise. */
  forget(now: number, keep: (id: string) => boolean): string[] {
    const gone: string[] = [];
    for (const e of this.entries.values()) {
      // An address left behind a day ago is history, such as the ones IPv6 makes up for privacy.
      const newest = Math.max(...e.addresses.values());
      for (const [a, t] of e.addresses) if (newest - t > DAY) { e.addresses.delete(a); if (this.byAddress.get(a) === e) this.byAddress.delete(a); }
      const patience = this.group(e) === INTERNET ? 600_000 : this.phantom(e) ? 7 * DAY : 30 * DAY;
      if (now - e.last > patience && !keep(e.id)) { this.remove(e); gone.push(e.id); }
    }
    return gone;
  }

  faded(e: Entry, now: number): boolean { return now - e.last > DAY; }
  madeUp(e: Entry): boolean { return e.macs.size > 0 && [...e.macs].every(isMadeUp); }

  setting(e: Entry): HostSetting | undefined {
    const names = [...e.names.values()].flatMap((n) => { const l = n.toLowerCase(); return [l, l.split(".")[0]!]; });
    const all = this.settings.filter(({ match }) => { const m = match.toLowerCase(); return e.macs.has(m) || e.addresses.has(m) || names.includes(m); });
    // One may name it and another hide it. Where two say different things, the first one counts.
    const found = all.length > 1 ? all.reduceRight((sum, s) => ({ ...sum, ...s })) : all[0], hides = all.find((s) => s.private);
    if (found && hides) found.private = true;
    if (hides) e.hiddenBy = hides.match;
    if (found?.private || !e.hiddenBy) return found;
    // Hidden earlier, by an address it no longer has. Privacy must not depend on that.
    const before = this.settings.find((s) => s.match === e.hiddenBy && s.private);
    if (!before) { delete e.hiddenBy; return found; }
    return { ...before, ...found, private: true };
  }

  /** Only asked for so far, at an address outside of the own networks. Nobody may be there at all. */
  phantom(e: Entry): boolean { return !e.spoke && !e.macs.size && !this.setting(e) && this.group(e) === OTHER; }

  /** The addresses it uses at present, best first. */
  current(e: Entry): string[] {
    const newest = Math.max(...e.addresses.values());
    return sortAddresses([...e.addresses].filter(([, t]) => newest - t <= RECENT).map(([a]) => a));
  }

  /** Values by input, in the order of the settings. */
  private ranked<T>(values: Map<string, T>): T[] {
    const rank = (id: string) => { const i = this.order.indexOf(id); return i < 0 ? 1e6 : i; };
    return [...new Set([...values].sort((a, b) => rank(a[0]) - rank(b[0])).map(([, v]) => v))];
  }

  names(e: Entry): string[] {
    const own = this.setting(e)?.name;
    return [...new Set([...(own ? [own] : []), ...this.ranked(e.given), ...this.ranked(e.names)])];
  }

  kind(e: Entry): HostKind {
    return this.setting(e)?.kind ?? this.ranked(e.kinds).find((k) => k !== "unknown") ?? (e.maker ? guessKind(e.maker) : undefined)
      ?? (this.group(e) === INTERNET ? "internet" : "unknown");
  }

  group(e: Entry): string {
    const [first] = this.current(e);
    const direct = this.groups.find((g) => g.direct)?.name;
    if (!first) return direct ?? OTHER;
    const own = this.groups.find((g) => g.ranges.some((r) => inRange(first, r)));
    if (own) return own.name;
    if (e.macs.size && direct) return direct;
    return isPrivate(first) ? OTHER : INTERNET;
  }

  label(e: Entry): string {
    if (this.setting(e)?.private) {
      const k = this.kind(e), word = k === "phone" || k === "computer" ? k : "device";
      if (!e.label?.startsWith(word + " ")) {
        const taken = new Set([...this.entries.values()].map((x) => x.label));
        let n = 1;
        while (taken.has(`${word} ${n}`)) n++;
        e.label = `${word} ${n}`;
      }
      return e.label;
    }
    const [name] = this.names(e);
    // At home, "nas" says as much as "nas.home.example.com".
    if (name && this.group(e) !== INTERNET && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(name)) return name.split(".")[0]!;
    return name ?? this.current(e)[0] ?? [...e.macs][0] ?? e.id;
  }
}
