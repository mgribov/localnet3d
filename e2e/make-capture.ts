/** A capture of two minutes in the demo network: a steady copy, some web, and a device that appears halfway. */
import { hello, over4, pcapng, tcp } from "../inputs/testing/build-captures.ts";
import type { Shot } from "../inputs/testing/build-captures.ts";
import { udp } from "../inputs/testing/build-packets.ts";

export const T = Date.parse("2026-06-01T12:00:00Z"), m = (n: number) => `00:00:5e:00:53:${n.toString(16).padStart(2, "0")}`;
export function capture(busy = false): Uint8Array {
  const shots: Shot[] = [], put = (at: number, bytes: Uint8Array, size: number) => void shots.push({ at: T + at, bytes, size });
  put(0, over4("10.0.0.30", "10.0.0.10", 6, tcp(50_000, 445, 2), m(6)), 74);
  put(10, over4("10.0.0.10", "10.0.0.30", 6, tcp(445, 50_000, 18), m(4)), 74);
  for (let i = 1; i < 4800; i++) put(i * 25, i % 5 ? over4("10.0.0.30", "10.0.0.10", 6, tcp(50_000, 445, 24), m(6)) : over4("10.0.0.10", "10.0.0.30", 6, tcp(445, 50_000, 16), m(4)), i % 5 ? 1514 : 66);
  for (let i = 0; i < 1200; i++) put(i * 100 + 7, i === 0 ? over4("10.0.0.50", "203.0.113.10", 6, tcp(51_000, 443, 24, hello("www.youtube.com")), m(10)) : i % 3 ? over4("203.0.113.10", "10.0.0.50", 6, tcp(443, 51_000, 24), m(1)) : over4("10.0.0.50", "203.0.113.10", 6, tcp(51_000, 443, 16), m(10)), i % 3 ? 1400 : 66);
  // From 80 to 100 seconds the copy runs at 160 Mbit/s, and another one beside it.
  if (busy) for (let i = 0; i < 4000; i++) { put(80_000 + i * 5 + 1, over4("10.0.0.30", "10.0.0.10", 6, tcp(50_000, 445, 24), m(6)), 100_000); put(80_000 + i * 5 + 2, over4("10.0.0.31", "10.0.0.10", 6, tcp(50_001, 445, 24), m(7)), 100_000); }
  for (let i = 0; i < 100; i++) put(60_000 + i * 500, over4("10.0.0.222", "10.0.0.1", 17, udp(40_000, 53, "x"), "02:00:5e:00:53:de"), 80);
  return pcapng(shots.sort((a, b) => a.at - b.at));
}
