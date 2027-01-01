/** Passes on where people are, so that they see each other. Keeps only the last word of each, and nothing after they have left. */
import { MOST_PEOPLE, NAME, me } from "../../engine/src/people.ts";
import type { Me, People, Person } from "../../engine/src/people.ts";
import { clean } from "../../engine/src/text.ts";

const EVERY = 100, /** messages a second that are listened to */ RATE = 30;
export interface Member { hear(m: unknown): void; leave(): void }
interface Someone { id: number; last?: Me; at: number; send: (m: People) => void; busy: () => boolean; /** what was sent about the others */ said: Map<number, string>; heard: number; second: number }

export class Together {
  private people = new Map<number, Someone>();
  private timer: ReturnType<typeof setInterval>;
  private now: () => number;
  constructor(now: () => number = Date.now) { this.now = now; this.timer = setInterval(() => this.tick(), EVERY); this.timer.unref(); }
  end(): void { clearInterval(this.timer); }

  /** `busy` says that a connection can't keep up. It gets the present later. */
  join(send: (m: People) => void, busy: () => boolean = () => false): Member {
    if (this.people.size >= MOST_PEOPLE) { send({ type: "people", people: [], gone: [], full: true }); return { hear() {}, leave() {} }; }
    let id = 1;
    while (this.people.has(id)) id++;
    const own: Someone = { id, at: 0, send, busy, said: new Map(), heard: 0, second: 0 };
    this.people.set(id, own);
    send({ type: "people", you: id, ...this.news(own) });
    return {
      hear: (m) => {
        const now = this.now();
        if (now - own.second >= 1000) { own.second = now; own.heard = 0; }
        if (++own.heard > RATE) return;
        const { type: _, ...rest } = (m ?? {}) as Record<string, unknown>, r = me.safeParse(rest);
        if (r.success) { own.last = { ...r.data, name: clean(r.data.name, NAME)?.trim() || `guest ${id}` }; own.at = now; }
      },
      leave: () => { this.people.delete(id); },
    };
  }

  /** What one doesn't know yet of the others. */
  private news(to: Someone): { people: Person[]; gone: number[] } {
    const people: Person[] = [], gone = [...to.said.keys()].filter((id) => !this.people.get(id)?.last);
    for (const id of gone) to.said.delete(id);
    for (const p of this.people.values()) {
      if (p === to || !p.last) continue;
      const near = p.last.room === (to.last?.room ?? ""), about = near ? p.last : { elsewhere: p.last.room === "bluetooth" ? "bluetooth" as const : p.last.room ? "recording" as const : "live" as const, name: p.last.name }, text = JSON.stringify(about);
      if (to.said.get(p.id) === text) continue;
      to.said.set(p.id, text);
      people.push({ id: p.id, age: Math.max(0, this.now() - p.at), ...about });
    }
    return { people, gone };
  }
  private tick(): void {
    if (this.people.size < 2 && ![...this.people.values()].some((p) => p.said.size)) return;
    for (const p of this.people.values()) {
      if (p.busy()) continue;
      const news = this.news(p);
      if (news.people.length || news.gone.length) p.send({ type: "people", ...news });
    }
  }
}
