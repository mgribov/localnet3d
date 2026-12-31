/** Nothing here sends a packet without this. It is only made from the yes that setup got, for these ranges and no others. */
import { inRange, isOneHost, isV6, toNumber, toRange } from "../../../engine/src/addresses.ts";
import type { Range } from "../../../engine/src/addresses.ts";

export const MOST_ADDRESSES = 1024, PER_SECOND = 50;

export class Permission {
  readonly ranges: Range[];
  private constructor(ranges: Range[]) { this.ranges = ranges; }
  static given(ranges: string[]): Permission { return new Permission(ranges.map((r) => toRange(r)).filter((r) => r !== undefined).filter((r) => !r.v6)); }

  /** Whether an address may be asked anything. */
  covers(address: string): boolean { return !isV6(address) && isOneHost(address, this.ranges) && this.ranges.some((r) => inRange(address, r)); }
  addresses(): string[] {
    const out: string[] = [];
    for (const r of this.ranges) for (let n = r.first; n <= r.last && out.length < MOST_ADDRESSES; n++) {
      const a = [24n, 16n, 8n, 0n].map((s) => (n >> s) & 255n).join(".");
      if (toNumber(a) !== undefined && this.covers(a)) out.push(a);
    }
    return out;
  }
}

/** Lets things through one by one, at most so many a second. Whoever stops waiting gives the turn back. */
export class Pace {
  private last = -Infinity;
  private gap: number;
  private line: (() => void)[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  constructor(perSecond = PER_SECOND) { this.gap = 1000 / perSecond; }

  turn(stop: AbortSignal): Promise<void> {
    return new Promise((go, fail) => {
      if (stop.aborted) return fail(new Error("stopped"));
      const mine = () => { stop.removeEventListener("abort", leave); go(); };
      const leave = () => { this.line = this.line.filter((x) => x !== mine); fail(new Error("stopped")); };
      stop.addEventListener("abort", leave, { once: true });
      this.line.push(mine);
      this.next();
    });
  }
  private next(): void {
    if (this.timer || !this.line.length) return;
    const wait = this.last + this.gap - performance.now();
    if (wait > 0) { this.timer = setTimeout(() => { this.timer = undefined; this.next(); }, Math.ceil(wait)); return; }
    this.last = performance.now();
    this.line.shift()!();
    this.next();
  }
}
