import { describe, expect, test } from "vitest";
import { CLUSTER, GAP, MOVED, bounded, discsOf, inside, place } from "./layout.ts";
import type { Placeable, Places } from "./layout.ts";

const groups = ["LAN", "DMZ", "Guests", "Lab", "Far", "More"];
const many = (n: number, group = "LAN"): Placeable[] => Array.from({ length: n }, (_, i) => ({ id: `${group}-${i}`, group, kind: "computer" }));
const router = { id: "r", group: "LAN", kind: "router" };
const closest = (p: Places) => { const l = Object.entries(p).filter(([id]) => !id.startsWith("@")).map(([, at]) => at); let d = Infinity; for (let i = 0; i < l.length; i++) for (let j = 0; j < i; j++) d = Math.min(d, Math.hypot(...l[i]!.map((v, k) => v - l[j]![k]!))); return d; };

test("the router is at the center, and 300 hosts keep their distance", () => {
  const p = place([router, ...many(150), ...many(40, "DMZ"), ...many(30, "Guests"), ...many(20, "Lab"), ...many(20, "Far"), ...many(10, "More"), ...many(30, "Internet")], {}, groups);
  expect(p.r).toEqual([0, 0, 0]);
  expect(Object.keys(p).filter((id) => !id.startsWith("@"))).toHaveLength(301);
  expect(closest(Object.fromEntries(Object.entries(p).filter(([, at]) => at[2] < 80)))).toBeGreaterThanOrEqual(GAP * 0.75);
});

test("nobody moves when others come and go", () => {
  const before = place([router, ...many(30), ...many(5, "DMZ")], {}, groups);
  const after = place([router, ...many(60).slice(10), ...many(9, "DMZ")], before, groups);
  for (const id of Object.keys(after)) if (before[id]) expect(after[id]).toEqual(before[id]);
  expect(closest(after)).toBeGreaterThanOrEqual(GAP * 0.75);
});

test("the order of the hosts doesn't matter, and an unknown group has a place too", () => {
  const l = [router, ...many(20), ...many(4, "Unheard of")];
  expect(place([...l].reverse(), {}, groups)).toEqual(place(l, {}, groups));
});

test("a small network is compact", () => {
  const p = place([router, ...many(12)], {}, groups);
  expect(Math.max(...Object.values(p).map((x) => Math.hypot(x[0], x[2])))).toBeLessThan(50);
});

describe("the internet, behind the gate", () => {
  const net = (id: string, owner?: string, watched = false) => ({ id, group: "Internet", kind: "internet", ...(owner && { owner }), ...(watched && { watched }) }), many = (owner: string, n: number) => Array.from({ length: n }, (_, i) => net(`${owner}${i}`, owner));
  const near = (p: Places, id: string, owner: string) => Math.hypot(p[id]![0] - p[`@owner ${owner}`]![0], p[id]![2] - p[`@owner ${owner}`]![2]) < CLUSTER / 2;
  test("clusters by owner, the largest nearest, small ones together, watched ones first", () => {
    const hosts = [...many("Small", 2), ...many("Mid", 5), ...many("Big", 40), net("alone"), net("mine", "Mid", true)], p = place(hosts, {}, ["A"]);
    for (const h of hosts) { expect(p[h.id]![2]).toBeGreaterThan(80); expect(near(p, h.id, h.watched ? "Watched" : h.owner === "Big" || h.owner === "Mid" ? h.owner : "Others")).toBe(true); }
    const far = (o: string) => Math.hypot(p[`@owner ${o}`]![0], p[`@owner ${o}`]![2]);
    expect(far("Watched")).toBeLessThan(far("Big"));
    expect(far("Big")).toBeLessThanOrEqual(far("Mid"));
    const spots = hosts.map((h) => p[h.id]!);
    spots.forEach((a, i) => spots.forEach((b, k) => { if (i < k) expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeGreaterThan(4); }));
  });
  test("nobody moves when others come and go", () => {
    const first = place([...many("Big", 10), ...many("Mid", 2)], {}, []), second = place([...many("Big", 30), ...many("Mid", 6), ...many("New", 50)], first, []);
    for (const h of [...many("Big", 10), ...many("Mid", 2)]) expect(second[h.id]).toEqual(first[h.id]);
    expect(near(second, "Mid0", "Others")).toBe(true);
    expect(near(second, "Mid5", "Mid")).toBe(true); // big enough by now
    const third = place(many("Mid", 6), second, []);
    expect([third["Big3"], third["@owner Mid"]]).toEqual([undefined, second["@owner Mid"]]);
  });
  test("those from the local view move once, and so does one that turns out to be watched", () => {
    const p = place([net("a", "X"), net("b", "X")], { a: [0, 1, 20], b: [0, 1, 110] }, []);
    expect(p.a![2]).toBeGreaterThan(80);
    expect(p.b).toEqual([0, 1, 110]);
    const w = place([net("b", "X", true)], p, []);
    expect(near(w, "b", "Watched")).toBe(true);
    expect(place([net("b", "X")], w, []).b).toEqual(w.b); // Nagios is down for a moment
  });
  test("room for thousands, quickly", () => {
    const start = performance.now(), hosts = Array.from({ length: 6000 }, (_, i) => net(`h${i}`, `O${i % 90}`)), p = place(hosts, {}, []);
    expect(performance.now() - start).toBeLessThan(1000);
    expect(new Set(hosts.map((h) => p[h.id]!.join())).size).toBe(6000);
  });
});

describe("the two sides stay apart", () => {
  test("local hosts never stand behind the gate, however many there are", () => {
    const hosts = [router, ...many(200), ...groups.slice(1).flatMap((g) => many(60, g)), ...many(60, "Elsewhere")], p = place(hosts, {}, groups);
    for (const h of hosts) expect(p[h.id]![2]).toBeLessThan(44);
    expect(closest(p)).toBeGreaterThanOrEqual(GAP * 0.75);
    const more = place([...hosts, ...many(80, "Lab")], p, groups);
    expect(closest(more)).toBeGreaterThanOrEqual(GAP * 0.75);
    for (const h of hosts) expect(more[h.id]).toEqual(p[h.id]);
  });
  test("a host that turns out to be local comes home", () => {
    const out = place([{ id: "pc", group: "Internet", kind: "internet" }], {}, groups);
    expect(out.pc![2]).toBeGreaterThan(80);
    const home = place([{ id: "pc", group: "LAN", kind: "computer" }], out, groups);
    expect(home.pc![2]).toBeLessThan(44);
    expect(place([{ id: "pc", group: "LAN", kind: "computer" }], home, groups).pc).toEqual(home.pc);
  });
});

describe("those that look the same stand together", () => {
  const of = (shape: string, n: number, group = "LAN"): Placeable[] => Array.from({ length: n }, (_, i) => ({ id: `${group} ${shape} ${i}`, group, kind: shape, shape }));
  const home = [router, ...of("dome", 2), ...of("tower", 4), ...of("cylinder", 9), ...of("pyramid", 11), ...of("dome", 3, "DMZ")];
  /** Everybody's disc is the one of their shape and group, and discs don't overlap. */
  const sorted = (hosts: Placeable[], p: Places) => {
    for (const h of hosts) if (h.kind !== "router") { const all = discsOf(p).filter((d) => inside(p[h.id]!, d)); expect(all.map((d) => [d.shape, d.group])).toEqual([[h.shape, h.group]]); }
  };
  test("in a disc for each shape and group, close to the router", () => {
    for (const g of [["LAN"], ["LAN", "DMZ"]]) {
      const p = place(home, {}, g);
      sorted(home, p);
      expect(p.r).toEqual([0, 0, 0]);
      expect(closest(p)).toBeGreaterThanOrEqual(GAP * 0.75);
      expect(Math.max(...home.map((h) => Math.hypot(p[h.id]![0], p[h.id]![2])))).toBeLessThan(85);
    }
  });
  test("one that turns out to be something else goes to its like, and nobody else moves", () => {
    const p = place(home, {}, groups), after = home.map((h) => (h.id === "LAN pyramid 3" ? { ...h, kind: "tower", shape: "tower" } : h)), q = place(after, p, groups);
    sorted(after, q);
    for (const h of after) if (h.id !== "LAN pyramid 3") expect(q[h.id]).toEqual(p[h.id]);
  });
  test("a shape can grow a lot without moving anybody", () => {
    let p = place(home, {}, groups);
    for (const n of [3, 5, 12, 60]) { const more = [...home, ...of("dome", n)], q = place(more, p, groups); for (const h of home) expect(q[h.id]).toEqual(p[h.id]); sorted(more, q); expect(closest(q)).toBeGreaterThanOrEqual(GAP * 0.75); p = q; }
  });
  test("places from before there were discs are given anew, once", () => {
    const p = place(home, { "LAN dome 0": [30, 0, -30], r: [0, 0, 0], gone: [0, 0, -15] }, groups);
    expect(p).toEqual(place(home, {}, groups));
    expect(place(home, p, groups)).toEqual(p);
  });
  test("one moved by hand stays there, whatever becomes of it, and nobody is put on top of it", () => {
    const by: Places = { [`${MOVED}LAN dome 1`]: [70, 5, -70], [`${MOVED}away`]: [1, 2, 3] }, p = place(home, { ...place(home, {}, groups), ...by }, groups);
    expect(p["LAN dome 1"]).toEqual([70, 5, -70]);
    expect(p).toMatchObject(by); // also of one that isn't here now
    const other = home.map((h) => (h.id === "LAN dome 1" ? { ...h, shape: "cube" } : h)), q = place([...other, ...of("tower", 40)], p, groups);
    expect(q["LAN dome 1"]).toEqual([70, 5, -70]);
    expect(closest(q)).toBeGreaterThanOrEqual(GAP * 0.75);
  });
  test("one moved by hand on the other side of the gate too, until it changes sides", () => {
    const net = [{ id: "n", group: "Internet", kind: "internet", owner: "X" }], by: Places = { [`${MOVED}n`]: [50, 3, 200] };
    expect(place(net, by, groups).n).toEqual([50, 3, 200]);
    const back = place([{ id: "n", group: "LAN", kind: "computer" }], by, groups);
    expect(back.n![2]).toBeLessThan(44);
    expect(back[`${MOVED}n`]).toBeUndefined();
  });
  test("by hand, a host stays on its side and in sight", () => {
    expect(bounded([1e9, -50, 500], false)).toEqual([300, -7, 40]);
    expect(bounded([0, 0, 0], true)[2]).toBeGreaterThan(80);
  });
  test("thousands, quickly, also on a slice that ends at the gate", () => {
    const start = performance.now(), hosts = Array.from({ length: 4096 }, (_, i) => ({ id: `h${i}`, group: groups[i % 6]!, kind: "x", shape: ["cube", "pyramid", "tile"][i % 3]! })), p = place(hosts, {}, groups);
    expect(performance.now() - start).toBeLessThan(1000);
    expect(closest(p)).toBeGreaterThanOrEqual(GAP * 0.75);
    for (const h of hosts) expect(p[h.id]![2]).toBeLessThan(44);
  });
});
