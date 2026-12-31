/**
 * How many hosts a source may bring in. Senders on a network are easily made up, by thousands a second, and each one would be drawn, kept and saved.
 * Whoever is known always counts.
 */
import { isPrivate } from "../../engine/src/addresses.ts";

const HERE = 4096, THERE = 6000, BURST = 2000, PER_MINUTE = 600, FORGET = 900_000;
export class Guests {
  private here = new Map<string, number>();
  private there = new Map<string, number>();
  private tokens = BURST;
  private at: number | undefined;
  private swept = 0;
  /** how many times somebody was turned away */
  refused = 0;

  allow(address: string, now: number): boolean {
    const own = isPrivate(address), list = own ? this.here : this.there;
    if (list.has(address)) { list.set(address, now); return true; }
    this.tokens = Math.min(BURST, this.tokens + (Math.max(0, now - (this.at ?? now)) / 60_000) * PER_MINUTE);
    this.at = now;
    if (list.size >= (own ? HERE : THERE) && Math.abs(now - this.swept) > 10_000 && (this.swept = now)) for (const [a, t] of list) if (now - t > (own ? 96 : 1) * FORGET) list.delete(a);
    if (this.tokens < 1 || list.size >= (own ? HERE : THERE)) { this.refused++; return false; }
    this.tokens--;
    list.set(address, now);
    return true;
  }
}
