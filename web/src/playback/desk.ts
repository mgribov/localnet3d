/** What the worker does, apart from being one: reads a file, and answers questions about moments of it. */
import { Capture, MOST_BYTES, MOST_PACKETS, readCapture } from "../../../inputs/capture/index.ts";
import { GATE } from "../../../engine/src/lines.ts";
import type { OnePacket } from "../../../inputs/capture/index.ts";
import type { FromWorker, ListedPacket, ToWorker } from "./messages.ts";
import { Theater } from "./moment.ts";

const SPLIT = "Split it with: editcap -c 1000000 big.pcapng part.pcapng", FLAGS: [number, string][] = [[2, "SYN"], [16, "ACK"], [8, "PSH"], [1, "FIN"], [4, "RST"], [32, "URG"]];
export const flagText = (f: number) => FLAGS.filter(([bit]) => f & bit).map(([, n]) => n).join(" ");

export class Desk {
  private say: (m: FromWorker) => void;
  private capture: Capture | undefined;
  private theater: Theater | undefined;
  private answer: ((o: Record<string, string>) => void) | undefined;
  private mute = false;
  private tell: (done: boolean) => void = () => {};
  constructor(say: (m: FromWorker) => void) { this.say = say; }

  /** Asks the page, which asks the server, who owns the new internet addresses. Without an answer it goes on, and doesn't ask again. */
  private async arrange(th: Theater, patience: number): Promise<void> {
    const strangers = this.mute ? [] : th.strangers();
    if (strangers.length) {
      const found = await new Promise<Record<string, string> | undefined>((done) => { const t = setTimeout(() => done(undefined), patience); this.answer = (o) => { clearTimeout(t); done(o); }; this.say({ type: "owners", addresses: strangers }); });
      this.answer = undefined;
      if (!found) this.mute = true;
      for (const a of strangers) th.owners.set(a, found?.[a] ?? "");
    }
    th.arrange();
  }

  async open({ file, name, profile }: Extract<ToWorker, { type: "open" }>, breathe: () => Promise<void> = () => new Promise((r) => setTimeout(r)), patience = 2000): Promise<void> {
    if (file.size > MOST_BYTES * 1.05) return this.say({ type: "failed", text: `${name} has ${(file.size / 1e9).toFixed(1)} GB, and at most 1 GB can be played. ${SPLIT}` });
    const c = this.capture = new Capture(name);
    let read = 0, note: string | undefined, told = 0, theater: Theater | undefined;
    const tell = this.tell = (done: boolean) => this.say({ type: "progress", read, total: file.size, begin: c.begin, end: c.end, count: c.count, histogram: c.histogram(300), done, ...(done && this.theater && { layout: this.theater.layout }), ...((note || c.note) && { note: [note, c.note].filter(Boolean).join(" ") }) });
    try {
      for await (const list of readCapture(file.stream(), (n) => { note = n; }, (b) => { read += b; }, MOST_BYTES * 1.05)) {
        for (const r of list) c.add(r);
        if (c.count > MOST_PACKETS) { this.capture = this.theater = undefined; return this.say({ type: "failed", text: `${name} has more than 5 million packets. ${SPLIT}` }); }
        if (performance.now() - told > 400 && c.count) {
          c.trim();
          if (!theater) theater = new Theater(c, profile);
          await this.arrange(theater, patience);
          this.theater = theater;
          tell(false);
          told = performance.now();
          await breathe(); // questions about what is read so far get their turn
        }
      }
    } catch (e) { return this.say({ type: "failed", text: `${name}: ${(e as Error).message}` }); }
    if (!c.count) return this.say({ type: "failed", text: `${name} holds no packets.` });
    c.settle();
    if (!theater) theater = new Theater(c, profile);
    await this.arrange(theater, patience);
    this.theater = theater;
    tell(true);
    await breathe(); // it can be played already
    theater.look();
    this.say({ type: "events", events: theater.events });
  }

  ask(m: Exclude<ToWorker, { type: "open" }>): void {
    if (m.type === "owners") return this.answer?.(m.owners);
    const c = this.capture, th = this.theater;
    if (!c || !th) return;
    if (m.type === "profile") {
      const next = new Theater(c, m.profile);
      for (const [a, o] of th.owners) next.owners.set(a, o);
      next.arrange(); next.look();
      this.theater = next;
      this.tell(true);
      return this.say({ type: "events", events: next.events });
    }
    if (m.type === "step") return this.say({ type: "step", t: c.step(m.t, m.by) });
    if (m.type === "packets") {
      const lines: string[] = [], numbers = new Map<string, number>(), number = (line: string) => { let n = numbers.get(line); if (n === undefined) { numbers.set(line, (n = lines.length)); lines.push(line); } return n; }, out = { at: [] as number[], line: [] as number[], far: [] as number[], forward: [] as boolean[], size: [] as number[] };
      for (const p of c.packets(m.from, m.to, 2500)) {
        const { line, turned } = this.lineOf(p);
        if (!line) continue;
        const t = c.talks[p.talk]!, there = th.farLineOf(t.a, t.b);
        out.at.push(p.at); out.line.push(number(line)); out.far.push(there ? number(there) : -1); out.forward.push(p.forward !== turned); out.size.push(p.size);
      }
      return this.say({ type: "packets", n: m.n, from: m.from, to: m.to, lines, ...out });
    }
    const moment = th.at(m.t, m.lines), packets: Record<string, ListedPacket[]> = {};
    for (const line of m.lines) {
      const name = (a: string) => th.idOf(a) ?? a, talks = new Set(c.talks.filter((t) => th.lineOf(t.a, t.b) === line || th.farLineOf(t.a, t.b) === line).map((t) => t.n));
      packets[line] = talks.size ? c.around(talks, m.t).map((p) => {
        const t = c.talks[p.talk]!, { turned } = this.lineOf(p), [portA, portB] = turned ? [t.portB, t.portA] : [t.portA, t.portB];
        return { at: p.at, forward: p.forward !== turned, ...(portA !== undefined && { portA }), ...(portB !== undefined && { portB }), size: p.size, flags: flagText(p.flags), line: th.discreet(p.line), protocol: t.protocol, with: name(line.startsWith(GATE) !== turned ? t.a : t.b), transport: t.transport };
      }) : [];
    }
    this.say({ type: "scene", n: m.n, scene: moment.scene, details: Object.fromEntries(m.lines.map((l) => [l, moment.detail(l)])), packets });
  }
  /** The line of a packet, and whether its conversation is written the other way round. Both halves through the gate start with the host here. */
  private lineOf(p: OnePacket): { line: string | undefined; turned: boolean } {
    const t = this.capture!.talks[p.talk]!, line = this.theater!.lineOf(t.a, t.b);
    return { line, turned: !!line && line.slice(0, line.indexOf("|")) !== this.theater!.idOf(t.a) };
  }
}
