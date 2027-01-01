/** Turns facts into one picture of the network. It never reads a clock, disk or network itself: time is always passed in. */
import type { AboutFact, Fact } from "./facts.ts";
import { Health } from "./health.ts";
import { HostBook, INTERNET, UNANSWERED } from "./identity.ts";
import type { GroupSetting, HostSetting, KnownHost } from "./identity.ts";
import { sortAddresses } from "./addresses.ts";
import type { About, Host, Layer, Picture, TunnelDetail, Vain } from "./picture.ts";
import { GATE } from "./lines.ts";
import { Nearby } from "./nearby.ts";
import { Ports } from "./ports.ts";
import { USUAL } from "./shapes.ts";
import type { Shapes } from "./shapes.ts";
import { Traffic } from "./traffic.ts";
import { findTrouble } from "./trouble.ts";

export interface EngineOptions {
  /** in order: the first one counts when two say different things */
  inputs: { id: string; title: string; staleAfter: number; limits?: string }[];
  groups: GroupSetting[];
  hosts: HostSetting[];
  /** other shapes for kinds than the usual ones */
  shapes?: Partial<Shapes>;
  /** who owns an internet address */
  owner?: (address: string) => string | undefined;
  /** from known() of an earlier run */
  known?: KnownHost[];
}
interface Hearing { title: string; staleAfter: number; limits?: string; first?: number; last?: number; failed?: { reason: string; since: number }; staleSince?: number }

const DAY = 86_400_000;
export class Engine {
  readonly shapes: Shapes;
  readonly book: HostBook;
  readonly traffic: Traffic;
  readonly health = new Health();
  readonly ports = new Ports();
  private inputs: Map<string, Hearing>;
  private owner: (address: string) => string | undefined;
  private links = new Map<string, string>();
  private slowSince = new Map<string, number>();
  private now = 0;
  private started: number | undefined;
  /** host -> source and its id of the device -> what it said last */
  private nearby = new Nearby();
  /** host -> whom it asked for in vain */
  private vain = new Map<string, Map<string, Vain>>();
  private settings: HostSetting[];
  private about = new Map<string, Map<string, AboutFact>>();
  /** told when one host turned out to be another */
  onJoin: (from: string, to: string) => void = () => {};

  constructor(options: EngineOptions) {
    this.owner = options.owner ?? (() => undefined);
    this.shapes = { ...USUAL, ...options.shapes };
    const order = options.inputs.map((i) => i.id);
    this.inputs = new Map(options.inputs.map((i) => [i.id, { title: i.title, staleAfter: i.staleAfter, ...(i.limits && { limits: i.limits }) }]));
    this.settings = options.hosts;
    this.book = new HostBook(options.groups, options.hosts, order, options.known);
    this.traffic = new Traffic({ stale: (s) => this.stale(s), rank: (s) => { const i = order.indexOf(s); return i < 0 ? 1e6 : i; },
      heard: (s) => this.inputs.get(s)?.last ?? 0, staleAfter: (s) => this.inputs.get(s)?.staleAfter ?? 30_000 });
    this.book.onMove = (address, from, to) => this.health.move(address, from, to);
    this.book.onJoin = (from, to) => { this.traffic.join(from, to); this.health.join(from, to); const old = this.about.get(from); if (old) { this.about.set(to, new Map([...old, ...(this.about.get(to) ?? [])])); this.about.delete(from); } for (const e of this.book.entries.values()) if (e.asked?.includes(from)) e.asked = [...new Set(e.asked.map((x) => (x === from ? to : x)))];
      const asked = this.vain.get(from); if (asked) { this.vain.set(to, new Map([...asked, ...(this.vain.get(to) ?? [])])); this.vain.delete(from); } this.onJoin(from, to); };
  }

  private setNow(now: number): void {
    this.started ??= now;
    if (now < this.now - 60_000) { // the clock was set back
      for (const i of this.inputs.values()) if (i.last !== undefined && i.last > now) i.last = now;
      this.started = Math.min(this.started, now);
      this.traffic.rewind();
      this.now = now;
    } else this.now = Math.max(this.now, now);
  }

  /** An input spoke, even if it had nothing new. */
  heard(source: string, now: number): void {
    this.setNow(now);
    const i = this.inputs.get(source);
    if (!i) return;
    i.first ??= now;
    i.last = Math.max(i.last ?? 0, now);
    delete i.failed;
  }

  failed(source: string, reason: string, now: number): void {
    const i = this.inputs.get(source);
    if (i) i.failed = { reason, since: i.failed?.since ?? now };
  }

  stale(source: string): boolean {
    const i = this.inputs.get(source);
    return !!i && (!!i.failed || (i.last !== undefined && this.now - i.last > i.staleAfter));
  }

  apply(facts: Fact[], now: number): void {
    this.setNow(now);
    for (const f of facts) {
      this.heard(f.source, now);
      switch (f.fact) {
        case "host": {
          let e = this.book.see(f.address, f.mac, f.at, f.source, f.kind === "router", f.sure);
          if (!e) break;
          // One that has an address of its own is a device of its own.
          for (const m of f.also ?? []) { const port = this.book.see(undefined, m, f.at, f.source); if (port && port !== e && !port.addresses.size) e = this.book.unite(e, port); }
          e.spoke = true;
          if (f.name) e.names.set(f.source, f.name);
          if (f.kind) { e.kinds.set(f.source, f.kind); if (f.why) e.why = f.why; }
          if (f.maker) e.maker = f.maker;
          for (const a of f.alias ?? []) this.book.name(e, a);
          break;
        }
        case "about": {
          const e = this.book.recognize(f);
          if (!e) break;
          e.sources.set(f.source, Math.max(f.at, e.sources.get(f.source) ?? 0));
          if (f.name && f.given) e.given.set(f.source, f.name); else if (f.name) { e.given.delete(f.source); e.names.set(f.source, f.name); }
          if (f.kind) { e.kinds.set(f.source, f.kind); if (f.why) e.why ??= f.why; }
          if (f.maker) e.maker ??= f.maker;
          const all = this.about.get(e.id) ?? this.about.set(e.id, new Map()).get(e.id)!;
          all.set(`${f.source} ${f.id}`, f);
          break;
        }
        case "traffic": {
          const a = this.book.see(f.a.address, f.a.mac, f.to, f.source), b = this.book.see(f.b.address, f.b.mac, f.to, f.source);
          if (!a || !b) break;
          if (f.bytesAB > 0) a.spoke = true;
          if (f.bytesBA > 0) b.spoke = true;
          this.traffic.add(f, a.id, b.id, now);
          for (const [asker, asked, end] of [[a, b, f.b], [b, a, f.a]] as const) if (this.book.phantom(asked) && !this.book.phantom(asker)) {
            if (!asked.asked?.includes(asker.id)) asked.asked = [...(asked.asked ?? []), asker.id].slice(-8);
            const list = this.vain.get(asker.id) ?? this.vain.set(asker.id, new Map()).get(asker.id)!, key = `${end.address} ${f.transport} ${end.port ?? ""}`;
            list.set(key, { address: end.address, ...(end.port !== undefined && { port: end.port }), transport: f.transport, first: list.get(key)?.first ?? f.to, last: f.to });
            if (list.size > 30) list.delete(list.keys().next().value!);
          }
          break;
        }
        case "health": {
          const e = this.book.see(f.host, undefined, f.at, f.source);
          if (!e) break;
          e.spoke = true; // somebody checks it, so it is meant to be there
          if (f.name) e.names.set(f.source, f.name);
          this.health.set(e.id, f);
          break;
        }
        case "port": {
          const e = this.book.see(f.device, undefined, f.at, f.source);
          if (e) this.ports.add(f, e.id);
          break;
        }
        case "link": {
          const e = this.book.see(f.address, undefined, f.at, f.source), via = this.book.see(f.behind, undefined, f.at, f.source);
          if (e) e.spoke = true;
          if (via) via.spoke = true;
          if (e && via && e !== via) this.links.set(e.id, via.id);
          break;
        }
        case "gone": {
          const e = this.book.find(f.host);
          if (e) this.health.remove(e.id, f.source, f.name, f.check);
          break;
        }
        case "nearby": this.nearby.add(f); break;
        case "packet":
          break; // used by playback
      }
    }
    if (facts.some((f) => f.fact === "port")) this.learnSpeeds();
  }

  /** The fastest link each host has had, to notice a slower one later. */
  private learnSpeeds(): void {
    for (const [id, port] of this.ports.picture((mac) => this.book.findMac(mac)?.id, new Map(), () => false).onPort) {
      const e = this.book.entries.get(id);
      const on = `${port.device} ${port.port}`, best = typeof e?.best === "object" && e.best.port === on ? e.best.speed : 0;
      if (e && port.up && port.speed > best) e.best = { port: on, speed: port.speed };
    }
  }

  tick(now: number): void {
    this.setNow(now);
    this.traffic.tick(now);
    this.nearby.tick(now);
    this.book.uniteAll();
    for (const [id, list] of this.vain) { for (const [k, v] of list) if (now - v.last > DAY || [...this.book.entries.values()].some((e) => e.spoke && e.addresses.has(v.address))) list.delete(k); if (!list.size) this.vain.delete(id); }
    this.ports.tick(now);
    const busy = new Set([...this.traffic.pairs.values()].flatMap((p) => [p.a, p.b]));
    for (const id of this.book.forget(now, (h) => this.health.has(h) || busy.has(h) || this.ports.isDevice(h))) { this.links.delete(id); this.about.delete(id); }
  }

  known(): KnownHost[] { return this.book.known(); }
  /** When an address was last heard, by any source. */
  seenAt(address: string): number | undefined { return this.book.find(address)?.addresses.get(address); }
  /** Whether every source that ever reported traffic is still doing so. */
  get wholeTraffic(): boolean { return this.traffic.whole; }
  /** Average speed over the last minute of every line in the local view. Undefined if nobody reports traffic now. */
  minutes(): Map<string, number> | undefined {
    const out = new Map<string, number>(), all = this.traffic.minutes(), far = (id: string) => { const e = this.book.entries.get(id); return !!e && this.book.group(e) === INTERNET; };
    if (!all) return undefined;
    for (const [id, rate] of all) {
      const p = this.traffic.pairs.get(id)!, a = far(p.a), b = far(p.b);
      if (a && b) continue;
      const line = a ? `${p.b}|${GATE}` : b ? `${p.a}|${GATE}` : id;
      out.set(line, (out.get(line) ?? 0) + rate);
    }
    return out;
  }
  past(): { id: string; a: string; b: string }[] { return this.traffic.past(); }
  detail(tunnel: string): TunnelDetail | undefined { return this.traffic.detail(tunnel, this.now); }

  private layers(): Layer[] {
    return [...this.inputs].map(([source, i]) => {
      const behind = this.traffic.lag(source);
      const base = { source, title: i.title, behind: behind > 30_000 ? behind : 0, ...(i.limits && { limits: i.limits }) };
      if (i.failed) return { ...base, state: "failed" as const, since: i.failed.since, reason: i.failed.reason };
      if (i.last === undefined) return this.started !== undefined && this.now - this.started > i.staleAfter
        ? { ...base, state: "stale" as const, since: this.started, reason: "nothing has come from it yet" } : { ...base, state: "waiting" as const, since: this.started ?? 0 };
      return this.stale(source) ? { ...base, state: "stale" as const, since: i.last } : { ...base, state: "live" as const, since: i.first! };
    });
  }

  /** What is still said: a device that was taken out there is no longer mentioned, while its source goes on. */
  private aboutOf(id: string): { about?: About[] } {
    const seen = new Set<string>(), all = [...(this.about.get(id)?.values() ?? [])].filter((f) => (this.inputs.get(f.source)?.last ?? 0) - f.at < 180_000).filter((f) => { const text = JSON.stringify({ ...f, id: "", mac: "", at: 0 }); return !seen.has(text) && seen.add(text); }); // one with two network cards comes twice
    return all.length ? { about: all.map(({ source, room, model, version, update, away, values }) => ({ source, ...(room && { room }), ...(model && { model }), ...(version && { version }), ...(update && { update }), ...(away !== undefined && { away }), values, stale: this.stale(source) })) } : {};
  }

  picture(): Picture {
    const tunnels = this.traffic.tunnels(), rates = Traffic.hostRates(Object.values(tunnels)), hosts: Record<string, Host> = {};
    const { ports, onPort } = this.ports.picture((mac) => this.book.findMac(mac)?.id, rates, (s) => this.stale(s));
    for (const e of this.book.entries.values()) {
      const setting = this.book.setting(e), h = this.health.of(e.id, (s) => this.stale(s)), via = this.links.get(e.id), port = onPort.get(e.id);
      hosts[e.id] = {
        id: e.id, label: this.book.label(e), names: this.book.names(e), addresses: sortAddresses(e.addresses.keys()), macs: [...e.macs], madeUp: this.book.madeUp(e),
        ...(e.maker && { maker: e.maker }), kind: this.book.kind(e), shape: setting?.shape ?? this.shapes[this.book.kind(e)], ...(e.why && { why: e.why }), group: this.book.group(e), private: !!setting?.private,
        ...(via && this.book.entries.has(via) && { behind: via }), ...h, serves: this.traffic.serves(e.id), rate: rates.get(e.id) ?? { in: 0, out: 0 },
        ...(port && { port }), ...this.aboutOf(e.id), ...(this.book.phantom(e) && { unanswered: true as const, group: UNANSWERED, askedBy: e.asked ?? [] }), ...(this.vain.has(e.id) && { vain: [...this.vain.get(e.id)!.values()].sort((a, b) => b.last - a.last).slice(0, 12) }), first: e.first, last: e.last, faded: this.book.faded(e, this.now), sources: Object.fromEntries(e.sources),
      };
    }
    // The gate has one check, and it is the one somebody named, or one with a telling name.
    const outside = Object.values(hosts).filter((h) => h.group === INTERNET);
    for (const h of outside) { const o = h.addresses.map(this.owner).find((x) => x); if (o) h.owner = o; }
    const gate = outside.find((h) => this.book.setting(this.book.entries.get(h.id)!)?.gate) ?? outside.find((h) => h.state !== "unwatched" && h.names.some((n) => /^(internet|wan|isp|uplink)$/i.test(n)) && this.book.setting(this.book.entries.get(h.id)!)?.gate !== false);
    if (gate) gate.gate = true;
    const layers = this.layers(), air = this.nearby.picture((s) => this.stale(s), Object.values(hosts).filter((h) => h.group !== INTERNET), (ids) => {
      const s = this.settings.find((x) => x.bluetooth && ids.includes(x.bluetooth.toLowerCase())), m = s?.match.toLowerCase();
      return m === undefined ? undefined : Object.values(hosts).find((h) => h.addresses.includes(m) || h.macs.includes(m) || h.names.some((n) => n.toLowerCase() === m || n.toLowerCase().split(".")[0] === m))?.id;
    });
    for (const n of Object.values(air.nearby)) {
      const h = n.host ? hosts[n.host] : undefined, title = (id: string) => air.ears.find((e) => e.id === id)?.title ?? "";
      if (h) h.about = [...(h.about ?? []), { source: n.heard[0]!.ear.split(" ")[0]!, ...(n.model && { model: n.model }), values: [{ name: "Heard by", value: n.heard.map((x) => `${title(x.ear)}${x.rssi === undefined ? "" : `, ${x.rssi} dBm`}`).join("; ") }, ...(n.name ? [{ name: "Calls itself", value: n.name }] : []), ...n.values], stale: n.heard.every((x) => air.ears.find((e) => e.id === x.ear)?.stale), air: true }];
    }
    const expected = (id: string) => {
      const e = this.book.entries.get(id)!, s = this.book.setting(e);
      const port = onPort.get(id), best = typeof e.best === "object" && port && e.best.port === `${port.device} ${port.port}` ? e.best.speed : undefined;
      return s?.sleeper ? undefined : s?.link ?? best;
    };
    return { at: this.now, hosts, tunnels, ports, troubles: findTrouble(hosts, layers, expected, this.now, this.slowSince), layers, ...air };
  }
}
