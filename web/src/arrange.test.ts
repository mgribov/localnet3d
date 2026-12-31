import { describe, expect, test } from "vitest";
import type { Place } from "../../engine/src/layout.ts";
import { Arrangement } from "./arrange.ts";
import { carry, look, project } from "./flight.ts";
import { crowdText } from "./words.ts";

describe("where hosts are drawn", () => {
  test("they start in their places, and glide when those change", () => {
    const a = new Arrangement();
    expect(a.take({ x: [0, 0, 0], "@type dome 2 1 A": [1, 1, 1] }, 0).x).toEqual([0, 0, 0]);
    expect(a.moving).toBe(false);
    expect(a.take({ x: [10, 0, 0], new: [5, 5, 5] }, 1)).toEqual({ x: [0, 0, 0], new: [5, 5, 5] });
    const half = a.frame(1.55).x![0];
    expect(half).toBeGreaterThan(3); expect(half).toBeLessThan(7);
    expect(a.take({ x: [10, 0, 0] }, 1.6).x![0]).toBeGreaterThan(half); // the same news again doesn't start anew
    expect(a.take({ x: [0, 0, 0] }, 1.6).x![0]).toBeGreaterThan(half); // turning back starts from where it is
    expect(a.frame(9).x).toEqual([0, 0, 0]);
    expect(a.moving).toBe(false);
  });
  test("one in a hand stays there until the server says so too, or never does", () => {
    const a = new Arrangement();
    a.take({ x: [0, 0, 0], y: [0, 0, 0] }, 0);
    a.hold("x", [7, 0, 0]); a.hold("y", [8, 0, 0]);
    expect(a.moving).toBe(true);
    expect(a.take({ x: [0, 0, 0], y: [0, 0, 0] }, 1)).toEqual({ x: [7, 0, 0], y: [8, 0, 0] });
    a.release("x", 5); a.release("y", 5);
    expect(a.take({ x: [7, 0, 0], y: [0, 0, 0] }, 2)).toEqual({ x: [7, 0, 0], y: [8, 0, 0] });
    a.take({ x: [7, 0, 0], y: [0, 0, 0] }, 6); // it was refused, and goes back
    expect(a.frame(8)).toEqual({ x: [7, 0, 0], y: [0, 0, 0] });
  });
  test("in a recording it stays for good, until everybody goes back", () => {
    const a = new Arrangement();
    a.take({ x: [0, 0, 0] }, 0);
    a.hold("x", [7, 0, 0]); a.release("x");
    expect(a.take({ x: [0, 0, 0] }, 1e9).x).toEqual([7, 0, 0]);
    a.reset(1e9);
    expect(a.frame(1e9 + 5).x).toEqual([0, 0, 0]);
  });
  test("one that leaves while it is held is forgotten", () => {
    const a = new Arrangement();
    a.take({ x: [0, 0, 0] }, 0); a.hold("x", [1, 0, 0]);
    expect(a.take({}, 1)).toEqual({});
    expect(a.take({ x: [3, 0, 0] }, 2).x).toEqual([3, 0, 0]);
  });
});

describe("dragging", () => {
  const view = (at: Place, to: Place) => ({ pose: look(at, to), fov: 0.9, width: 1200, height: 700 });
  test("it stays under the pointer, on its level when seen from above", () => {
    for (const v of [view([0, 45, -90], [0, 0, 0]), view([0, 3, -60], [0, 0, 0]), view([20, -8, -40], [0, 5, 0])]) {
      const at: Place = [4, 2, -10], p = project(v, at), to = { x: p.x + 90, y: p.y + 40 }, moved = carry(v, at, p, to), q = project(v, moved);
      expect(Math.hypot(q.x - to.x, q.y - to.y)).toBeLessThan(0.01);
      if (v.pose.at[1] === 45) expect(moved[1]).toBe(2);
    }
  });
  test("upright, only its height changes", () => {
    const v = view([0, 45, -90], [0, 0, 0]), at: Place = [4, 2, -10], p = project(v, at), up = carry(v, at, p, { x: p.x + 30, y: p.y - 60 }, true);
    expect([up[0], up[2]]).toEqual([4, -10]);
    expect(up[1]).toBeGreaterThan(4);
  });
  test("over the horizon it stays where it is", () => {
    const v = view([0, 20, -60], [0, 10, 0]), at: Place = [0, 0, -20], p = project(v, at);
    expect(carry(v, at, p, { x: p.x, y: 0 })).toEqual(at);
  });
});

test("a group says what it is, and how many", () => {
  expect(crowdText(["network", "network"])).toBe("Network, 2");
  expect(crowdText(["media"])).toBe("Media, 1");
  expect(crowdText(["media", "phone", "phone"])).toBe("Phones and media, 3");
  expect(crowdText(["web", "server", "storage", "server"])).toBe("Servers, web and more, 4");
});
