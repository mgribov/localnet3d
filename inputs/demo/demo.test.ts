import { expect, test } from "vitest";
import { Engine } from "../../engine/src/engine.ts";
import { testContract } from "../testing/contract.ts";
import demo from "./index.ts";
import { DemoNetwork, GROUPS } from "./network.ts";

const T = 1_800_000_000_000;
testContract(demo, () => ({ good: { seed: "x", part: "all" as const, trouble: [] }, bad: [{ settings: { trouble: ["fire"] }, field: "trouble" }, { settings: { seed: "" }, field: "seed" }], broken: { refuses: { seed: "x", part: "all" as const, trouble: [], fail: "made to fail" } } }));

test("the same seed and time give the same facts", () => {
  const [a, b, c] = ["one", "one", "two"].map((s) => new DemoNetwork(s));
  expect(a!.traffic("d", T)).toEqual(b!.traffic("d", T));
  expect(a!.traffic("d", T)).not.toEqual(c!.traffic("d", T));
});

const picture = (trouble: string[]) => {
  const net = new DemoNetwork("demo"), totals = new Map(), e = new Engine({ inputs: [{ id: "d", title: "Demo", staleAfter: 1e6 }], groups: GROUPS, hosts: [] });
  for (let i = 0; i < 6; i++) {
    const at = T + i * 5000;
    if (i === 3) for (const t of trouble) net.trouble.add(t);
    e.apply([...net.hosts("d", at), ...net.traffic("d", at), ...net.health("d", at, T), ...net.ports("d", at, totals)], at);
    e.tick(at);
  }
  return e.picture();
};

test("40 hosts and no trouble", () => {
  const p = picture([]);
  expect(Object.values(p.hosts).filter((h) => h.group !== "Internet")).toHaveLength(40);
  expect(p.troubles).toEqual([]);
  expect(new Set(Object.values(p.hosts).map((h) => h.group))).toEqual(new Set(["Home", "Servers", "Gadgets", "Internet"]));
});

test.each([["check-critical", "critical", "atlas, disk"], ["check-warning", "warning", "app, updates"], ["host-down", "critical", "queue is down"], ["slow-link", "link", "orion runs at 100 Mbit/s"]])("%s", (trouble, type, text) => {
  expect(picture([trouble]).troubles).toEqual([expect.objectContaining({ type, text: expect.stringContaining(text) })]);
});

test("a spike and a new device", () => {
  const quiet = Object.values(picture([]).tunnels), p = picture(["spike", "new-device"]), busiest = (l: typeof quiet) => Math.max(...l.map((t) => t.rateAB + t.rateBA));
  expect(busiest(Object.values(p.tunnels))).toBeGreaterThan(20 * busiest(quiet));
  expect(Object.values(p.hosts).some((h) => h.addresses.includes("10.0.0.199"))).toBe(true);
});
