/**
 * Whoever looks at the page is on the network, too, and a source on the internet's side of the router reports their traffic with it. So their address
 * would stand on the map for all the others. This remembers, in memory only, whose traffic is left out.
 */
import { inRange, isPrivate, toRange } from "../../engine/src/addresses.ts";
import type { Fact } from "../../engine/src/facts.ts";

/** Sources report late, and connections linger. */
const AFTER = 3_600_000;
const plain = (a: string) => a.replace(/^::ffff:(?=\d+\.)/, "").toLowerCase();
const loopback = (a: string) => a === "::1" || a.startsWith("127.");

/** Where a request really comes from. Only a proxy on this computer may say so for others. */
export function realAddress(socket: string | undefined, header: string | string[] | undefined): string | undefined {
  const own = plain(socket ?? ""), said = typeof header === "string" ? plain(header.trim()) : "";
  return own && loopback(own) && /^[0-9a-f.:]{3,45}$/.test(said) ? said : own || undefined;
}

/**
 * Whether somebody is at home: on this computer or in an own network. A proxy has to say for whom it asks. One that doesn't is noticed, because browsers always
 * tell a live connection which page it belongs to, and then counts as the internet.
 */
export function atHome(socket: string | undefined, real: string | string[] | undefined, origin: string | undefined, local: (a: string) => boolean): boolean {
  const a = realAddress(socket, real);
  return !!a && (loopback(a) ? origin !== undefined : local(a));
}

export class Visitors {
  /** address -> how many pages it has open, and when the last one closed */
  private seen = new Map<string, { open: number; left: number }>();
  readonly local: (a: string) => boolean;
  private port: number;
  constructor(ranges: string[], /** of the page */ port: number) { const own = ranges.flatMap((r) => toRange(r) ?? []); this.local = (a) => isPrivate(a) || own.some((r) => inRange(a, r)); this.port = port; }

  /** Somebody who is logged in opened the page. Gives back what to call when it closes. */
  join(address: string | undefined, now: () => number = Date.now): () => void {
    if (!address || loopback(address)) return () => {};
    for (const [a, v] of this.seen) if (!v.open && now() - v.left > AFTER) this.seen.delete(a);
    const v = this.seen.get(address) ?? this.seen.set(address, { open: 0, left: 0 }).get(address)!;
    v.open++;
    return () => { v.open--; v.left = now(); };
  }
  /** Somebody from the internet, of whom nothing is to be seen. */
  hides(address: string | undefined, now = Date.now()): boolean { const v = address === undefined ? undefined : this.seen.get(address); return !!v && (v.open > 0 || now - v.left < AFTER) && !this.local(address!); }

  /** What may be known. Of somebody in an own network, only what they have to do with the page is left out: the device itself is part of the network. */
  allows(f: Fact, now = Date.now()): boolean {
    if (!this.seen.size) return true;
    if (f.fact === "host" || f.fact === "link") return !this.hides(f.address, now);
    if (f.fact !== "traffic") return true;
    if (this.hides(f.a.address, now) || this.hides(f.b.address, now)) return false;
    return !((this.seen.has(f.a.address) && f.b.port === this.port) || (this.seen.has(f.b.address) && f.a.port === this.port));
  }
}
