/** Adds up live packets to conversations. Addresses, ports, names and amounts are kept, and nothing else of what was said. */
import { isLinkLocal, isPrivate, isV6 } from "../../engine/src/addresses.ts";
import type { Fact, TrafficFact } from "../../engine/src/facts.ts";
import { clean } from "../../engine/src/text.ts";
import { readDns } from "../discover/heard/dns.ts";
import { Guests } from "./guests.ts";
import { decode, v6Text } from "./packets.ts";
import type { Packet, Raw } from "./packets.ts";
import { byPorts, full, lookAt } from "./protocols.ts";

interface Talk { id: string; a: string; b: string; portA?: number; portB?: number; transport: number; protocol: string; server?: string; opener?: "a" | "b"; ab: number; ba: number; looks: number; last: number }
const TRANSPORT: Record<number, TrafficFact["transport"]> = { 6: "tcp", 17: "udp", 1: "icmp", 58: "icmp" }, IDLE = 600_000, MOST = 100_000;

export class Meter {
  private source: string;
  private talks = new Map<string, { t: Talk; back: boolean }>();
  private busy = new Set<Talk>();
  private names = new Map<string, string>();
  /** address -> hardware address, and when that was last told */
  private macs = new Map<string, { mac: string; told: number; seen: boolean }>();
  private news: { address: string; name: string }[] = [];
  packets = 0;
  /** packets between others: only a mirror port or a tap shows those */
  foreign = 0;
  private own: Set<string>;
  private guests = new Guests();
  /** IPv6 addresses whose owner said so itself, without a router in between */
  private near = new Set<string>();
  private full = 0;

  constructor(source: string, own: Iterable<string> = []) { this.source = source; this.own = new Set(own); }

  /** packets of made-up or too many hosts, and of too many conversations, that were left out */
  get refused(): number { return this.guests.refused + this.full; }

  add(raw: Raw): void {
    this.packets++;
    try { const p = decode(raw); if (p) this.take(p, raw.at); } catch { /* damaged, or meant to do damage */ }
  }
  private take(p: Packet, at: number): void {
    if (!p.from || !p.to || p.transport === undefined) return;
    if (p.macFrom && p.macTo && this.own.size && !this.own.has(p.macFrom) && !this.own.has(p.macTo) && !(parseInt(p.macTo.slice(0, 2), 16) & 1)) this.foreign++;
    // Behind the hardware address of an internet host is the router. Only a neighbor can say that an address like that is here.
    if (p.transport === 58 && p.hops === 255 && p.payload[0] === 136 && p.payload.length >= 24 && v6Text(p.payload.subarray(8, 24)) === p.from && this.near.size < 20_000) this.near.add(p.from);
    if (p.macFrom && (isPrivate(p.from) || this.near.has(p.from))) { const m = this.macs.get(p.from); if (!m || m.mac !== p.macFrom) { if (this.macs.size < 20_000) this.macs.set(p.from, { mac: p.macFrom, told: 0, seen: true }); } else m.seen = true; }

    const key = `${p.from} ${p.portFrom ?? ""} ${p.to} ${p.portTo ?? ""} ${p.transport}`;
    let e = this.talks.get(key);
    if (!e) {
      if (this.talks.size > 2 * MOST) { this.full++; return; }
      if (!this.guests.allow(p.from, at) || !this.guests.allow(p.to, at)) return;
      const syn = p.transport === 6 ? p.flags! & 18 : 0, server = this.names.get(p.to) ?? this.names.get(p.from);
      const t: Talk = { id: key, a: p.from, b: p.to, ...(p.portFrom !== undefined && { portA: p.portFrom, portB: p.portTo! }), transport: p.transport, protocol: byPorts(p.transport, p.portFrom, p.portTo), ab: 0, ba: 0, looks: 0, last: at, ...(server && { server }), ...(syn === 2 ? { opener: "a" as const } : syn === 18 && { opener: "b" as const }) };
      this.talks.set(key, (e = { t, back: false }));
      const other = `${p.to} ${p.portTo ?? ""} ${p.from} ${p.portFrom ?? ""} ${p.transport}`;
      if (other !== key) this.talks.set(other, { t, back: true });
      for (const a of [p.from, p.to]) { const n = this.names.get(a); if (n) this.tell(a, n); }
    }
    const { t, back } = e;
    if (back) t.ba += p.size; else t.ab += p.size;
    t.last = at;
    this.busy.add(t);

    if (p.transport === 17 && p.portFrom === 53) {
      const d = readDns(p.payload), asked = clean(d.questions[0], 253);
      if (d.response && asked) for (const a of d.answers) if ((a.type === 1 || a.type === 28) && a.to && !isPrivate(a.to)) this.name(a.to, asked);
    } else if (p.transport === 6 && p.payload.length && t.looks < 6) {
      t.looks++;
      const l = lookAt(p.payload);
      if (l.protocol && /^(Unknown|HTTP|TLS)$/.test(t.protocol)) t.protocol = l.protocol;
      if (l.server) { t.server = l.server; if (!isPrivate(p.to) && !l.line?.startsWith("HTTP CONNECT")) this.name(p.to, l.server); }
    }
  }
  private name(address: string, name: string): void {
    if (this.names.has(address)) return;
    if (this.names.size > MOST) this.names.clear();
    this.names.set(address, name);
    this.tell(address, name);
  }
  private tell(address: string, name: string): void { if (this.news.length < 20_000) this.news.push({ address, name }); }

  /** What was exchanged between two times, and starts over. */
  flush(from: number, to: number): Fact[] {
    const out: Fact[] = [], base = { source: this.source, at: to };
    for (const [address, m] of this.macs) {
      if (!m.seen) { if (to - m.told > 24 * 3_600_000) this.macs.delete(address); continue; }
      if (to - m.told < 60_000) continue;
      m.told = to; m.seen = false;
      if (!isLinkLocal(address) || isV6(address)) out.push({ fact: "host", ...base, address, mac: m.mac });
    }
    for (const { address, name } of this.news) out.push({ fact: "host", ...base, address, name });
    this.news = [];
    for (const t of this.busy) {
      out.push({ fact: "traffic", ...base, id: t.id, from, to, a: { address: t.a, ...(t.portA !== undefined && { port: t.portA }) }, b: { address: t.b, ...(t.portB !== undefined && { port: t.portB }) }, ...(t.opener && { opener: t.opener }), protocol: full(t.protocol, t.server), transport: TRANSPORT[t.transport] ?? "other", bytesAB: t.ab, bytesBA: t.ba });
      t.ab = t.ba = 0;
    }
    this.busy.clear();
    if (this.talks.size > 1000) for (const [k, { t }] of this.talks) if (to - t.last > (this.talks.size > MOST ? 30_000 : IDLE)) this.talks.delete(k);
    return out;
  }
}
