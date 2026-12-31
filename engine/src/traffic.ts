/** Conversations become tunnels: one per pair of hosts, with speeds, kinds and a history. */
import type { TrafficFact } from "./facts.ts";
import { isServicePort, kindOf } from "./kinds.ts";
import type { Kind } from "./kinds.ts";
import type { Conversation, Rate, Part, Serves, Tunnel, TunnelDetail } from "./picture.ts";

const STEP = 5000, STEPS = 120, MINUTE = 60_000, DAY = 86_400_000;

interface Amount { from: number; to: number; ab: number; ba: number }
interface Talk extends Omit<Conversation, "rateAB" | "rateBA"> {
  key: string;
  tunnel: string;
  /** the amounts of the last minute or so */
  recent: Amount[];
  heard: number;
  /** which side serves, as far as anybody can tell */
  server?: "a" | "b";
}
interface Pair { id: string; a: string; b: string; talks: Map<string, Talk>; buckets: Map<number, [number, number]>; last: number; heard: number; source: string; kind: Kind; /** silent for a minute: only its history counts */ quiet: boolean }
interface Service extends Omit<Serves, "clients" | "stale"> { clients: Set<string>; last: number; source: string }

/** Parts with a port of their own in one tunnel. The rest is added up by kind. */
const MOST_PARTS = 20;
export function fold(parts: Part[], most = MOST_PARTS): Part[] {
  if (parts.length <= most) return parts;
  const rest = new Map<string, Part>();
  for (const p of parts.slice(most)) { const r = rest.get(p.kind); if (r) { r.ab += p.ab; r.ba += p.ba; } else rest.set(p.kind, { transport: p.transport, protocol: "Unknown", kind: p.kind, ab: p.ab, ba: p.ba }); }
  return [...parts.slice(0, most), ...rest.values()];
}

export interface Clock {
  /** whether an input's data is old */
  stale(source: string): boolean;
  /** when it last spoke, even if only to say that there is nothing new */
  heard(source: string): number;
  staleAfter(source: string): number;
  rank(source: string): number;
}

export class Traffic {
  readonly pairs = new Map<string, Pair>();
  private talks = new Map<string, Talk>();
  private services = new Map<string, Map<string, Service>>();
  /** input id -> the latest moment its traffic covers, how far that lags, and how much time one report covers */
  private habits = new Map<string, { to: number; lag: number; span: number; at: number }>();
  private clock: Clock;

  constructor(clock: Clock) { this.clock = clock; }

  add(f: TrafficFact, hostA: string, hostB: string, now: number): void {
    const length = f.to - f.from, h = this.habits.get(f.source) ?? { to: 0, lag: 0, span: 0, at: 0 };
    if (f.to > h.to) { h.to = f.to; h.lag = Math.max(0, now - f.to); }
    if (length >= h.span || f.to - h.at > MINUTE) { h.span = length; h.at = f.to; }
    this.habits.set(f.source, h);
    if (hostA === hostB) return;
    const forward = hostA < hostB, a = forward ? hostA : hostB, b = forward ? hostB : hostA;
    const [ea, eb] = forward ? [f.a, f.b] : [f.b, f.a], [ab, ba] = forward ? [f.bytesAB, f.bytesBA] : [f.bytesBA, f.bytesAB];
    const opener = f.opener && (forward ? f.opener : f.opener === "a" ? "b" : "a");
    const id = `${a}|${b}`, key = `${f.transport} ${ea.address} ${ea.port ?? ""} ${eb.address} ${eb.port ?? ""}`;

    let talk = this.talks.get(key);
    if (talk && talk.tunnel !== id) { // one of the addresses belongs to another host now
      this.pairs.get(talk.tunnel)?.talks.delete(key);
      this.talks.delete(key);
      talk = undefined;
    }
    if (talk && talk.source !== f.source) {
      // Two inputs saw the same conversation. The one listed first counts, while it still delivers.
      const fresh = !this.clock.stale(talk.source) && now - talk.heard <= this.clock.staleAfter(talk.source);
      if (fresh && this.clock.rank(talk.source) < this.clock.rank(f.source)) return;
      if (fresh) { // take back what the other one said about the same time
        for (const r of talk.recent) if (r.to > f.from) { this.spread(this.pairs.get(id), r, -1); talk.bytesAB -= r.ab; talk.bytesBA -= r.ba; }
        talk.recent = talk.recent.filter((r) => r.to <= f.from);
      }
      talk.source = f.source;
    }

    let pair = this.pairs.get(id);
    if (!pair) this.pairs.set(id, (pair = { id, a, b, talks: new Map(), buckets: new Map(), last: 0, heard: now, source: f.source, kind: "other", quiet: false }));
    const service = this.serverPort(ea.port, eb.port, opener), port = service === "a" ? ea.port : service === "b" ? eb.port : undefined;
    if (!talk) {
      talk = { key, id: key, tunnel: id, portA: ea.port, portB: eb.port, opener, protocol: f.protocol, transport: f.transport, kind: "other", bytesAB: 0, bytesBA: 0,
        first: f.from, last: f.to, source: f.source, recent: [], heard: now };
      this.talks.set(key, talk);
      pair.talks.set(key, talk);
    }
    if (service) talk.server = service;
    talk.bytesAB += ab;
    talk.bytesBA += ba;
    talk.heard = now;
    if (f.protocol !== "Unknown") talk.protocol = f.protocol;
    talk.kind = kindOf(talk.protocol, port ?? Math.min(ea.port ?? 65535, eb.port ?? 65535), f.transport);
    if (ab + ba > 0) {
      talk.last = Math.max(talk.last, f.to);
      pair.last = Math.max(pair.last, f.to);
      pair.heard = now;
      pair.quiet = false;
      const amount = { from: f.from, to: f.to, ab, ba };
      talk.recent.push(amount);
      this.spread(pair, amount, 1);
    }
    pair.source = f.source;
    // A request that nobody answers makes no server.
    if (service && port !== undefined && talk.bytesAB > 0 && talk.bytesBA > 0) this.serve(service === "a" ? a : b, service === "a" ? b : a, port, talk, now);
  }

  private serverPort(a: number | undefined, b: number | undefined, opener: "a" | "b" | undefined): "a" | "b" | undefined {
    if (a === undefined || b === undefined) return undefined;
    if (opener) return opener === "a" ? "b" : "a";
    const sa = isServicePort(a), sb = isServicePort(b);
    if (sa && sb) return a === b ? undefined : a < b ? "a" : "b";
    return sa ? "a" : sb ? "b" : undefined;
  }

  private serve(host: string, client: string, port: number, talk: Talk, now: number): void {
    let own = this.services.get(host);
    if (!own) this.services.set(host, (own = new Map()));
    const k = `${talk.transport} ${port}`, s = own.get(k);
    if (s) { if (s.clients.size < 1000) s.clients.add(client); s.last = now; s.protocol = talk.protocol; s.kind = talk.kind; s.source = talk.source; }
    else own.set(k, { port, transport: talk.transport, protocol: talk.protocol, kind: talk.kind, clients: new Set([client]), last: now, source: talk.source });
  }

  private spread(pair: Pair | undefined, s: Amount, sign: 1 | -1): void {
    if (!pair) return;
    const length = Math.max(s.to - s.from, 1);
    for (let t = Math.floor(s.from / STEP) * STEP; t < s.to || t === Math.floor(s.from / STEP) * STEP; t += STEP) {
      const part = s.to === s.from ? 1 : Math.max(0, Math.min(t + STEP, s.to) - Math.max(t, s.from)) / length;
      const b = pair.buckets.get(t) ?? [0, 0];
      pair.buckets.set(t, [Math.max(0, b[0] + sign * part * s.ab), Math.max(0, b[1] + sign * part * s.ba)]);
    }
  }

  /** How far an input's traffic reaches. It moves on while the input speaks, also when there is nothing to report. */
  private horizon(source: string): number { const h = this.habits.get(source); return h ? Math.max(h.to, this.clock.heard(source) - h.lag) : 0; }
  lag(source: string): number { return this.habits.get(source)?.lag ?? 0; }
  /** After the clock was set back, times in the future mean nothing. */
  rewind(): void { this.habits.clear(); }

  /** Speed of a conversation: its amounts in the time that one report of its source covers, and at least 5 seconds. */
  private rate(t: Talk): [number, number] {
    const end = this.horizon(t.source), window = Math.max(STEP, this.habits.get(t.source)?.span ?? 0), start = end - window;
    let ab = 0, ba = 0;
    for (const r of t.recent) {
      const part = r.to === r.from ? Number(r.to > start && r.to <= end) : Math.max(0, Math.min(r.to, end) - Math.max(r.from, start)) / (r.to - r.from);
      ab += r.ab * part; ba += r.ba * part;
    }
    return [(ab * 8000) / window, (ba * 8000) / window];
  }

  tick(now: number): void {
    for (const p of this.pairs.values()) {
      for (const t of p.talks.values()) {
        const oldest = this.horizon(t.source) - Math.max(MINUTE, 1.5 * (this.habits.get(t.source)?.span ?? 0));
        if (t.recent.length && t.recent[0]!.to < oldest) t.recent = t.recent.filter((r) => r.to >= oldest);
        if (now - t.heard > 10 * MINUTE || (now - t.heard > MINUTE && p.talks.size > 200)) { p.talks.delete(t.key); this.talks.delete(t.key); }
      }
      for (const k of p.buckets.keys()) if (k < now - (STEPS + 60) * STEP) p.buckets.delete(k);
      if (now - p.heard > MINUTE) {
        for (const t of p.talks.values()) this.talks.delete(t.key);
        p.talks.clear();
        p.quiet = true;
        if (now - p.heard > STEPS * STEP) this.pairs.delete(p.id);
      }
    }
    for (const [h, own] of this.services) {
      for (const [k, s] of own) if (now - s.last > DAY) own.delete(k);
      if (!own.size) this.services.delete(h);
    }
  }

  /** One host turned out to be another. */
  join(from: string, to: string): void {
    for (const p of [...this.pairs.values()]) {
      if (p.a !== from && p.b !== from) continue;
      this.pairs.delete(p.id);
      const na = p.a === from ? to : p.a, nb = p.b === from ? to : p.b;
      if (na === nb) { for (const t of p.talks.values()) this.talks.delete(t.key); continue; }
      const flip = na > nb, id = flip ? `${nb}|${na}` : `${na}|${nb}`;
      const target = this.pairs.get(id) ?? { ...p, id, a: flip ? nb : na, b: flip ? na : nb, talks: new Map(), buckets: new Map() };
      this.pairs.set(id, target);
      target.heard = Math.max(target.heard, p.heard);
      target.last = Math.max(target.last, p.last);
      target.quiet &&= p.quiet;
      for (const t of p.talks.values()) {
        const swap = <T>(x: T, y: T): [T, T] => (flip ? [y, x] : [x, y]);
        [t.portA, t.portB] = swap(t.portA, t.portB);
        [t.bytesAB, t.bytesBA] = swap(t.bytesAB, t.bytesBA);
        if (flip) t.recent = t.recent.map((r) => ({ ...r, ab: r.ba, ba: r.ab }));
        if (flip && t.opener) t.opener = t.opener === "a" ? "b" : "a";
        if (flip && t.server) t.server = t.server === "a" ? "b" : "a";
        this.talks.delete(t.key);
        if (flip) { const [tr, a1, p1, b1, p2] = t.key.split(" "); t.key = `${tr} ${b1} ${p2} ${a1} ${p1}`; }
        t.tunnel = id;
        this.talks.set(t.key, t);
        target.talks.set(t.key, t);
      }
      for (const [k, [x, y]] of p.buckets) {
        const b = target.buckets.get(k) ?? [0, 0];
        target.buckets.set(k, flip ? [b[0] + y, b[1] + x] : [b[0] + x, b[1] + y]);
      }
    }
    const moved = this.services.get(from);
    if (moved) { this.services.set(to, new Map([...moved, ...(this.services.get(to) ?? [])])); this.services.delete(from); }
    for (const own of this.services.values()) for (const s of own.values()) if (s.clients.delete(from)) s.clients.add(to);
  }

  tunnels(): Record<string, Tunnel> {
    const out: Record<string, Tunnel> = {};
    for (const p of this.pairs.values()) {
      if (p.quiet) continue;
      let ab = 0, ba = 0, all = 0;
      const shares = new Map<string, { kind: Kind; bytes: number }>(), kinds = new Map<Kind, number>(), used = new Map<string, { part: Part; bytes: number }>();
      for (const t of p.talks.values()) {
        const [x, y] = this.rate(t), bytes = t.recent.reduce((n, r) => n + r.ab + r.ba, 0);
        ab += x; ba += y; all += bytes;
        const s = shares.get(t.protocol);
        if (s) s.bytes += bytes; else shares.set(t.protocol, { kind: t.kind, bytes });
        kinds.set(t.kind, (kinds.get(t.kind) ?? 0) + bytes);
        const port = t.server === "a" ? t.portA : t.server === "b" ? t.portB : undefined, k = `${t.server} ${t.transport} ${port} ${t.protocol}`, u = used.get(k);
        if (u) { u.bytes += bytes; u.part.ab += x; u.part.ba += y; }
        else used.set(k, { bytes, part: { ...(t.server && port !== undefined && { side: t.server, port }), transport: t.transport, protocol: t.protocol, kind: t.kind, ab: x, ba: y } });
      }
      if (all) p.kind = [...kinds].sort((x, y) => y[1] - x[1])[0]![0];
      out[p.id] = {
        id: p.id, a: p.a, b: p.b, rateAB: Math.round(ab), rateBA: Math.round(ba), kind: p.kind, count: p.talks.size, last: p.last, stale: this.clock.stale(p.source), source: p.source,
        protocols: [...shares].sort((x, y) => y[1].bytes - x[1].bytes).slice(0, 6).map(([protocol, s]) => ({ protocol, kind: s.kind, share: all ? Math.round((s.bytes / all) * 100) / 100 : 0 })),
        parts: fold([...used.values()].sort((x, y) => y.bytes - x.bytes).map((u) => u.part)).map((q) => ({ ...q, ab: Math.round(q.ab), ba: Math.round(q.ba) })),
      };
    }
    return out;
  }

  get whole(): boolean { return [...this.habits.keys()].every((s) => !this.clock.stale(s)); }
  /** Average speed over the last minute, both ways together, by tunnel. Undefined if no source is speaking. */
  minutes(): Map<string, number> | undefined {
    const live = [...this.habits.keys()].filter((s) => !this.clock.stale(s));
    if (!live.length) return undefined;
    const out = new Map<string, number>();
    for (const p of this.pairs.values()) {
      if (this.clock.stale(p.source)) continue;
      const end = Math.floor(this.horizon(p.source) / STEP) * STEP;
      let bytes = 0;
      for (let t = end - MINUTE; t < end; t += STEP) { const b = p.buckets.get(t); if (b) bytes += b[0] + b[1]; }
      if (bytes) out.set(p.id, (bytes * 8000) / MINUTE);
    }
    return out;
  }

  /** Tunnels that ended within the last 10 minutes. */
  past(): { id: string; a: string; b: string }[] { return [...this.pairs.values()].filter((p) => p.quiet).map(({ id, a, b }) => ({ id, a, b })); }

  detail(id: string, now: number): TunnelDetail | undefined {
    const p = this.pairs.get(id);
    if (!p) return undefined;
    const end = Math.ceil(now / STEP) * STEP;
    return {
      id,
      history: Array.from({ length: STEPS }, (_, i) => {
        const b = p.buckets.get(end - (STEPS - i) * STEP) ?? [0, 0];
        return [(b[0] * 8000) / STEP, (b[1] * 8000) / STEP];
      }),
      conversations: [...p.talks.values()].map((t) => {
        const [rateAB, rateBA] = this.rate(t), { key: _, tunnel: __, recent: ___, heard: ____, server: _____, ...rest } = t;
        return { ...rest, rateAB, rateBA };
      }).sort((x, y) => y.rateAB + y.rateBA - x.rateAB - x.rateBA || y.last - x.last),
    };
  }

  serves(host: string): Serves[] {
    return [...(this.services.get(host)?.values() ?? [])].map(({ clients, last: _, source, ...s }) => ({ ...s, clients: clients.size, stale: this.clock.stale(source) })).sort((a, b) => a.port - b.port);
  }

  static hostRates(tunnels: Iterable<Tunnel>): Map<string, Rate> {
    const out = new Map<string, Rate>(), get = (h: string) => { let r = out.get(h); if (!r) out.set(h, (r = { in: 0, out: 0 })); return r; };
    for (const t of tunnels) {
      const a = get(t.a), b = get(t.b);
      a.out += t.rateAB; b.in += t.rateAB; b.out += t.rateBA; a.in += t.rateBA;
    }
    return out;
  }
}
