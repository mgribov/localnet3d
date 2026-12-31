/** A recording being played: the worker that holds it, its clock, and what is on its way at the moment. */
import type { LineDetail } from "../../../engine/src/lines.ts";
import type { Happening } from "../../../engine/src/watch.ts";
import type { Scene } from "../../../engine/src/scene.ts";
import type { FromWorker, ListedPacket, Packets, ToWorker } from "./messages.ts";
import type { Profile } from "./moment.ts";
import { Player } from "./player.ts";

export interface Desk { postMessage(m: ToWorker): void; terminate(): void; onmessage: ((e: { data: FromWorker }) => void) | null; onerror?: ((e: { message?: string }) => void) | null }
export interface Told { scene(s: Scene, /** the lines it was asked about */ lines: string[], details: Record<string, LineDetail | undefined>, packets: Record<string, ListedPacket[]>): void; failed(text: string): void; changed(): void; /** asks who owns some addresses */ owners(addresses: string[], answer: (o: Record<string, string>) => void): void }
/** ms between two pictures while it plays */
const PAUSE = 120;

export class Playback {
  readonly name: string;
  readonly player = new Player();
  /** what was unusual in it, once all is read */
  events: Happening[] = [];
  progress: Extract<FromWorker, { type: "progress" }> | undefined;
  private desk: Desk;
  private told: Told;
  private asked = "";
  private open = false;
  private n = 0;
  private wait = 0;
  private flying: Packets | undefined;
  private fetching = false;
  private over = false;

  constructor(file: File, profile: Profile, desk: Desk, told: Told) {
    this.name = file.name;
    this.desk = desk;
    this.told = told;
    desk.onmessage = ({ data }) => { if (!this.over) this.hear(data); };
    desk.onerror = (e) => { if (!this.over) told.failed(`${file.name} can't be read: ${e.message ?? "something went wrong"}`); };
    desk.postMessage({ type: "open", file, name: file.name, profile });
  }
  end(): void { this.over = true; this.desk.terminate(); }

  private hear(m: FromWorker): void {
    if (m.type === "owners") return this.told.owners(m.addresses, (owners) => { if (!this.over) this.desk.postMessage({ type: "owners", owners }); });
    if (m.type === "events") { this.events = m.events; this.asked = ""; return this.told.changed(); }
    if (m.type === "failed") return this.told.failed(m.text);
    if (m.type === "progress") {
      const first = !this.progress, old = this.progress?.end;
      this.progress = m;
      this.player.range(m.begin, m.end);
      if (first) this.player.playing = true;
      if (this.flying && old) this.flying.to = Math.min(this.flying.to, old); // after that, there may be more now
      this.asked = "";
      this.told.changed();
      if (m.done) this.flying = undefined;
    } else if (m.type === "scene") {
      this.open = false;
      this.told.scene(m.scene, Object.keys(m.packets), m.details, m.packets);
    } else if (m.type === "packets") { this.fetching = false; this.flying = m; } else { this.player.playing = false; this.player.jump(m.t); this.told.changed(); }
  }

  /** `lines` are those with an open panel. */
  frame(seconds: number, lines: string[]): void {
    const p = this.player;
    if (!this.progress) return;
    // While more is being read, the end is not the end yet.
    if (this.progress.done) p.frame(seconds); else { const on = p.playing; p.frame(seconds, this.progress.end); p.playing = on; }
    this.wait -= seconds * 1000;
    const want = `${p.t} ${lines.join()}`;
    if (!this.open && want !== this.asked && (this.wait <= 0 || !p.playing)) {
      this.asked = want; this.open = true; this.wait = PAUSE;
      this.desk.postMessage({ type: "scene", n: ++this.n, t: p.t, lines });
    }
    if (p.single && !this.fetching && !(this.flying && this.flying.from <= p.t - p.span && this.flying.to >= Math.min(p.end, p.t))) {
      this.fetching = true;
      this.desk.postMessage({ type: "packets", n: ++this.n, from: p.t - 1.5 * p.span, to: p.t + 2 * p.span });
    }
  }
  /** Arranges everybody anew, by what the live side knows now. */
  again(profile: Profile): void { if (this.progress?.done) this.desk.postMessage({ type: "profile", profile }); }
  step(by: 1 | -1): void { this.desk.postMessage({ type: "step", t: this.player.t, by }); }

  /** Calls back for each packet that is on its way now, with how far it has come, from 0 to 1. */
  under(way: (line: string, forward: boolean, size: number, progress: number) => void): void {
    const p = this.player, f = this.flying;
    if (!p.single || !f) return;
    for (let i = 0; i < f.at.length; i++) { const age = p.t - f.at[i]!; if (age < 0 || age >= p.span) continue; way(f.lines[f.line[i]!]!, f.forward[i]!, f.size[i]!, age / p.span); if (f.far[i]! >= 0) way(f.lines[f.far[i]!]!, f.forward[i]!, f.size[i]!, age / p.span); }
  }
}
