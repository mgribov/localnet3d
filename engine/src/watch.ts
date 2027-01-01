/**
 * Notices what is unusual, and what happens: traffic spikes, new devices, and the comings and goings of trouble. It has no clock and no disk: time and
 * what was learned before are passed in.
 */
import { isLinkLocal, isV6 } from "./addresses.ts";
import { INTERNET } from "./identity.ts";
import { GATE } from "./lines.ts";
import type { Host, Picture, Trouble } from "./picture.ts";
import { speedText } from "./trouble.ts";

export interface Limits { /** Mbit/s that a spike has at least */ spike: number; /** the same, for a line known for less than a day */ unknown: number; /** how many times its usual peak */ times: number; /** hours in which every device counts as known */ learn: number }
export const LIMITS: Limits = { spike: 10, unknown: 50, times: 5, learn: 24 };

/** Something that happened. `over` ends what began with the same key. */
export interface Happening { at: number; key: string; type: Trouble["type"] | "gone"; text: string; host?: string; line?: string; over?: true }

/** day -> how many minutes each level was reached, as [level, minutes] */
type Days = Record<string, [number, number][]>;
export interface Learned {
  /** when it began to watch */ since?: number;
  /** day -> minutes it was watching */ minutes?: Record<string, number>;
  lines?: Record<string, { first: number; days: Days }>;
  /** hardware address -> 0 if known, or since when it is new */ macs?: Record<string, number>;
  /** address -> who holds it, since when, and when that was last seen */ held?: Record<string, { mac: string; since: number; seen: number }>;
  /** address -> a holder that changed, until somebody has seen it */ moved?: Record<string, { mac: string; at: number; text: string }>;
}
export interface Around {
  /** when an address was last heard */ seen?(address: string): number | undefined;
  /** false if a source of traffic has stopped, so that nothing can be said about ends */ whole?: boolean;
  /** nobody has come or gone since the last step */ still?: boolean;
}
interface Spike { since: number; threshold: number; peak: number; text: string; /** since when it is low */ low?: number }

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, WEEK = 7, STEADY = 3 * DAY, GRACE = 3 * MINUTE, SILENT = 5 * MINUTE;
/** Levels are a quarter of an octave apart, which is near enough. Below 1 Mbit/s nothing can matter. */
const LEAST = 1e6, levelOf = (rate: number) => Math.round(4 * Math.log2(rate / 1e4)), rateOf = (level: number) => 1e4 * 2 ** (level / 4);
const dayOf = (t: number) => Math.floor(t / DAY);
const span = (ms: number) => { const m = Math.max(1, Math.round(ms / MINUTE)), [n, unit] = m < 90 ? [m, "minute"] : [Math.round(m / 60), "hour"]; return `${n} ${unit}${n === 1 ? "" : "s"}`; };
const lineId = (a: string, b: string) => (b === GATE || (a !== GATE && a < b) ? `${a}|${b}` : `${b}|${a}`);
const endsOf = (line: string): [string, string] => { const i = line.indexOf("|"); return [line.slice(0, i), line.slice(i + 1)]; };

/** Tells a few changes an hour, and then only that it keeps changing. */
class Patience {
  private told = new Map<string, number[]>();
  private muted = new Map<string, number>();
  /** "say", "last" for the one that says it keeps changing, or "mute" */
  ask(key: string, now: number, most: number, time: number): "say" | "last" | "mute" {
    const list = (this.told.get(key) ?? []).filter((t) => t <= now && now - t < time);
    list.push(now);
    this.told.set(key, list.slice(-most - 1));
    if (this.muted.has(key)) { this.muted.set(key, now + time); return "mute"; }
    if (list.length <= most) return "say";
    this.muted.set(key, now + time);
    return "last";
  }
  /** Those that have been calm for long enough. */
  calm(now: number): string[] { const out = [...this.muted].filter(([, until]) => now >= until).map(([k]) => k); for (const k of out) { this.muted.delete(k); this.told.delete(k); } return out; }
}

export class Watcher {
  private limits: Limits;
  private learned: Required<Omit<Learned, "since">> & { since: number | undefined };
  private spikes = new Map<string, Spike>();
  /** what has begun and isn't over. `sure` once it was seen since the start. */
  private open = new Map<string, { event: Happening; sure: boolean; source?: string }>();
  private ports = new Map<string, { up: boolean; speed: number; name: string; host?: string }>();
  private silent: Set<string> | undefined;
  /** what to say of spikes that have just ended */
  private ended = new Map<string, string>();
  private patience = new Patience();
  private hosts: Picture["hosts"] = {};
  private started: number | undefined;
  /** since when all sources speak */
  private liveSince: number | undefined;
  /** what was last said about something that comes and goes */
  private told = new Map<string, Happening>();
  private sampled = -Infinity;
  private now = 0;

  /** `events` are those of before, oldest first, and `known` the hosts of a time when nobody watched yet. For a recording, `given` is the usual peak of each line. */
  private given: Record<string, number> | undefined;
  constructor(learned: Learned, events: Happening[], limits: Limits = LIMITS, known: { macs: string[]; first: number }[] = [], given?: Record<string, number>) {
    this.given = given;
    this.limits = limits;
    this.learned = { since: learned.since, minutes: { ...learned.minutes }, lines: { ...learned.lines }, macs: { ...learned.macs }, held: { ...learned.held }, moved: { ...learned.moved } };
    if (learned.since === undefined && known.length) { this.learned.since = Math.min(...known.map((k) => k.first)); for (const k of known) for (const m of k.macs) this.learned.macs[m] = 0; }
    for (const e of events) if (e.type === "new" || e.type === "gone") continue; else if (e.over) this.open.delete(e.key); else if (!e.key.startsWith("port ")) this.open.set(e.key, { event: e, sure: false });
  }

  saved(): Learned { return { ...this.learned, ...(this.learned.since === undefined ? {} : { since: this.learned.since }) } as Learned; }
  private name(id: string): string { return id === GATE ? "the internet" : this.hosts[id]?.label ?? "a host that has gone"; }

  /** `minutes` are the average speeds of all lines over the last minute, or undefined if nobody reports traffic now. */
  step(now: number, picture: Pick<Picture, "hosts" | "troubles" | "ports" | "layers">, minutes: Map<string, number> | undefined, around: Around = {}): Happening[] {
    const out: Happening[] = [], live = picture.layers.every((l) => l.state === "live");
    if (now < this.now - MINUTE) { for (const s of this.spikes.values()) { s.since = Math.min(s.since, now); delete s.low; } this.sampled = -Infinity; this.started = now; }
    if (this.now && now - this.now > 10 * MINUTE) { // it slept, or the clock was set right: that time taught nothing
      if (this.learning) this.learned.since! += now - this.now;
      this.liveSince = undefined;
    }
    this.now = now;
    this.started ??= now;
    if (!live) this.liveSince = undefined; else this.liveSince ??= now;
    this.learned.since = Math.min(this.learned.since ?? now, now);
    this.hosts = picture.hosts;
    if (minutes) this.traffic(now, minutes, around.whole ?? true);
    if (!around.still) this.devices(now, out, around);
    this.links(now, picture, out);
    const speaks = new Set(picture.layers.filter((l) => l.state === "live").map((l) => l.source));
    this.troubled(now, [...picture.troubles, ...this.spiking()], (source) => (source ? speaks.has(source) : live), !!minutes, out);
    return out;
  }

  // Spikes

  private get learning(): boolean { return this.now - (this.learned.since ?? this.now) < this.limits.learn * HOUR; }
  /** Minutes it was watching in the last 7 days, since some time. */
  private watched(since: number, now: number): number { const from = Math.max(dayOf(now) - WEEK, dayOf(since)); let n = 0; for (const [d, m] of Object.entries(this.learned.minutes)) if (Number(d) >= from) n += m; return n; }
  /** Half a day of watching within the week is the least that says what is usual. */
  private isKnown(first: number, now: number): boolean { return now - first >= DAY && this.watched(first, now) >= 720; }

  private traffic(now: number, minutes: Map<string, number>, whole: boolean): void {
    const { lines } = this.learned, today = String(dayOf(now)), sample = now - this.sampled >= MINUTE;
    for (const [id, s] of this.spikes) {
      const rate = minutes.get(id) ?? 0;
      s.peak = Math.max(s.peak, rate);
      if (rate >= s.threshold / 2) delete s.low; else if (!whole) { if (s.low !== undefined) s.low = now; } else if (now - (s.low ??= now) >= SILENT) {
        const [a, b] = endsOf(id);
        this.ended.set(`spike ${id}`, `${this.name(a)} and ${this.name(b)}: up to ${speedText(Number(s.peak.toPrecision(3)))} for ${span(s.low - s.since)}`);
        this.spikes.delete(id);
      }
    }
    for (const [id, rate] of minutes) {
      if (rate <= 0) continue;
      const l = (lines[id] ??= { first: now, days: {} });
      if (l.first > now) l.first = now;
      if (!this.spikes.has(id)) {
        const usual = this.given ? this.given[id] : this.isKnown(l.first, now) ? this.usualOf(id, now) : undefined, threshold = usual === undefined ? this.limits.unknown * 1e6 : Math.max(this.limits.spike * 1e6, this.limits.times * usual);
        if (rate >= threshold) {
          const [a, b] = endsOf(id), before = usual === undefined || usual < LEAST ? "which is unusual" : `usually up to ${speedText(Number(usual.toPrecision(1)))}`;
          this.spikes.set(id, { since: now, threshold, peak: rate, text: `${this.name(a)} and ${this.name(b)}: ${speedText(Number(rate.toPrecision(3)))}, ${before}` });
        }
      }
      if (sample && rate >= LEAST) {
        const day = (l.days[today] ??= []), level = levelOf(rate), at = day.find((x) => x[0] === level);
        if (at) at[1]++; else day.push([level, 1]);
      }
    }
    if (!sample) return;
    this.sampled = now;
    this.learned.minutes[today] = (this.learned.minutes[today] ?? 0) + 1;
    if (this.learned.minutes[today] !== 1) return;
    // A new day: the ones of more than a week ago no longer count.
    const old = (d: string) => Number(d) <= dayOf(now) - WEEK - 1;
    for (const d of Object.keys(this.learned.minutes)) if (old(d)) delete this.learned.minutes[d];
    for (const [id, l] of Object.entries(lines)) {
      for (const d of Object.keys(l.days)) if (old(d)) delete l.days[d];
      if (!Object.keys(l.days).length && now - l.first > 30 * DAY && !endsOf(id).every((h) => h === GATE || this.hosts[h])) delete lines[id];
    }
  }

  /** The level a line stayed under 95% of the time, or reached on three days. */
  private usualOf(id: string, now: number): number {
    const l = this.learned.lines[id], sums = new Map<number, number>(), peaks: number[] = [], from = Math.max(dayOf(now) - WEEK, dayOf(l?.first ?? now));
    const total = this.watched(l?.first ?? now, now);
    let above = 0;
    for (const [d, levels] of Object.entries(l?.days ?? {})) if (Number(d) >= from) { peaks.push(Math.max(...levels.map((x) => x[0]))); for (const [level, n] of levels) sums.set(level, (sums.get(level) ?? 0) + n); }
    const often = peaks.sort((a, b) => b - a)[2];
    for (const [level, n] of [...sums].sort((a, b) => b[0] - a[0])) if ((above += n) > total * 0.05) return rateOf(Math.max(level, often ?? -Infinity));
    return often === undefined ? 0 : rateOf(often);
  }
  /** The usual peak of every line that is known for a day, for playback. */
  usual(): Record<string, number> { return Object.fromEntries(Object.entries(this.learned.lines).filter(([, l]) => this.isKnown(l.first, this.now)).map(([id]) => [id, this.usualOf(id, this.now)])); }

  private spiking(): Trouble[] { return [...this.spikes].map(([line, s]) => ({ id: `spike ${line}`, type: "spike", host: endsOf(line)[0], line, text: s.text, since: s.since })); }

  // Devices

  private devices(now: number, out: Happening[], { seen }: Around): void {
    const { macs, held, moved } = this.learned, learning = this.learning, by = new Map<string, Host>();
    const here = Object.values(this.hosts).filter((h) => h.group !== INTERNET);
    for (const h of here) for (const m of h.macs) by.set(m, h);
    for (const h of here) for (const m of h.macs) {
      if (macs[m] !== undefined) continue;
      // Known for long by its address, it only now shows its hardware.
      const known = learning || (h.macs.length === 1 && !!h.first && now - h.first > Math.max(DAY, this.limits.learn * HOUR));
      macs[m] = known ? 0 : now;
      if (!known) out.push({ at: now, key: `new ${m}`, type: "new", host: h.id, text: `${h.label} is new here` });
    }
    for (const h of here) if (h.macs.length === 1) for (const a of h.addresses) {
      if (isV6(a) || isLinkLocal(a)) continue;
      const mac = h.macs[0]!, was = held[a], heard = Math.min(now, seen?.(a) ?? now);
      if (now - heard > 10 * MINUTE) continue; // it still has it on paper only
      if (moved[a] && moved[a].mac !== mac) delete moved[a]; // given back
      if (was?.mac === mac) { if (heard - was.seen > HOUR || now < was.seen) was.seen = heard; continue; }
      held[a] = { mac, since: heard, seen: heard };
      if (!was || learning || was.seen - was.since < STEADY - 2 * HOUR || now - was.seen > DAY || macs[mac]) continue;
      const owner = by.get(was.mac);
      if (owner && owner.addresses.some((x) => !isV6(x) && x !== a)) continue; // it only got another address
      const text = `${a} belonged to ${owner?.label ?? was.mac}, and now ${h.label} answers there`;
      moved[a] = { mac, at: now, text };
      out.push({ at: now, key: `moved ${a}`, type: "new", host: h.id, text });
    }
    for (const [a, h] of Object.entries(held)) if (now - h.seen > 30 * DAY) delete held[a];

    const quiet = new Set(here.filter((h) => h.faded).map((h) => h.id));
    // While a source is silent, or was a moment ago, that nobody is heard says nothing about them.
    if (this.silent && (this.liveSince === undefined || now - this.liveSince < 15 * MINUTE)) return;
    if (this.silent) for (const id of quiet) if (!this.silent.has(id)) out.push({ at: now, key: `gone ${id}`, type: "gone", host: id, text: `${this.name(id)} hasn't been heard for a day` });
    this.silent = quiet;
  }
  /** Somebody recognized this host. True if that changes anything. */
  know(h: Pick<Host, "macs" | "addresses">): boolean {
    let any = false;
    for (const m of h.macs) if (this.learned.macs[m]) { this.learned.macs[m] = 0; any = true; }
    for (const a of h.addresses) if (this.learned.moved[a]) { delete this.learned.moved[a]; any = true; }
    return any;
  }
  private strangers(): Trouble[] {
    const out: Trouble[] = [];
    for (const h of Object.values(this.hosts)) {
      if (h.group === INTERNET || h.unanswered) continue;
      const since = Math.max(0, ...h.macs.map((m) => this.learned.macs[m] ?? 0));
      if (since) out.push({ id: `new ${h.macs.find((m) => this.learned.macs[m])}`, type: "new", host: h.id, since, text: `${h.label} is new here` });
      for (const a of h.addresses) { const m = this.learned.moved[a]; if (m && h.macs.includes(m.mac)) out.push({ id: `moved ${a}`, type: "new", host: h.id, since: m.at, text: m.text }); }
    }
    return out;
  }

  /** For playback: which devices are known, and whether that says anything yet. */
  strange(): { macs: string[]; learning: boolean } { return { macs: Object.entries(this.learned.macs).filter(([, v]) => !v).map(([m]) => m), learning: this.learning }; }

  troubles(): Trouble[] { return [...this.spiking(), ...this.strangers()]; }

  // What happens

  private tell(e: Happening, out: Happening[], most = 6, time = HOUR): void {
    if (this.given) { out.push(e); return; } // a recording marks every one
    const how = this.patience.ask(e.key, e.at, most, time);
    if (how !== "mute") this.told.set(e.key, e);
    if (how === "say") out.push(e); else if (how === "last") out.push({ ...e, text: `${e.text}. This keeps changing, so it isn't listed again until it has been calm for ${span(time)}` });
  }

  private links(now: number, { ports }: Pick<Picture, "ports">, out: Happening[]): void {
    for (const p of Object.values(ports)) {
      if (p.stale) continue;
      const one = p.hosts.length === 1 ? p.hosts[0] : undefined, was = this.ports.get(p.id), same = !p.up && !p.hosts.length ? was : undefined; // an empty port was somebody's a moment ago
      const next = { up: p.up, speed: p.speed, host: one ?? same?.host, name: one ? `${this.name(one)}'s link` : same?.name ?? `port ${p.port} of ${this.name(p.device)}` };
      this.ports.set(p.id, next);
      if (!was || (was.up === next.up && (was.speed === next.speed || !next.up))) continue;
      const text = !next.up ? `${next.name} is down (port ${p.port})` : !was.up ? `${next.name} is up again, ${speedText(next.speed)}` : `${next.name} has ${speedText(next.speed)}, it had ${speedText(was.speed)}`;
      this.tell({ at: now, key: `port ${p.id}`, type: "link", text, ...(next.host && { host: next.host }) }, out, 4, DAY);
    }
  }

  private troubled(now: number, list: Trouble[], speaks: (source: string | undefined) => boolean, traffic: boolean, out: Happening[]): void {
    const present = new Map(list.map((t) => [t.id, t])), calm = this.patience.calm(now);
    for (const t of list) {
      const known = this.open.get(t.id), event: Happening = { at: now, key: t.id, type: t.type, text: t.text, ...(t.host && { host: t.host }), ...(t.line && { line: t.line }) };
      if (known) {
        known.sure = true;
        if (t.source) known.source = t.source;
        if (known.event.type !== t.type) { known.event = event; this.tell(event, out); } // it got worse, or better
        else if (calm.includes(t.id)) { this.told.set(t.id, event); out.push(event); }
        continue;
      }
      this.open.set(t.id, { event, sure: true, ...(t.source && { source: t.source }) });
      this.tell(event, out);
    }
    for (const key of calm) { // it got well while nobody was told any more
      const last = this.told.get(key);
      if (last && !last.over && !this.open.has(key) && !key.startsWith("port ")) { const e: Happening = { ...last, at: now, over: true }; this.told.set(key, e); out.push(e); }
    }
    for (const [key, { event, sure, source }] of this.open) {
      if (present.has(key)) continue;
      // Silence of a source is no good news, and after a start they need a moment to speak.
      const spike = event.type === "spike";
      if (spike ? !traffic : event.type !== "input" && !speaks(source)) continue;
      if (!sure && now - this.started! < GRACE) continue;
      this.open.delete(key);
      const s = spike && this.ended.get(key);
      this.tell({ ...event, at: now, over: true, ...(s && { text: s }) }, out);
      this.ended.delete(key);
    }
  }

  isOpen(key: string): boolean { return this.open.has(key); }

  /** One host turned out to be another. */
  join(from: string, to: string): void {
    const moved = (id: string) => { const [a, b] = endsOf(id).map((x) => (x === from ? to : x)); return a === b ? undefined : lineId(a!, b!); }, { lines } = this.learned;
    for (const id of Object.keys(lines)) if (endsOf(id).includes(from)) {
      const next = moved(id), l = lines[id]!;
      delete lines[id];
      if (!next) continue;
      const there = lines[next];
      if (!there) { lines[next] = l; continue; }
      there.first = Math.min(there.first, l.first);
      for (const [d, levels] of Object.entries(l.days)) for (const [level, n] of levels) { const day = (there.days[d] ??= []), x = day.find((y) => y[0] === level); if (x) x[1] = Math.max(x[1], n); else day.push([level, n]); }
    }
    for (const [key, o] of [...this.open]) { // "check HOST disk", "down HOST"
      const [kind, id, ...rest] = key.split(" ");
      if (kind === "spike" || id !== from) continue;
      const next = [kind, to, ...rest].join(" ");
      this.open.delete(key);
      if (!this.open.has(next)) this.open.set(next, { ...o, event: { ...o.event, key: next, host: to } });
    }
    for (const [id, s] of [...this.spikes]) if (endsOf(id).includes(from)) { this.spikes.delete(id); const next = moved(id); if (next) { this.spikes.set(next, s); const o = this.open.get(`spike ${id}`); if (o) { this.open.delete(`spike ${id}`); this.open.set(`spike ${next}`, { ...o, event: { ...o.event, key: `spike ${next}`, line: next, host: endsOf(next)[0] } }); } } }
  }
}
