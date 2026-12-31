/** Where hosts are drawn: where the server puts them, gliding there when that changes, or where a hand holds them. */
import type { Place, Places } from "../../engine/src/layout.ts";

const SECONDS = 1.1, CLOSE = 0.02, /** so many at once just appear in their new places */ MOST = 600;
const apart = (a: Place, b: Place) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export class Arrangement {
  private goal: Places = {};
  private shown: Places = {};
  private glides = new Map<string, { from: Place; since: number }>();
  /** put somewhere by hand. The server's word counts again once it says the same, or after `until`. */
  private own = new Map<string, { at: Place; until: number }>();
  private touched = false;

  /** Whether `frame` has something new. */
  get moving(): boolean { return this.touched || this.glides.size > 0; }

  /** Takes over what the server or a recording says. Times are in seconds. */
  take(goal: Places, now: number): Places {
    const started: string[] = [];
    for (const [id, to] of Object.entries(goal)) {
      const was = this.shown[id], mine = this.own.get(id);
      if (mine) {
        if (apart(mine.at, to) >= CLOSE && now < mine.until) continue;
        this.own.delete(id);
      }
      if (id.startsWith("@") || !was || apart(this.glides.has(id) ? this.goal[id]! : was, to) < CLOSE) continue;
      this.glides.set(id, { from: was, since: now });
      started.push(id);
    }
    if (started.length > MOST) for (const id of started) this.glides.delete(id);
    this.goal = goal;
    return this.frame(now);
  }
  /** The places at this moment. */
  frame(now: number): Places {
    this.touched = false;
    const next: Places = { ...this.goal };
    for (const [id, g] of this.glides) {
      const to = this.goal[id], t = Math.min(1, Math.max(0, (now - g.since) / SECONDS)), s = t * t * (3 - 2 * t);
      if (!to || t >= 1 || this.own.has(id)) this.glides.delete(id); else next[id] = g.from.map((v, i) => v + (to[i]! - v) * s) as Place;
    }
    for (const [id, { at }] of this.own) if (this.goal[id]) next[id] = at; else this.own.delete(id);
    return (this.shown = next);
  }
  hold(id: string, at: Place): void { this.own.set(id, { at, until: Infinity }); this.touched = true; }
  /** Let go. Unless somebody else confirms the place, it only lasts until then. */
  release(id: string, until = Infinity): void { const mine = this.own.get(id); if (mine) mine.until = until; }
  /** Lets one, or everybody, go back to where they were before. */
  reset(now: number, only?: string): void {
    for (const id of only === undefined ? [...this.own.keys()] : [only]) if (this.own.delete(id)) this.glides.set(id, { from: this.shown[id]!, since: now });
    this.touched = true;
  }
}
