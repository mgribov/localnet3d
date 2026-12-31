/**
 * Flows are reported when they end, or once a minute, for all the time before. Shown as they come, a steady stream would be a sawtooth: known until its last
 * report, and nothing after. So everything is held back for as long as the slowest report takes, and then told in even pieces that are complete.
 */
import type { TrafficFact } from "../../engine/src/facts.ts";

const SLOT = 5000, LONGEST = 310_000, REMEMBER = 600_000, MOST = 300_000;
export class Smooth {
  private source: string;
  private slots = new Map<number, Map<string, TrafficFact>>();
  private late: TrafficFact[] = [];
  /** the first piece of time that hasn't been told yet */
  private next: number | undefined;
  /** how late reports were, by half minutes */
  private lateness = new Map<number, number>();
  size = 0;
  dropped = 0;
  constructor(source: string) { this.source = source; }

  add(facts: TrafficFact[], now: number): void {
    const half = Math.floor(now / 30_000);
    for (const f of facts) {
      const from = Math.max(f.from, f.to - LONGEST * 12), first = Math.floor(from / SLOT), last = f.to > from ? Math.floor((f.to - 1e-6) / SLOT) : first;
      this.lateness.set(half, Math.max(this.lateness.get(half) ?? 0, Math.min(LONGEST, now - from)));
      if (this.size > MOST) { this.dropped++; continue; }
      this.next ??= first;
      let behind = 0;
      for (let s = first; s <= last; s++) {
        const share = f.to > from ? (Math.min(f.to, (s + 1) * SLOT) - Math.max(from, s * SLOT)) / (f.to - from) : 1;
        if (s < this.next) { behind += share; continue; }
        let slot = this.slots.get(s);
        if (!slot) this.slots.set(s, (slot = new Map()));
        const x = slot.get(f.id);
        if (x) { x.bytesAB += f.bytesAB * share; x.bytesBA += f.bytesBA * share; }
        else { slot.set(f.id, { ...f, source: this.source, from: s * SLOT, to: (s + 1) * SLOT, bytesAB: f.bytesAB * share, bytesBA: f.bytesBA * share }); this.size++; }
      }
      // What belongs to a time that was told already still counts in the totals.
      if (behind > 0) { const to = Math.min(f.to, this.next * SLOT); this.late.push({ ...f, source: this.source, from: Math.min(from, to), to, bytesAB: f.bytesAB * behind, bytesBA: f.bytesBA * behind }); this.size++; }
    }
  }

  /** What is complete by now. */
  due(now: number): TrafficFact[] {
    for (const h of this.lateness.keys()) if (h * 30_000 < now - REMEMBER) this.lateness.delete(h);
    if (this.next === undefined) return [];
    const wait = Math.max(0, ...this.lateness.values()) + 1000, until = Math.floor((now - wait) / SLOT), out: TrafficFact[] = [];
    if (until <= this.next && !(this.late.length && !this.slots.size)) return [];
    for (const f of this.late) out.push({ ...f, at: now });
    this.late = [];
    for (; this.next < until; this.next++) {
      const slot = this.slots.get(this.next);
      if (!slot) { if (!this.slots.size) { this.next = until; break; } continue; }
      for (const f of slot.values()) out.push({ ...f, at: now });
      this.slots.delete(this.next);
    }
    this.size -= out.length;
    return out;
  }
}
