import { describe, expect, test } from "vitest";
import type { Host, Trouble } from "../../engine/src/picture.ts";
import type { Place } from "../../engine/src/layout.ts";
import { place } from "../../engine/src/layout.ts";
import { CLEAR, aim, approach, fly, forward, look, overview, project, rayThrough, turn } from "./flight.ts";
import { find } from "./find.ts";
import { Mover } from "./move.ts";
import { Link } from "./link.ts";
import type { Socket } from "./link.ts";
import { SHAPE_NAMES } from "../../engine/src/shapes.ts";
import { SHAPES } from "./space/shapes.ts";
import { ago, countTroubles, quiet } from "./words.ts";

const distance = (a: Place, b: Place) => Math.hypot(...a.map((v, i) => v - b[i]!));
const towards = (p: { at: Place; yaw: number; pitch: number }, target: Place) => { const f = forward(p), d = target.map((v, i) => v - p.at[i]!), l = Math.hypot(...d); return f.reduce((n, v, i) => n + (v * d[i]!) / l, 0); };
const crowd = Object.values(place([{ id: "r", group: "A", kind: "router" }, ...Array.from({ length: 120 }, (_, i) => ({ id: `h${i}`, group: i % 3 ? "A" : "B", kind: "x" }))], {}, ["A", "B"]));

describe("flying", () => {
  test("never through a host, and it ends facing the target", () => {
    for (let i = 0; i < 40; i++) {
      const from = approach([5, 3, -40], crowd[i]!, crowd), target = crowd[crowd.length - 1 - i]!, to = approach(from.at, target, crowd), f = fly(from, to, crowd);
      for (const h of crowd) expect(distance(to.at, h)).toBeGreaterThan(CLEAR);
      expect(f.seconds).toBeGreaterThanOrEqual(0.6);
      expect(f.seconds).toBeLessThanOrEqual(1.5);
      expect(f.pose(0)).toEqual(from);
      expect(f.pose(1)).toEqual(to);
      expect(towards(f.pose(1), target)).toBeGreaterThan(0.999);
      const others = crowd.filter((h) => distance(h, from.at) > CLEAR && distance(h, to.at) > CLEAR);
      for (let t = 0; t <= 1; t += 0.01) for (const h of others) expect(distance(f.pose(t).at, h)).toBeGreaterThan(CLEAR * 0.8);
    }
  });
  test("to the other side it leads through the ring", () => {
    const m = new Mover(look([0, 20, -60], [0, 0, 0])), ring: Place = [0, 19, 46], to = look([10, 60, 60], [0, 0, 200]);
    let nearest = Infinity;
    m.flyTo(to, crowd, { via: ring, far: true });
    for (let i = 0; i < 300 && m.flying; i++) { m.frame(0.016); nearest = Math.min(nearest, distance(m.pose.at, ring)); }
    expect(nearest).toBeLessThan(2);
    expect(m.pose).toEqual(to);
    expect(m.far).toBe(true);
    m.back(crowd, ring);
    expect(m.far).toBe(false); // the side goes with the view
    for (let i = 0; i < 300 && m.flying; i++) m.frame(0.016);
    expect(m.pose.at).toEqual([0, 20, -60]);
  });
  test("turns the short way", () => {
    expect(turn(3, -3)).toBeCloseTo(2 * Math.PI - 6);
    expect(turn(-3, 3)).toBeCloseTo(6 - 2 * Math.PI);
  });
  test("the overview shows everything", () => {
    for (const aspect of [16 / 9, 0.6]) {
      const fov = 0.9, p = overview(crowd, fov, aspect), f = forward(p), right: Place = [Math.cos(p.yaw), 0, -Math.sin(p.yaw)];
      const up: Place = [f[1] * right[2] - f[2] * right[1], f[2] * right[0] - f[0] * right[2], f[0] * right[1] - f[1] * right[0]];
      const dot = (a: Place, b: Place) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      for (const h of crowd) {
        const d = h.map((v, i) => v - p.at[i]!) as Place, z = dot(d, f);
        expect(z).toBeGreaterThan(0);
        expect(Math.abs(dot(d, right) / z)).toBeLessThan(Math.tan(fov / 2) * aspect);
        expect(Math.abs(dot(d, up) / z)).toBeLessThan(Math.tan(fov / 2));
      }
    }
  });
  test("and leaves room for what lies on the left and at the bottom", () => {
    const p = overview(crowd, 0.9, 16 / 9, 0.18, 0.13), view = { pose: p, fov: 0.9, width: 1600, height: 900 };
    for (const h of crowd) { const s = project(view, h); expect(s.x).toBeGreaterThan(1600 * 0.18); expect(s.y).toBeLessThan(900 * 0.87); expect(s.y).toBeGreaterThan(60); }
  });
  test("a ray through a point on the screen leads back to that point", () => {
    const view = { pose: look([5, 20, -60], [0, 0, 0]), fov: 0.9, width: 1600, height: 900 };
    expect(project(view, [0, 0, 0])).toMatchObject({ front: true, x: expect.closeTo(800), y: expect.closeTo(450) });
    expect(project(view, [12, 0, 0])!.x).toBeGreaterThan(800);
    expect(project(view, [0, 9, 0])!.y).toBeLessThan(450);
    expect(project(view, [0, 0, -200]).front).toBe(false);
    for (const [x, y] of [[800, 450], [100, 80], [1500, 850]] as const) {
      const d = rayThrough(view, x, y), p = project(view, view.pose.at.map((v, i) => v + d[i]! * 37) as Place);
      expect([p.x, p.y]).toEqual([expect.closeTo(x), expect.closeTo(y)]);
    }
  });
  test("aiming hits what is in front, and helps with small distant things", () => {
    const things = [{ id: "near", place: [0, 0, 10] as Place, size: 1 }, { id: "far", place: [0, 0, 50] as Place, size: 1 }, { id: "tiny", place: [40, 0, 200] as Place, size: 0.5 }, { id: "back", place: [0, 0, -10] as Place, size: 1 }];
    expect(aim([0, 0, 0], [0, 0, 1], things)!.id).toBe("near");
    const almost = forward(look([0, 0, 0], [42, 1, 200]));
    expect(aim([0, 0, 0], almost, things)!.id).toBe("tiny");
    expect(aim([0, 0, 0], [0, 1, 0], things)).toBeUndefined();
  });
});

const host = (h: Partial<Host>): Host => ({ id: h.label ?? "x", label: "x", names: [], addresses: [], macs: [], group: "LAN", state: "ok", private: false, ...h }) as Host;
test("search finds names and addresses, but private hosts only by label", () => {
  const hosts = [host({ label: "atlas", addresses: ["10.0.0.10"] }), host({ label: "my-atlas" }), host({ label: "phone 1", names: ["anna-atlas"], private: true, addresses: ["10.0.0.50"] }), host({ label: "xatlas" })];
  expect(find(hosts, "Atlas").map((h) => h.label)).toEqual(["atlas", "my-atlas", "xatlas"]);
  expect(find(hosts, "10.0.0").map((h) => h.label)).toEqual(["atlas"]);
  expect(find(hosts, "phone").map((h) => h.label)).toEqual(["phone 1"]);
  expect(find(hosts, " ")).toEqual([]);
});
test("the strip only says all quiet when it knows", () => {
  const s = (layers: object[], hosts: object[] = []) => quiet({ layers, hosts: Object.fromEntries(hosts.map((h, i) => [i, h])) } as any).text;
  const live = { title: "Flows", state: "live" };
  expect(s([])).toMatch(/no sources yet/i);
  expect(s([live, { title: "Nagios", state: "waiting" }])).toBe("waiting for Nagios");
  expect(s([live], [host({ state: "unwatched" })])).toMatch(/no host is monitored/);
  expect(s([live], [host({ state: "ok" })])).toBe("all quiet");
});
test("words", () => {
  expect([500, 1000, 100_000, 7_200_000, 3 * 86_400_000].map(ago)).toEqual(["1 second", "1 second", "2 minutes", "2 hours", "3 days"]);
  const t = (type: Trouble["type"]) => ({ type }) as Trouble;
  expect(countTroubles([t("critical"), t("warning"), t("warning")]).map((x) => x.text)).toEqual(["1 critical", "2 warnings"]);
});

describe("the connection", () => {
  const start = () => {
    const sockets: (Socket & { sent: string[] })[] = [], waits: number[] = [], clock = { now: 1000 }, seen: number[] = [], states: boolean[] = [];
    let again = () => {};
    const link = new Link(() => { const s = { sent: [] as string[], send: (t: string) => void s.sent.push(t), close() {}, onopen: null, onclose: null, onmessage: null } as any; sockets.push(s); return s; }, () => clock.now, (f, ms) => { waits.push(ms); again = f; });
    link.onScene = (s) => seen.push(s.at);
    link.onState = (s) => states.push(s);
    const say = (m: object) => sockets.at(-1)!.onmessage!({ data: JSON.stringify(m) });
    return { link, sockets, waits, clock, seen, states, say, again: () => again() };
  };
  const scene = (at: number) => ({ type: "scene", scene: { at, hosts: {}, tunnels: {}, ports: {}, places: {}, troubles: [], layers: [], groups: [] } });
  const change = (at: number) => ({ type: "change", at, set: {}, remove: {}, whole: {} });

  test("after an hour of sleep it shows the present, not what was missed", () => {
    const s = start();
    s.sockets[0]!.onopen!();
    s.say(scene(1)); s.say(change(2));
    s.clock.now += 3_600_000;
    s.say(change(3)); s.say(change(4));
    expect(s.sockets[0]!.sent).toEqual(['{"type":"again"}']);
    s.say(scene(5)); s.say(change(6));
    expect(s.seen).toEqual([1, 2, 5, 6]);
  });
  test("silence is a lost connection, even if the browser hasn't noticed", () => {
    const s = start();
    let closed = 0;
    s.sockets[0]!.close = () => { closed++; };
    s.sockets[0]!.onopen!();
    s.say(scene(1));
    s.clock.now += 9000; s.link.check();
    expect(s.states).toEqual([true]);
    s.clock.now += 3000; s.link.check(); s.link.check();
    expect([s.states, closed, s.waits.length]).toEqual([[true, false], 1, 1]);
    s.again();
    expect(s.sockets).toHaveLength(2);
    s.sockets[0]!.onclose?.(); s.sockets[0]!.onmessage?.({ data: JSON.stringify(scene(2)) });
    expect([s.waits.length, s.seen]).toEqual([1, [1]]);
  });
  test("reconnects with growing pauses", () => {
    const s = start();
    for (let i = 0; i < 6; i++) { s.sockets.at(-1)!.onclose!(); s.again(); }
    expect(s.waits).toEqual([500, 1000, 2000, 4000, 8000, 10_000]);
    s.sockets.at(-1)!.onopen!(); s.sockets.at(-1)!.onclose!();
    expect(s.waits.at(-1)).toBe(500);
    expect(s.states.slice(-2)).toEqual([true, false]);
  });
});

test("every shape is closed, of a sensible size, and different from the others", () => {
  const looks = new Set<string>();
  for (const n of SHAPE_NAMES) {
    const s = SHAPES[n], edges = new Map<string, number>();
    expect(s.size).toBeGreaterThan(0.8);
    expect(s.size).toBeLessThan(4);
    for (const f of s.faces) f.forEach((a, i) => { const b = f[(i + 1) % f.length]!, k = a < b ? `${a} ${b}` : `${b} ${a}`; edges.set(k, (edges.get(k) ?? 0) + 1); expect(s.points[a]).toBeDefined(); });
    expect([...new Set(edges.values())]).toEqual([2]); // each edge belongs to two faces
    looks.add(`${s.points.length} ${s.faces.length} ${s.size.toFixed(2)}`);
  }
  expect(looks.size).toBe(SHAPE_NAMES.length);
});
