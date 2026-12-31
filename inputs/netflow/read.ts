/** NetFlow 5 and 9, and IPFIX: what routers say about the conversations that pass them. Everything here comes from the network, so nothing is trusted. */
import type { TrafficFact } from "../../engine/src/facts.ts";
import { isServicePort } from "../../engine/src/kinds.ts";
import { v6Text } from "../lib/packets.ts";
import { byPorts } from "../lib/protocols.ts";

interface Field { id: number; size: number; /** 0, or the number of a company with fields of its own */ by: number }
/** When the router started by its own clock, and for how long it says it has run. */
interface Clock { boot: number; up: number }
/** The time of an uptime. It starts over every 49.7 days, and what is later than now was before that. */
const timeOf = (c: Clock, up: number) => c.boot + (up > c.up + 60_000 ? up - 4_294_967_296 : up);
interface Template { fields: Field[]; /** about the router itself, and not about flows */ options: boolean; least: number }
interface Flow { from?: string; to?: string; portFrom?: number; portTo?: number; transport?: number; bytes?: number; back?: number; first?: number; last?: number; direction?: number; input?: number; rate?: number }
type Values = Map<string, { at: number; size: number }>;

const MOST_TEMPLATES = 2000, MOST_WAITING = 200, MOST_RECENT = 100_000, HOUR = 3_600_000, REMEMBER = 600_000, TAKE_OVER = 300_000, REVERSE = 29305;
const TRANSPORT: Record<number, TrafficFact["transport"]> = { 6: "tcp", 17: "udp", 1: "icmp", 58: "icmp" };

export class Reader {
  private source: string;
  private sampling: number | undefined;
  private templates = new Map<string, Template>();
  /** data whose template hasn't come yet */
  private waiting = new Map<string, { bytes: Uint8Array; clock: Clock | undefined; shift: number }[]>();
  /** how many packets one stands for, by router */
  private rates = new Map<string, number>();
  /** the last report of each conversation, in one direction: who made it, when, and for which time */
  private recent = new Map<string, { by: string; at: number; first: number; last: number }>();

  /** `sampling` overrides what the routers say about it. */
  constructor(source: string, sampling?: number) { this.source = source; this.sampling = sampling; }
  get size(): number { return this.templates.size + this.waiting.size + this.rates.size; }

  /** The flows in one packet. `by` is the address of the router that sent it. */
  read(b: Uint8Array, by: string, now: number): TrafficFact[] {
    try {
      const v = new DataView(b.buffer, b.byteOffset, b.byteLength), version = b.length >= 16 ? v.getUint16(0) : 0;
      if (version === 5 && b.length >= 24) return this.five(v, by, now);
      if (version === 9 && b.length >= 20) { const sent = v.getUint32(8) * 1000; return this.sets(b, v, 20, b.length, 9, `${by} 9 ${v.getUint32(16)}`, { boot: sent - v.getUint32(4), up: v.getUint32(4) }, this.shift(sent, now), now); }
      if (version === 10) { const sent = v.getUint32(4) * 1000; return this.sets(b, v, 16, Math.min(b.length, v.getUint16(2)), 10, `${by} 10 ${v.getUint32(12)}`, undefined, this.shift(sent, now), now); }
    } catch (e) { if (!(e instanceof RangeError)) throw e; } // it ended too early
    return [];
  }

  /** Many routers have a wrong clock. What they say about time is moved to ours. */
  private shift(sent: number, now: number): number { return Math.abs(now - sent) > 30_000 ? now - sent : 0; }

  private five(v: DataView, by: string, now: number): TrafficFact[] {
    const count = Math.min(v.getUint16(2), 30, Math.floor((v.byteLength - 24) / 48)), sent = v.getUint32(8) * 1000 + Math.floor(v.getUint32(12) / 1e6), clock = { boot: sent - v.getUint32(4), up: v.getUint32(4) }, rate = v.getUint16(22) & 0x3fff, shift = this.shift(sent, now), out: TrafficFact[] = [];
    if (rate > 1) this.rate(`${by} 5`, rate);
    for (let i = 0; i < count; i++) {
      const at = 24 + i * 48, four = (n: number) => `${v.getUint8(n)}.${v.getUint8(n + 1)}.${v.getUint8(n + 2)}.${v.getUint8(n + 3)}`;
      this.fact({ from: four(at), to: four(at + 4), portFrom: v.getUint16(at + 32), portTo: v.getUint16(at + 34), transport: v.getUint8(at + 38), bytes: v.getUint32(at + 20), input: v.getUint16(at + 12), first: timeOf(clock, v.getUint32(at + 24)) + shift, last: timeOf(clock, v.getUint32(at + 28)) + shift }, `${by} 5`, now, out);
    }
    return out;
  }
  private rate(who: string, n: number): void { if (this.rates.size < 1000 || this.rates.has(who)) this.rates.set(who, n); }

  private sets(b: Uint8Array, v: DataView, at: number, end: number, version: 9 | 10, who: string, clock: Clock | undefined, shift: number, now: number): TrafficFact[] {
    const out: TrafficFact[] = [];
    while (at + 4 <= end) {
      const id = v.getUint16(at), size = v.getUint16(at + 2);
      if (size < 4 || at + size > end) break;
      const body = b.subarray(at + 4, at + size);
      if (id === 0 || id === 2) this.learn(body, version, who, false, now, out); else if (id === 1 || id === 3) this.learn(body, version, who, true, now, out); else if (id > 255) this.data(`${who} ${id}`, who, body, clock, shift, now, out);
      at += size;
    }
    return out;
  }

  private learn(b: Uint8Array, version: 9 | 10, who: string, options: boolean, now: number, out: TrafficFact[]): void {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    for (let at = 0; at + (options ? 6 : 4) <= b.length;) {
      const id = v.getUint16(at);
      if (id < 256) break; // the filling at the end
      let count = v.getUint16(at + 2), scope = 0;
      at += 4;
      if (options) { if (version === 9) { scope = count / 4; count = (count + v.getUint16(at)) / 4; } else scope = v.getUint16(at); at += 2; }
      if (!Number.isInteger(count) || count < 1 || count > 200) break;
      const fields: Field[] = [];
      for (let i = 0; i < count; i++) {
        const raw = v.getUint16(at), size = v.getUint16(at + 2), own = version === 10 && raw >= 0x8000;
        at += 4;
        // What an option is about has numbers of its own, which mean something else.
        fields.push({ id: options && i < scope ? -1 : own ? raw & 0x7fff : raw, size, by: own ? v.getUint32(at) : 0 });
        if (own) at += 4;
      }
      const least = fields.reduce((n, f) => n + (f.size === 65535 ? 1 : f.size), 0), key = `${who} ${id}`;
      if (least < 1) continue;
      if (!this.templates.has(key) && this.templates.size >= MOST_TEMPLATES) this.templates.delete(this.templates.keys().next().value!);
      this.templates.set(key, { fields, options, least });
      const held = this.waiting.get(key);
      this.waiting.delete(key);
      for (const h of held ?? []) this.data(key, who, h.bytes, h.clock, h.shift, now, out);
    }
  }

  private data(key: string, who: string, b: Uint8Array, clock: Clock | undefined, shift: number, now: number, out: TrafficFact[]): void {
    const t = this.templates.get(key);
    if (!t) {
      const list = this.waiting.get(key);
      if (list) { if (list.length < 5) list.push({ bytes: b.slice(), clock, shift }); }
      else { if (this.waiting.size >= MOST_WAITING) this.waiting.delete(this.waiting.keys().next().value!); this.waiting.set(key, [{ bytes: b.slice(), clock, shift }]); }
      return;
    }
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    for (let at = 0; at + t.least <= b.length;) {
      const values: Values = new Map(), begin = at;
      for (const f of t.fields) {
        let size = f.size;
        if (size === 65535) { size = v.getUint8(at++); if (size === 255) { size = v.getUint16(at); at += 2; } } // it says its length itself
        if (at + size > b.length) return;
        values.set(`${f.by} ${f.id}`, { at, size });
        at += size;
      }
      if (at === begin) return;
      this.record(values, t, b, v, who, clock, shift, now, out);
    }
  }

  private record(values: Values, t: Template, b: Uint8Array, v: DataView, who: string, clock: Clock | undefined, shift: number, now: number, out: TrafficFact[]): void {
    const number = (...ids: number[]): number | undefined => {
      for (const id of ids) { const f = values.get(`0 ${id}`); if (f && f.size && f.size <= 8) { let n = 0; for (let i = 0; i < f.size; i++) n = n * 256 + v.getUint8(f.at + i); return n; } }
      return undefined;
    };
    const taken = number(305), left = number(306), said = number(34, 50) ?? (taken && left !== undefined ? (taken + left) / taken : undefined), rate = said && said > 1 && said < 1e6 ? said : undefined;
    if (t.options) { if (rate) this.rate(who, rate); return; }
    const address = (four: number, six: number) => { const f = values.get(`0 ${four}`), s = values.get(`0 ${six}`); return f?.size === 4 ? b.subarray(f.at, f.at + 4).join(".") : s?.size === 16 ? v6Text(b.subarray(s.at, s.at + 16)) : undefined; };
    const own = (id: number) => { const f = values.get(`${REVERSE} ${id}`); if (!f || f.size > 8) return undefined; let n = 0; for (let i = 0; i < f.size; i++) n = n * 256 + v.getUint8(f.at + i); return n; };
    const init = number(160), since = (up: number | undefined) => (up === undefined ? undefined : clock ? timeOf(clock, up) : init === undefined ? undefined : init + up), times = (k: number | undefined, x: number) => (k === undefined ? undefined : k * x);
    const first = number(152) ?? times(number(150), 1000) ?? since(number(22)), last = number(153) ?? times(number(151), 1000) ?? since(number(21));
    this.fact({ from: address(8, 27), to: address(12, 28), portFrom: number(7), portTo: number(11), transport: number(4), bytes: number(1, 85, 231) ?? number(23), back: own(1) ?? number(232) ?? (values.has("0 1") ? number(23) : undefined), input: number(10), ...(rate && { rate }), first: first === undefined ? undefined : first + shift, last: last === undefined ? undefined : last + shift, direction: number(61) }, who, now, out);
  }

  private fact(f: Flow, who: string, now: number, out: TrafficFact[]): void {
    if (!f.from || !f.to || (!f.bytes && !f.back)) return;
    const ports = f.transport === 6 || f.transport === 17, tuple = `${f.from} ${ports ? f.portFrom : ""} ${f.to} ${ports ? f.portTo : ""} ${f.transport}`;
    let to = f.last ?? now, from = f.first ?? to, share = 1;
    if (!(to > now - 2 * HOUR && to < now + 60_000) || !(from <= to)) from = to = Math.min(now, Math.max(now - 2 * HOUR, Number.isFinite(to) && to < now ? to : now));
    if (to > now) { from -= to - now; to = now; }
    if (from < to - HOUR) { share = HOUR / (to - from); from = to - HOUR; } // the engine looks back no further

    // A flow is seen by every router on its way, and by one router going in and coming out. The first who reports it counts, as long as it does.
    // One conversation can't have two reports about the same time either, and some are simply sent again.
    const by = `${who} ${f.input ?? ""} ${f.direction ?? ""}`, same = this.recent.get(tuple), timed = f.first !== undefined && f.last !== undefined;
    if (same && same.by !== by && Math.abs(now - same.at) < TAKE_OVER) return;
    if (same && timed && ((from === same.first && to === same.last) || (from < same.last - 500 && to > same.first + 500))) return;
    if (this.recent.size > MOST_RECENT) { for (const [k, x] of this.recent) if (now - x.at > REMEMBER) this.recent.delete(k); if (this.recent.size > MOST_RECENT) this.recent.clear(); }
    this.recent.set(tuple, { by, at: now, first: from, last: to });

    const rate = (this.sampling ?? f.rate ?? this.rates.get(who) ?? 1) * share, ab = Math.round((f.bytes ?? 0) * rate), ba = Math.round((f.back ?? 0) * rate);
    // Both directions come as flows of their own. The side with the service is always written second, so that they meet.
    const pf = f.portFrom ?? 0, pt = f.portTo ?? 0, sf = isServicePort(pf), st = isServicePort(pt), flip = ports ? (sf !== st ? sf : pf !== pt ? pf < pt : f.from > f.to) : f.from > f.to;
    const a = { address: f.from, ...(ports && { port: pf }) }, b = { address: f.to, ...(ports && { port: pt }) }, [x, y] = flip ? [b, a] : [a, b];
    out.push({ fact: "traffic", source: this.source, at: now, id: `${f.transport ?? 0} ${x.address} ${x.port ?? ""} ${y.address} ${y.port ?? ""}`, from, to, a: x, b: y, protocol: byPorts(f.transport ?? 0, ports ? pf : undefined, ports ? pt : undefined), transport: TRANSPORT[f.transport ?? 0] ?? "other", bytesAB: flip ? ba : ab, bytesBA: flip ? ab : ba });
  }
}
