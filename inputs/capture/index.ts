/** A capture as an index: small enough to keep, and quick to ask about any moment. Contents are read once and not kept. */
import { isLinkLocal, isPrivate, isV6 } from "../../engine/src/addresses.ts";
import type { Fact, HostKind } from "../../engine/src/facts.ts";
import type { Recording } from "../../engine/src/input.ts";
import { clean } from "../../engine/src/text.ts";
import { readDns } from "../discover/heard/dns.ts";
import { heard } from "../discover/heard/index.ts";
import { decode } from "../lib/packets.ts";
import type { Packet, Raw } from "../lib/packets.ts";
import { byPorts, dnsLine, full, lookAt } from "../lib/protocols.ts";
export { readCapture } from "./file.ts";

export const MOST_PACKETS = 5_000_000, MOST_BYTES = 1e9;
/** Bytes are added up in slots of this many ms. Within one, single packets are counted. */
const SLOT = 250, STEP = 5000, WINDOW = 600_000, DAY = 86_400_000;
/** The network part of an IPv6 address. */
const net64 = (a: string) => { const [h, r] = a.split("::"), l = h ? h.split(":") : [], e = r ? r.split(":") : []; return (a.includes("::") ? [...l, ...Array(Math.max(0, 8 - l.length - e.length)).fill("0"), ...e] : l).slice(0, 4).join(":"); };
const BLOCK = 1 << 17;
type Numbers = Float64Array | Uint32Array | Uint8Array;

/** A long list of numbers in blocks, so that it can grow without being copied. */
class Flat<T extends Numbers> {
  length = 0;
  private blocks: T[] = [];
  private make: () => T;
  constructor(make: () => T) { this.make = make; }
  push(v: number): void { if (this.length % BLOCK === 0) this.blocks.push(this.make()); this.blocks.at(-1)![this.length++ % BLOCK] = v; }
  get(i: number): number { return this.blocks[(i / BLOCK) | 0]![i % BLOCK]!; }
  set(i: number, v: number): void { this.blocks[(i / BLOCK) | 0]![i % BLOCK] = v; }
  sorted(order: Uint32Array): Flat<T> { const out = new Flat<T>(this.make); for (const i of order) out.push(this.get(i)); return out; }
}

interface Talk {
  n: number; id: string; a: string; b: string; portA?: number; portB?: number; transport: number; opener?: "a" | "b"; protocol: string; server?: string;
  first: number; /** slots with traffic, and the bytes in them */ slots: number[]; ab: number[]; ba: number[]; looks: number; /** slots are not in order yet */ messy?: boolean;
}
interface Note { at: number; weight: number; name?: string; kind?: HostKind; why?: string }
interface Seen { address: string; first: number; macs: { mac: string; sure: boolean }[]; messy?: boolean; /** steps of 5 seconds in which it was active */ steps: number[]; notes: Note[]; names: { at: number; name: string }[] }

const TRANSPORT: Record<number, "tcp" | "udp" | "icmp"> = { 6: "tcp", 17: "udp", 1: "icmp", 58: "icmp" };
/** How many of a sorted list are at most `v`. */
function upTo(list: ArrayLike<number>, v: number): number { let lo = 0, hi = list.length; while (lo < hi) { const m = (lo + hi) >> 1; if (list[m]! <= v) lo = m + 1; else hi = m; } return lo; }

export interface OnePacket { at: number; talk: number; /** from the a side */ forward: boolean; size: number; flags: number; line: string }

export class Capture implements Recording {
  title: string;
  begin = Infinity;
  end = -Infinity;
  /** all of them, also those of no conversation, such as ARP */
  count = 0;
  /** what was left out, if anything */
  note: string | undefined;
  bytes = 0;
  readonly talks: Talk[] = [];
  readonly hosts = new Map<string, Seen>();
  private byKey = new Map<string, number>();
  private at = new Flat(() => new Float64Array(BLOCK));
  /** conversation times two, plus one if from the b side */
  private who = new Flat(() => new Uint32Array(BLOCK));
  private size = new Flat(() => new Uint32Array(BLOCK));
  private flag = new Flat(() => new Uint8Array(BLOCK));
  private note_ = new Flat(() => new Uint32Array(BLOCK));
  private lines: string[] = [""];
  private lineNumbers = new Map<string, number>([["", 0]]);
  /** address -> the last name DNS gave for it */
  private named = new Map<string, string>();
  private inOrder = true;
  private source: string;
  private limits: { talks: number; hosts: number };
  private lost = { times: 0, talks: 0, hosts: 0 };
  /** What each hardware address sent for others, which tells a router from a host. */
  private senders = new Map<string, { outside: boolean; nets: Set<string>; inside: Set<string> }>();

  constructor(title: string, limits = { talks: 300_000, hosts: 100_000 }, source = "capture") { this.title = title; this.limits = limits; this.source = source; }

  add(raw: Raw): void {
    this.count++;
    if (!(raw.at >= 0 && raw.at < 4e12)) { this.lost.times++; return; } // before 1970, or after 2096
    this.bytes += raw.size;
    this.begin = Math.min(this.begin, raw.at);
    this.end = Math.max(this.end, raw.at);
    // Whatever a stranger put into it, one packet must not end the reading.
    try { const p = decode(raw); if (p) this.take(p); } catch { /* it still counted */ }
  }
  private take(p: Packet): void {
    if (p.type === 0x0806) { this.device(p); return; }
    if (!p.from || !p.to || p.transport === undefined) return;
    const from = this.see(p.from, p.at);
    if (!this.see(p.to, p.at, false) || !from) { this.lost.hosts++; return; }
    if (p.macFrom) this.sender(p.macFrom, from, p.hops);

    const n = this.talk(p);
    if (n === undefined) { this.lost.talks++; return; }
    const t = this.talks[n >> 1]!, forward = !(n & 1), slot = Math.floor(p.at / SLOT);
    if (p.at < t.first) t.first = p.at;
    let i = t.slots.length - 1;
    for (let back = 0; back < 8 && i > 0 && t.slots[i]! > slot; back++) i--;
    if (i < 0 || t.slots[i] !== slot) { if (t.slots.length && t.slots.at(-1)! > slot) t.messy = true; i = t.slots.push(slot) - 1; t.ab.push(0); t.ba.push(0); }
    if (forward) t.ab[i]! += p.size; else t.ba[i]! += p.size;
    let line = "";
    try { line = this.describe(p, t); } catch { /* damaged, or not what its port says */ }
    this.keep(p.at, n, p.size, p.flags ?? 0, line);
  }

  private sender(mac: string, s: Seen, hops: number | undefined): void {
    let m = this.senders.get(mac);
    if (!m) { if (this.senders.size > 100_000) return; this.senders.set(mac, (m = { outside: false, nets: new Set(), inside: new Set() })); }
    if (hops !== undefined && ![1, 32, 64, 128, 255].includes(hops)) m.outside = true; // it has passed a router already
    if (s.macs.some((x) => x.mac === mac) || s.macs.length > 8) return;
    s.macs.push({ mac, sure: false });
    if (isLinkLocal(s.address)) return;
    if (!isPrivate(s.address)) { if (isV6(s.address)) { if (m.nets.size < 3) m.nets.add(net64(s.address)); } else m.outside = true; } else if (m.inside.size < 4) m.inside.add(s.address);
  }
  /** The hardware address that is a host's own, for the whole recording: the same address is the same host in all of it. */
  private macOf(s: Seen): string | undefined {
    const sure = s.macs.find((m) => m.sure);
    if (sure) return sure.mac;
    if (!isV6(s.address) && !isPrivate(s.address)) return undefined;
    return s.macs.find(({ mac }) => { const m = this.senders.get(mac); return isLinkLocal(s.address) || !m || !(m.outside || m.nets.size > 1 || m.inside.size > 2); })?.mac;
  }

  private keep(at: number, who: number, size: number, flags: number, line: string): void {
    let number = this.lineNumbers.get(line);
    if (number === undefined) { if (this.lines.length < 300_000) { this.lineNumbers.set(line, (number = this.lines.length)); this.lines.push(line); } else number = 0; }
    this.at.push(at); this.who.push(who); this.size.push(size); this.flag.push(flags); this.note_.push(number);
    // Packets of two network ports often arrive a little out of order. More than a little is sorted at the end.
    if (!this.inOrder) return;
    let i = this.at.length - 1;
    for (let n = 0; i > 0 && this.at.get(i - 1) > at; i--, n++) {
      if (n > 200) { this.inOrder = false; return; }
      for (const f of [this.at, this.who, this.size, this.flag, this.note_]) { const v = f.get(i); f.set(i, f.get(i - 1)); f.set(i - 1, v); }
    }
  }
  /** To be called when all is read, and safe to call before. Files that were joined can be out of order altogether. */
  settle(): void {
    if (!this.inOrder) {
      const at = Float64Array.from({ length: this.at.length }, (_, i) => this.at.get(i)), order = Uint32Array.from(at, (_, i) => i).sort((x, y) => at[x]! - at[y]! || x - y);
      this.at = this.at.sorted(order); this.who = this.who.sorted(order); this.size = this.size.sorted(order); this.flag = this.flag.sorted(order); this.note_ = this.note_.sorted(order);
      this.inOrder = true;
    }
    this.trim();
  }
  /** A few packets with a wrong clock, days away from all others, must not stretch the timeline. */
  trim(): void {
    const n = this.at.length, few = n < 20 ? 0 : Math.max(3, Math.floor(n / 1000));
    let from = 0, to = n - 1;
    if (this.inOrder) for (let i = 0; i < few; i++) { if (this.at.get(i + 1) - this.at.get(i) > DAY) from = i + 1; if (this.at.get(n - 1 - i) - this.at.get(n - 2 - i) > DAY) to = n - 2 - i; }
    if (from || to < n - 1) { this.begin = this.at.get(from); this.end = this.at.get(to); for (const x of [...this.talks, ...this.hosts.values()]) if (x.first < this.begin) x.first = this.begin; }
    const wrong = this.lost.times + from + (n - 1 - to), say = [wrong > 0 && n && `${wrong} packets with an impossible time are left out.`, this.lost.talks && `It has more than ${this.limits.talks.toLocaleString("en")} conversations. The later ones are left out.`, this.lost.hosts && `It has more than ${this.limits.hosts.toLocaleString("en")} hosts. The later ones are left out.`].filter(Boolean);
    if (say.length) this.note = say.join(" ");
  }

  private see(address: string, at: number, active = true): Seen | undefined {
    let h = this.hosts.get(address);
    if (!h) { if (this.hosts.size >= this.limits.hosts) return undefined; this.hosts.set(address, (h = { address, first: at, macs: [], steps: [], notes: [], names: [] })); }
    if (at < h.first) h.first = at;
    if (active || !h.steps.length) { const step = Math.floor(at / STEP), last = h.steps.at(-1); if (last !== step) { if (last !== undefined && last > step) h.messy = true; h.steps.push(step); } }
    return h;
  }

  /** The number of its conversation times two, plus one for the way back. */
  private talk(p: Packet): number | undefined {
    const key = `${p.from} ${p.portFrom ?? ""} ${p.to} ${p.portTo ?? ""} ${p.transport}`, known = this.byKey.get(key);
    if (known !== undefined) { if (p.transport === 6 && (p.flags! & 18) === 2 && !this.talks[known >> 1]!.opener) this.talks[known >> 1]!.opener = known & 1 ? "b" : "a"; return known; }
    if (this.talks.length >= this.limits.talks) return undefined;
    const n = this.talks.length, back = `${p.to} ${p.portTo ?? ""} ${p.from} ${p.portFrom ?? ""} ${p.transport}`, syn = p.transport === 6 ? p.flags! & 18 : 0;
    const t: Talk = { n, id: key, a: p.from!, b: p.to!, ...(p.portFrom !== undefined && { portA: p.portFrom, portB: p.portTo! }), transport: p.transport!, protocol: byPorts(p.transport!, p.portFrom, p.portTo), first: p.at, slots: [], ab: [], ba: [], looks: 0,
      ...(syn === 2 ? { opener: "a" as const } : syn === 18 && { opener: "b" as const }) };
    const server = this.named.get(t.b) ?? this.named.get(t.a);
    if (server) t.server = server;
    this.talks.push(t);
    this.byKey.set(key, n * 2);
    if (back !== key) this.byKey.set(back, n * 2 + 1);
    return n * 2;
  }

  /** Learns what it can from a packet, and says in a line what it is. */
  private describe(p: Packet, t: Talk): string {
    const at = p.at, on = (n: number) => p.portFrom === n || p.portTo === n;
    if (p.transport === 17 && (on(53) || on(5353) || on(5355))) {
      if (on(53) && p.portFrom === 53) {
        const d = readDns(p.payload), asked = clean(d.questions[0], 253);
        if (d.response && asked) for (const a of d.answers) if ((a.type === 1 || a.type === 28) && a.to) this.name(a.to, asked, at);
      } else this.device(p);
      return dnsLine(p.payload) ?? "";
    }
    if (p.transport === 17 && (on(67) || on(1900) || on(137) || on(138) || on(3702))) { this.device(p); return ""; }
    if (p.transport === 58) this.device(p);
    if (p.transport === 6 && p.payload.length && t.looks < 6) {
      t.looks++;
      const l = lookAt(p.payload);
      if (l.protocol && (t.protocol === "Unknown" || l.protocol !== "TLS" || t.protocol === "HTTP")) t.protocol = t.protocol === "Unknown" || t.protocol === "HTTP" || t.protocol === "TLS" ? l.protocol : t.protocol;
      if (l.server) { t.server = l.server; if (!isPrivate(p.to!) && l.line !== `HTTP CONNECT to ${l.server}`) this.name(p.to!, l.server, at); } // at home, one server has many sites
      if (l.line) return l.line;
    }
    return "";
  }
  private name(address: string, name: string, at: number): void {
    this.named.set(address, name);
    const h = this.hosts.get(address);
    // Answers come before the first packet to the address, so they wait for it here.
    const list = h?.names ?? this.waiting.get(address) ?? [];
    if (list.at(-1)?.name !== name && list.length < 50) list.push({ at, name });
    if (!h) { if (this.waiting.size < 200_000) this.waiting.set(address, list); }
  }
  private waiting = new Map<string, { at: number; name: string }[]>();

  private device(p: Packet): void {
    for (const h of heard(p)) {
      if (!h.address || h.address === "0.0.0.0" || h.address === "::") continue;
      const s = this.see(h.address, p.at), name = clean(h.name);
      if (!s) continue;
      if (h.mac && p.type === 0x0806 && !s.macs.some((m) => m.sure && m.mac === h.mac)) s.macs.push({ mac: h.mac, sure: true });
      const why = h.service && clean(`it ${h.service}`, 160);
      if ((name || h.kind) && s.notes.length < 40 && !s.notes.some((x) => x.name === name && x.kind === h.kind)) s.notes.push({ at: p.at, weight: h.weight, ...(name && { name }), ...(h.kind && { kind: h.kind }), ...(why && { why }) });
    }
  }

  private namesOf(s: Seen): { at: number; name: string }[] { const w = this.waiting.get(s.address); return w ? [...w, ...s.names] : s.names; }
  private hostFact(s: Seen, t: number, at: number): Fact {
    const mac = this.macOf(s), known = s.notes.filter((n) => n.at <= t).sort((x, y) => y.weight - x.weight), kind = known.find((n) => n.kind);
    const name = known.find((n) => n.name)?.name ?? this.namesOf(s).find((n) => n.at <= t)?.name; // the first one stays, so that a label doesn't keep changing
    return { fact: "host", source: this.source, at, address: s.address, ...(mac && { mac, sure: true }), ...(name && { name }), ...(kind && { kind: kind.kind!, ...(kind.why && { why: kind.why }) }) };
  }
  everyone(): Fact[] { return [...this.hosts.values()].sort((x, y) => x.first - y.first || (x.address < y.address ? -1 : 1)).map((s) => this.hostFact(s, Infinity, s.first)); }

  flows(): { a: string; b: string; at: number[]; bytes: number[] }[] { return this.talks.map((k) => { if (k.messy) this.tidy(k); return { a: k.a, b: k.b, at: k.slots.map((s) => s * SLOT), bytes: k.ab.map((x, i) => x + k.ba[i]!) }; }); }

  factsAt(t: number, whole: (a: string, b: string) => boolean = () => true): { now: number; facts: Fact[] }[] {
    const batches = new Map<number, Fact[]>(), put = (now: number, f: Fact) => { const l = batches.get(now); if (l) l.push(f); else batches.set(now, [f]); };
    const hosts: Fact[] = [], busy = new Set<string>();
    const tellHosts = () => { for (const s of this.hosts.values()) {
      if (s.first > t) continue;
      if (s.messy) { s.steps = [...new Set(s.steps)].sort((x, y) => x - y); s.messy = false; }
      const step = s.steps[upTo(s.steps, Math.floor(t / STEP)) - 1] ?? Math.floor(s.first / STEP), last = Math.min(t, Math.max(s.first, (step + 1) * STEP - 1));
      if (t - last > WINDOW && !isPrivate(s.address) && !busy.has(s.address)) continue;
      hosts.push(this.hostFact(s, t, last));
    } };
    // The last 5 seconds are one amount, which is the present speed. Before that come steps of 5 seconds, for the last minute or all 10.
    const now = Math.floor(t / SLOT), part = this.partly(now * SLOT, t), old = new Set<string>(), present = (now - STEP / SLOT) * SLOT;
    const ago = (ms: number) => Math.floor((t - ms) / STEP) * STEP, gone = ago(WINDOW), minute = ago(75_000);
    for (const k of this.talks) {
      if (k.first > t) continue;
      if (k.messy) this.tidy(k);
      const n = upTo(k.slots, now - 1), own = part.get(k.n), last = own ? t : n ? Math.min(t, (k.slots[n - 1]! + 1) * SLOT) : 0;
      if (!last) continue;
      const fact = (from: number, to: number, ab: number, ba: number): Fact => ({ fact: "traffic", source: this.source, at: to, id: k.id, from, to, a: { address: k.a, ...(k.portA !== undefined && { port: k.portA }) }, b: { address: k.b, ...(k.portB !== undefined && { port: k.portB }) },
        ...(k.opener && { opener: k.opener }), protocol: full(k.protocol, k.server), transport: TRANSPORT[k.transport] ?? "other", bytesAB: ab, bytesBA: ba });
      if (last < gone) { // only who served what still counts, once for each
        if (!isPrivate(k.a) || !isPrivate(k.b) || !k.ab.some((x) => x) || !k.ba.some((x) => x)) continue; // unanswered, it shows no service
        const key = `${k.a} ${k.b} ${k.opener === "b" ? k.portA : k.portB} ${k.transport}`;
        if (!old.has(key)) { old.add(key); put(last, fact(last, last, 1, 1)); }
        continue;
      }
      busy.add(k.a); busy.add(k.b);
      const early = whole(k.a, k.b) ? gone : minute;
      let i = 0, ab = 0, ba = 0;
      for (; i < n && k.slots[i]! * SLOT < early; i++) { ab += k.ab[i]!; ba += k.ba[i]!; }
      if (i) {
        put(k.first, fact(k.first, k.first, ab, ba));
        const until = Math.min(last, k.slots[i - 1]! * SLOT + SLOT);
        if (until > k.first && i === n && !own) put(until, fact(until, until, 0, 0));
      }
      while (i < n && k.slots[i]! * SLOT < present) {
        const from = Math.floor((k.slots[i]! * SLOT) / STEP) * STEP, to = Math.min(present, from + STEP);
        for (ab = 0, ba = 0; i < n && k.slots[i]! * SLOT < to; i++) { ab += k.ab[i]!; ba += k.ba[i]!; }
        put(to, fact(Math.min(to, Math.max(from, k.first)), to, ab, ba));
      }
      for (ab = own?.[0] ?? 0, ba = own?.[1] ?? 0; i < n; i++) { ab += k.ab[i]!; ba += k.ba[i]!; }
      if (ab + ba) put(t, fact(Math.min(t, Math.max(present, k.first)), t, ab, ba));
    }
    tellHosts();
    const list = [...batches].sort((x, y) => x[0] - y[0]).map(([at, facts]) => ({ now: at, facts }));
    return [{ now: list[0]?.now ?? t, facts: hosts }, ...list];
  }
  private tidy(k: Talk): void {
    const sums = new Map<number, [number, number]>();
    k.slots.forEach((s, i) => { const x = sums.get(s); if (x) { x[0] += k.ab[i]!; x[1] += k.ba[i]!; } else sums.set(s, [k.ab[i]!, k.ba[i]!]); });
    const list = [...sums].sort((x, y) => x[0] - y[0]);
    k.slots = list.map(([s]) => s); k.ab = list.map(([, v]) => v[0]); k.ba = list.map(([, v]) => v[1]);
    k.messy = false;
  }
  /** The bytes of a slot that has only partly passed. */
  private partly(from: number, t: number): Map<number, [number, number]> {
    const out = new Map<number, [number, number]>();
    for (let i = this.find(from); i < this.at.length && this.at.get(i) <= t; i++) { const w = this.who.get(i), o = out.get(w >> 1) ?? [0, 0]; o[w & 1]! += this.size.get(i); out.set(w >> 1, o); }
    return out;
  }

  /** The number of the first packet at a time or later, or with `after` only later. */
  private find(t: number, after = false): number { let lo = 0, hi = this.at.length; while (lo < hi) { const m = (lo + hi) >>> 1, at = this.at.get(m); if (at < t || (after && at === t)) lo = m + 1; else hi = m; } return lo; }
  private one(i: number): OnePacket { const w = this.who.get(i); return { at: this.at.get(i), talk: w >> 1, forward: !(w & 1), size: this.size.get(i), flags: this.flag.get(i), line: this.lines[this.note_.get(i)]! }; }

  /** Packets between two times. If there are more, evenly picked ones. */
  packets(from: number, to: number, most: number): OnePacket[] {
    const first = this.find(from), last = this.find(to, true), step = Math.max(1, (last - first) / most), out: OnePacket[] = [];
    for (let i = first; i < last; i += step) out.push(this.one(Math.floor(i)));
    return out;
  }
  /** The last packets of some conversations up to a moment, and a few after it. */
  around(talks: Set<number>, t: number, before = 30, after = 10): OnePacket[] {
    const at = this.find(t, true), out: OnePacket[] = [], LOOK = 400_000;
    for (let i = at - 1, n = 0; i >= 0 && n < before && at - i < LOOK; i--) if (talks.has(this.who.get(i) >> 1)) { out.push(this.one(i)); n++; }
    out.reverse();
    for (let i = at, n = 0; i < this.at.length && n < after && i - at < LOOK; i++) if (talks.has(this.who.get(i) >> 1)) { out.push(this.one(i)); n++; }
    return out;
  }
  /** The time of the next packet, or of the one before. */
  step(t: number, by: 1 | -1): number { const i = by > 0 ? this.find(t, true) : this.find(t) - 1; return i < 0 ? this.begin : i >= this.at.length ? this.end : this.at.get(i); }

  /** Bytes of conversations in equal parts of the whole time. */
  histogram(n: number): number[] {
    const out = Array<number>(n).fill(0), length = Math.max(1, this.end - this.begin);
    for (let i = 0; i < this.at.length; i++) out[Math.max(0, Math.min(n - 1, Math.floor(((this.at.get(i) - this.begin) / length) * n)))]! += this.size.get(i);
    return out;
  }
}
