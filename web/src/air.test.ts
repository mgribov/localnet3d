import { expect, test } from "vitest";
import type { Near } from "../../engine/src/nearby.ts";
import { USUAL } from "../../engine/src/shapes.ts";
import { airScene, radius } from "./air.ts";

const near = (id: string, rssi: number | undefined, more: Partial<Near> = {}): Near => ({ id, kind: "unknown", changing: false, heard: [{ ear: "a", ...(rssi !== undefined && { rssi }) }], values: [], first: 0, ...more });
const live = (list: Near[], ears = [{ id: "a", title: "hall", stale: false }, { id: "b", title: "office", stale: true }]): any => ({ at: 9, hosts: { h: { label: "tv" } }, tunnels: { x: 1 }, ports: { y: 1 }, places: { h: [0, 0, 0] }, troubles: [{ id: "t" }], layers: [], groups: ["LAN"], shapes: USUAL, ears, nearby: Object.fromEntries(list.map((n) => [n.id, n])) });

test("closer means stronger, at the ear that hears it best, and always in the same place", () => {
  const s = airScene(live([near("1", -40, { kind: "sensor" }), near("2", -80, { kind: "sensor" }), near("3", -50, { heard: [{ ear: "b", rssi: -50 }, { ear: "a", rssi: -90 }] }), near("4", undefined)])), from = (id: string, ear: string) => Math.hypot(s.places[id]![0] - s.places[ear]![0], s.places[id]![2] - s.places[ear]![2]);
  expect(from("1", "a")).toBeCloseTo(radius(-40), 1); expect(from("2", "a")).toBeGreaterThan(from("1", "a") + 15); expect(from("3", "b")).toBeCloseTo(radius(-50), 1); expect(from("4", "a")).toBeCloseTo(28, 1);
  expect(airScene(live([near("1", -40, { kind: "sensor" })])).places["1"]).toEqual(s.places["1"]);
  expect(Object.keys(s.hosts).sort()).toEqual(["1", "2", "3", "4", "a", "b"]); expect([s.tunnels, s.ports, s.groups]).toEqual([{}, {}, ["hall", "office"]]); expect(s.troubles).toHaveLength(1); // problems of the network stay in sight
  expect(s.hosts["3"]!.stale).toBe(true); expect(s.notes.map((n) => n.text)).toEqual(expect.arrayContaining(["strong", "medium", "weak", "Sensors, 2"])); expect(s.notes.map((n) => n.text)).not.toContain("Unknown, 1"); // its own name says it
});
test("names: of the host it is, its own, or what it is", () => {
  const s = airScene(live([near("1", -40, { host: "h", name: "x" }), near("2", -40, { name: "x" }), near("3", -40, { maker: "Apple", kind: "tracker" }), near("4", -40)]));
  expect(["1", "2", "3", "4"].map((i) => s.hosts[i]!.label)).toEqual(["tv", "x", "Apple tracker", "unknown device"]);
});
test("one that no ear hears any more, or hundreds, are no problem", () => {
  expect(airScene(live([near("1", -40, { heard: [] }), near("2", -40, { heard: [{ ear: "gone" }] })])).hosts["1"]).toBeUndefined();
  expect(Object.keys(airScene(live(Array.from({ length: 900 }, (_, i) => near(`n${i}`, -30 - (i % 70))))).hosts)).toHaveLength(902);
});
