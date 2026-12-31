import { expect, test } from "vitest";
import { Capture } from "../../../inputs/capture/index.ts";
import { over4, tcp } from "../../../inputs/testing/build-captures.ts";
import { USUAL } from "../../../engine/src/shapes.ts";
import { Theater } from "./moment.ts";
import type { Profile } from "./moment.ts";

const T = 1_700_000_000_000, mac = (n: number) => `00:00:5e:00:53:0${n}`, S = 1000;
const base: Profile = { inputs: [], groups: [{ name: "LAN", ranges: ["10.0.0.0/24"], direct: true }], hosts: [], shapes: USUAL, known: [], places: {}, macs: [mac(5), mac(6)], learning: false, usual: {} };
/** 5 to 6 with 2 Mbit/s for 20 minutes, and 80 Mbit/s in minutes 5 to 7. Device 7 appears after 10 minutes. */
function recording(): Capture {
  const c = new Capture("x"), put = (at: number, from: number, to: number, size: number) => c.add({ at: T + at, link: 1, size, bytes: over4(`10.0.0.${from}`, `10.0.0.${to}`, 6, tcp(4000, 445, 24), mac(from)) });
  for (let t = 0; t < 1200 * S; t += 100) { put(t, 5, 6, 25_000); if (t >= 300 * S && t < 420 * S) put(t + 1, 5, 6, 1_000_000); }
  for (let t = 600 * S; t < 1200 * S; t += 10 * S) put(t + 2, 7, 6, 100);
  put(1199 * S, 6, 5, 60);
  c.settle();
  return c;
}
const theater = (p: Partial<Profile> = {}) => { const t = new Theater(recording(), { ...base, ...p }); t.arrange(); t.look(); return t; };
const short = (t: Theater) => t.events.map((e) => [Math.round((e.at - T) / S), e.type, !!e.over]);

test("spikes and new devices of a recording, by the rules of the live side", () => {
  const t = theater(), spikes = short(t).filter((e) => e[1] === "spike");
  expect(spikes).toHaveLength(2);
  expect(spikes[0]![0]).toBeGreaterThan(330); // when the average of a minute passes 50 Mbit/s
  expect(spikes[0]![0]).toBeLessThan(350);
  expect(spikes[1]![0]).toBeGreaterThan(700);
  expect(short(t).filter((e) => e[1] === "new")).toEqual([[600, "new", false]]);
  expect(t.events.find((e) => e.type === "new")!.text).toBe("10.0.0.7 is new here");
});
test("with what is usual for the line, and who is known", () => {
  expect(short(theater({ usual: { [`${mac(5)}|${mac(6)}`]: 40e6 }, macs: [5, 6, 7].map(mac) }))).toEqual([]);
  expect(short(theater({ learning: true })).filter((e) => e[1] === "new")).toEqual([]);
  expect(short(theater({ limits: { spike: 10, unknown: 500, times: 5, learn: 24 } })).filter((e) => e[1] === "spike")).toEqual([]);
});
test("a moment shows what went on then", () => {
  const t = theater(), at = (s: number) => t.at(T + s * S).scene.troubles.map((x) => x.type);
  expect([at(100), at(400), at(599), at(605), at(1100)]).toEqual([[], ["spike"], ["spike"], ["spike", "new"], ["new"]]);
});
test("a week with little in it is looked at quickly", () => {
  const c = new Capture("x");
  for (let i = 0; i < 40_000; i++) c.add({ at: T + i * 15_000, link: 1, size: 200, bytes: over4(`10.0.0.${1 + (i % 40)}`, "10.0.0.50", 6, tcp(4000, 445, 24), `00:00:5e:00:54:${(i % 40).toString(16).padStart(2, "0")}`) });
  c.settle();
  const t = new Theater(c, base), start = performance.now();
  t.arrange(); t.look();
  expect(performance.now() - start).toBeLessThan(1500);
  expect(t.events.filter((e) => e.type === "new")).toHaveLength(40);
});

test("a day with thousands of hosts is looked at quickly, too", () => {
  const c = new Capture("x");
  for (let i = 0; i < 60_000; i++) c.add({ at: T + i * 1440, link: 1, size: 200, bytes: over4(i % 2 ? "10.0.0.5" : "10.0.0.6", `203.${i % 250}.${(i >> 3) % 80}.9`, 6, tcp(4000, 443, 24), mac(i % 2 ? 5 : 6)) });
  for (let m = 0; m < 144; m++) for (let i = 0; i < 40; i++) c.add({ at: T + m * 600_000 + i * 500, link: 1, size: 12_000_000, bytes: over4("10.0.0.5", "10.0.0.6", 6, tcp(4000, 445, 24), mac(5)) });
  c.settle();
  const t = new Theater(c, base), start = performance.now();
  t.arrange();
  const mid = performance.now();
  t.look();
  expect([mid - start < 4000, performance.now() - mid]).toEqual([true, expect.any(Number)]);
  expect(performance.now() - mid).toBeLessThan(1000);
  expect(t.events.length).toBeGreaterThan(100);
}, 15_000);
