/** The others who look at the same network: what to tell them, and where they are at this moment. No drawing and no clock in here. */
import type { Place } from "../../engine/src/layout.ts";
import type { Me, People, Person } from "../../engine/src/people.ts";
import { SPEEDS } from "./playback/player.ts";
import type { Player } from "./playback/player.ts";
import { turn } from "./flight.ts";
import type { Pose } from "./flight.ts";

/** Seconds: at most this often one tells something; drawn this much late, between two known places; a mark lasts; without a move for so long one is away. */
const EVERY = 0.1, LATE = 0.15, MARK = 10, IDLE = 300;
interface Sample { t: number; pose: Pose }
export interface Other { id: number; person: Person; /** when that was heard */ came: number; /** oldest first */ way: Sample[]; mark?: { at: Place; n: number; until: number } }
export type Near = Extract<Person, Me>;
export const isNear = (p: Person): p is Near => !("elsewhere" in p);
export type Mine = Omit<Me, "name" | "state" | "point" | "clock">;
type Clock = NonNullable<Me["clock"]>;

export class Company {
  /** one's own number, once the server has told it. Without it, this is switched off. */
  you: number | undefined;
  full = false;
  readonly others = new Map<number, Other>();
  name = "";
  mark: { at: Place; n: number; until: number } | undefined;
  private told = "";
  private toldAt = -Infinity;
  private still = { text: "", since: 0 };

  hear(m: People, now: number): void {
    if (m.full) { this.full = true; return; }
    if (m.you !== undefined) { this.you = m.you; this.full = false; this.others.clear(); this.told = ""; }
    for (const id of m.gone) this.others.delete(id);
    for (const p of m.people) {
      const before = this.others.get(p.id), o: Other = before ?? { id: p.id, person: p, came: now, way: [] }, was = before?.person;
      o.person = p; o.came = now;
      this.others.set(p.id, o);
      if (!isNear(p)) { o.way = []; delete o.mark; continue; }
      // Somebody who comes from another room, or jumps far, isn't drawn on the way.
      const last = o.way.at(-1), sample = { t: now, pose: { at: p.at, yaw: p.yaw, pitch: p.pitch } };
      if (was && !isNear(was)) o.way = [];
      // After a pause they set off now, and not when they last moved.
      else if (last && now - last.t > EVERY * 3) o.way.push({ t: now - EVERY, pose: last.pose });
      o.way.push(sample);
      if (o.way.length > 30) o.way.shift();
      if (p.point && p.point.n !== o.mark?.n && p.age < 2000) o.mark = { at: p.point.at, n: p.point.n, until: now + MARK };
    }
  }
  /** The connection ended. */
  lost(): void { this.you = undefined; this.others.clear(); this.told = ""; }

  /** Where somebody is drawn. */
  pose(id: number, now: number): Pose | undefined {
    const way = this.others.get(id)?.way, t = now - LATE;
    if (!way?.length) return undefined;
    const i = way.findIndex((s) => s.t > t);
    if (i < 0) return way.at(-1)!.pose;
    if (i === 0) return way[0]!.pose;
    const a = way[i - 1]!, b = way[i]!, k = (t - a.t) / (b.t - a.t);
    return { at: a.pose.at.map((v, j) => v + (b.pose.at[j]! - v) * k) as Place, yaw: a.pose.yaw + turn(a.pose.yaw, b.pose.yaw) * k, pitch: a.pose.pitch + (b.pose.pitch - a.pose.pitch) * k };
  }
  /** Those in the same room, with where they are now. */
  near(now: number): { id: number; p: Near; pose: Pose }[] { return [...this.others.values()].flatMap(({ id, person: p }) => { const pose = this.pose(id, now); return isNear(p) && pose ? [{ id, p, pose }] : []; }); }
  /** What those in the same room said last, and how old that is by now. */
  words(now: number): Near[] { return [...this.others.values()].flatMap(({ person: p, came }) => (isNear(p) ? [{ ...p, age: p.age + (now - came) * 1000 }] : [])); }
  marks(now: number): { id: number; at: Place; left: number }[] {
    const all = [...this.others.values()].map((o) => [o.id, o.mark] as const).concat([[this.you ?? 0, this.mark]]);
    return all.flatMap(([id, m]) => (m && m.until > now ? [{ id, at: m.at, left: (m.until - now) / MARK }] : []));
  }
  point(at: Place, now: number): void { this.mark = { at: round(at), n: (this.mark?.n ?? Math.floor(Math.random() * 1e6)) + 1, until: now + MARK }; }

  /** What to send now, if there is something new. */
  say(mine: Mine, clock: Clock | undefined, hidden: boolean, now: number): Me | undefined {
    if (this.you === undefined || now - this.toldAt < EVERY) return undefined;
    const doing = { ...mine, at: round(mine.at), yaw: tidy(mine.yaw), pitch: tidy(mine.pitch) }, text = JSON.stringify([doing, this.mark?.n, clock?.n]);
    if (text !== this.still.text) this.still = { text, since: now };
    const me: Me = { ...doing, name: this.name, state: hidden || now - this.still.since > IDLE ? "away" : "here", ...(this.mark && { point: { at: this.mark.at, n: this.mark.n } }), ...(clock && { clock }) }, all = JSON.stringify({ ...me, ...(clock?.playing && { clock: clock.n }) }); // that time goes on is no news
    if (all === this.told) return undefined;
    this.told = all; this.toldAt = now;
    return me;
  }
}
const tidy = (v: number) => Math.round((v % (2 * Math.PI)) * 1000) / 1000 + 0;
const round = (p: Place) => p.map((v) => Math.round(v * 100) / 100 + 0) as Place;

/** One moment for everybody in a recording: the last who pauses, jumps or changes the speed does it for all. */
export class SharedTime {
  /** false: a time of one's own */
  on = true;
  private word: { clock: Clock; at: number } | undefined;
  /** how the player was left, to see whether somebody has touched it since */
  private since: number | undefined;
  private left: { t: number; playing: boolean; speed: number } | undefined;

  forget(): void { this.word = this.left = this.since = undefined; }
  /** Before the player moves on. */
  before(p: Player, others: Iterable<Person>, now: number, /** one's own number */ you = 0): void {
    this.since ??= now;
    const l = this.left;
    let high = this.word?.clock.n ?? 0, theirs: { clock: Clock; at: number } | undefined;
    for (const o of others) if (isNear(o) && o.clock && SPEEDS.includes(o.clock.speed) && (o.clock.n > high || (o.clock.n === high && !theirs && this.mine && o.id < you))) { high = o.clock.n; theirs = { clock: o.clock, at: now - o.age / 1000 }; }
    if (l && (l.t !== p.t || l.playing !== p.playing || l.speed !== p.speed)) { this.word = { clock: { t: p.t, playing: p.playing, speed: p.speed, n: high + 1 }, at: now }; this.mine = true; return; }
    if (!this.on) return;
    if (theirs) { this.word = theirs; this.mine = false; }
    // Whoever is there first says where it is, once it is clear that nobody else has.
    if (!this.word) { if (now - this.since > 1.5) { this.word = { clock: { t: p.t, playing: p.playing, speed: p.speed, n: 1 }, at: now }; this.mine = true; } return; }
    const { clock: c, at } = this.word, t = Math.min(p.end, Math.max(p.begin, c.playing ? c.t + (now - at) * 1000 * c.speed : c.t)), playing = c.playing && t < p.end;
    if (theirs) { p.speed = c.speed; p.playing = playing; }
    // Small differences don't matter, and a page that slept catches up.
    if (theirs || (playing && p.playing && Math.abs(p.t - t) > 400 * c.speed)) p.jump(t);
  }
  /** After it has moved on. */
  after(p: Player): void { this.left = { t: p.t, playing: p.playing, speed: p.speed }; }
  /** the last word was one's own */
  private mine = false;
  /** What to tell the others: the present moment, for those who come later. */
  present(p: Player): Clock | undefined { return this.on && this.word ? { t: p.t, playing: p.playing, speed: p.speed, n: this.word.clock.n } : undefined; }
}

/** The same capture has the same fingerprint in every browser. Nobody can tell from it what is in it. */
export function fingerprint(parts: (string | number)[]): string {
  let a = 0xdeadbeef, b = 0x41c6ce57, c = 0x9e3779b9;
  const text = parts.join("|");
  for (let i = 0; i < text.length; i++) { const x = text.charCodeAt(i); a = Math.imul(a ^ x, 2654435761); b = Math.imul(b ^ x, 1597334677); c = Math.imul(c ^ x ^ (a >>> 13), 2246822507); }
  return [a ^ (b >>> 15), b ^ (c >>> 13), c ^ (a >>> 16)].map((v) => (v >>> 0).toString(16).padStart(8, "0")).join("");
}
