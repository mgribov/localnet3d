import { describe, expect, test } from "vitest";
import type { Me, Person } from "../../engine/src/people.ts";
import { Player } from "./playback/player.ts";
import { Company, SharedTime, fingerprint } from "./together.ts";

const mine = (x = 0) => ({ room: "", at: [x, 0, 0] as [number, number, number], yaw: 0, pitch: 0, far: false });
const them = (x: number, more: Partial<Me> = {}): Person => ({ id: 2, age: 0, ...mine(x), name: "bob", state: "here", ...more });
const company = () => { const c = new Company(); c.name = "anna"; c.hear({ type: "people", you: 1, people: [], gone: [] }, 0); return c; };

describe("company", () => {
  test("switched off, nothing is ever said", () => { expect(new Company().say(mine(), undefined, false, 5)).toBeUndefined(); });
  test("only news is told, at most ten times a second", () => {
    const c = company();
    expect(c.say(mine(1), undefined, false, 1)).toMatchObject({ name: "anna", state: "here", at: [1, 0, 0] });
    expect(c.say(mine(2), undefined, false, 1.05)).toBeUndefined();
    expect(c.say(mine(2), undefined, false, 1.11)).toMatchObject({ at: [2, 0, 0] });
    expect(c.say(mine(2.001), undefined, false, 2)).toBeUndefined();
    expect(c.say(mine(2), undefined, true, 3)!.state).toBe("away");
    expect(c.say(mine(2), undefined, false, 4)!.state).toBe("here");
    expect(c.say(mine(2), undefined, false, 303)!.state).toBe("away");
    expect(c.say(mine(3), undefined, false, 304)!.state).toBe("here");
  });
  test("others move smoothly between what is known, and set off when they do", () => {
    const c = company();
    for (let i = 0; i <= 5; i++) c.hear({ type: "people", people: [them(i)], gone: [] }, 10 + i * 0.1);
    expect(c.pose(2, 10.4)!.at[0]).toBeCloseTo(2.5, 5);
    expect(c.pose(2, 99)!.at[0]).toBe(5);
    c.hear({ type: "people", people: [them(6)], gone: [] }, 100);
    expect(c.pose(2, 100)!.at[0]).toBe(5); expect(c.pose(2, 100.1)!.at[0]).toBeCloseTo(5.5, 5);
  });
  test("the shorter way round, when somebody turns", () => {
    const c = company();
    c.hear({ type: "people", people: [them(0, { yaw: 3.1 })], gone: [] }, 1); c.hear({ type: "people", people: [them(0, { yaw: -3.1 })], gone: [] }, 1.1);
    expect(Math.abs(c.pose(2, 1.2)!.yaw)).toBeGreaterThan(3.09);
  });
  test("who is elsewhere has a name and no place, and leaves with it", () => {
    const c = company();
    c.hear({ type: "people", people: [them(5), { id: 3, age: 0, elsewhere: "recording", name: "eve" }], gone: [] }, 1);
    expect(c.near(1).map((o) => o.id)).toEqual([2]);
    c.hear({ type: "people", people: [{ id: 2, age: 0, elsewhere: "recording", name: "bob" }], gone: [3] }, 2);
    expect([c.near(2), [...c.others.keys()]]).toEqual([[], [2]]);
    c.lost(); expect([c.others.size, c.you]).toEqual([0, undefined]);
  });
  test("a mark shows for ten seconds, once, and not an old one to those who come later", () => {
    const c = company(), p = { point: { at: [1, 2, 3] as [number, number, number], n: 7 } };
    c.hear({ type: "people", people: [them(0, p)], gone: [] }, 1);
    expect(c.marks(2)).toMatchObject([{ id: 2, at: [1, 2, 3] }]);
    c.hear({ type: "people", people: [them(1, p)], gone: [] }, 9);
    expect(c.marks(11.5)).toEqual([]);
    const late = company(); late.hear({ type: "people", people: [{ ...them(0, p), age: 60_000 } as Person], gone: [] }, 1); expect(late.marks(1)).toEqual([]);
    c.point([4, 4, 4], 20); expect(c.marks(21)).toMatchObject([{ id: 1, at: [4, 4, 4] }]);
    expect(c.say(mine(), undefined, false, 21)!.point!.at).toEqual([4, 4, 4]);
  });
});

describe("one moment for everybody in a recording", () => {
  /** Two pages with a player each, that hear of each other a moment later. */
  const pair = () => {
    const make = () => { const p = new Player(); p.range(0, 100_000); return { p, s: new SharedTime(), heard: [] as Person[] }; }, a = make(), b = make();
    let now = 0;
    const pass = (seconds: number, only: (typeof a)[] = [a, b]) => { for (let i = 0; i < seconds * 20; i++) { now += 0.05; for (const x of [a, b]) { const y = x === a ? b : a; x.heard = [them(0, { ...(y.s.present(y.p) && { clock: y.s.present(y.p)! }), id: x === a ? 2 : 1 } as any)]; } for (const x of only) { x.s.before(x.p, x.heard, now, x === a ? 1 : 2); x.p.frame(0.05); x.s.after(x.p); } } };
    return { a, b, pass };
  };
  test("whoever pauses, jumps or changes the speed does it for all", () => {
    const { a, b, pass } = pair(); pass(0.2);
    a.p.toggle(); pass(1);
    expect(b.p.playing).toBe(true); expect(Math.abs(a.p.t - b.p.t)).toBeLessThan(200);
    b.p.jump(50_000); pass(0.2); expect(Math.abs(a.p.t - 50_000)).toBeLessThan(500);
    a.p.faster(1); pass(0.2); expect(b.p.speed).toBe(3);
    b.p.toggle(); pass(0.2); expect(a.p.playing).toBe(false); expect(a.p.t).toBe(b.p.t);
    const t = a.p.t; pass(2); expect([a.p.t, b.p.t]).toEqual([t, t]);
    a.p.step(1000); pass(0.2); expect(b.p.t).toBe(t + 1000);
  });
  test("both at once end up the same", () => {
    const { a, b, pass } = pair(); pass(0.2);
    a.p.jump(10_000); b.p.jump(20_000); pass(0.5);
    expect(b.p.t).toBe(a.p.t);
  });
  test("a page that slept catches up", () => {
    const { a, b, pass } = pair(); pass(0.2); a.p.toggle(); pass(0.5);
    pass(10, [a]); expect(a.p.t - b.p.t).toBeGreaterThan(9000);
    pass(0.2); expect(Math.abs(a.p.t - b.p.t)).toBeLessThan(500);
  });
  test("the end is the end for all, and nobody says a word about it", () => {
    const { a, b, pass } = pair(); pass(0.2); a.p.jump(99_500); pass(0.2); a.p.toggle(); pass(2);
    expect([a.p.playing, b.p.playing, a.p.t, b.p.t]).toEqual([false, false, 100_000, 100_000]);
    expect(a.s.present(a.p)!.n).toBeLessThan(5);
  });
  test("somebody who comes later gets the present moment", () => {
    const { a, b, pass } = pair(); a.p.toggle(); pass(5, [a]);
    b.p.toggle(); pass(1); expect(a.p.t).toBeGreaterThan(5500); expect(Math.abs(a.p.t - b.p.t)).toBeLessThan(500);
  });
  test("a speed that no button gives is ignored", () => {
    const p = new Player(); p.range(0, 1000); const s = new SharedTime(); s.before(p, [them(0, { clock: { t: 500, playing: false, speed: 777, n: 5 } }) as any], 1); expect([p.t, p.speed]).toEqual([0, 1]);
  });
  test("that time goes on is no news", () => {
    const c = company(), clock = { t: 1, playing: true, speed: 1, n: 4 };
    expect(c.say(mine(), clock, false, 1)).toBeDefined(); expect(c.say(mine(), { ...clock, t: 900 }, false, 2)).toBeUndefined();
    expect(c.say(mine(), { ...clock, t: 900, playing: false, n: 5 }, false, 3)!.clock!.t).toBe(900);
  });
  test("with a time of one's own, neither moves the other", () => {
    const { a, b, pass } = pair(); pass(0.2); b.s.on = false; a.p.jump(40_000); pass(0.2); expect(b.p.t).toBe(0);
    b.p.jump(5000); pass(0.2); expect(a.p.t).toBe(40_000);
    b.s.on = true; b.s.forget(); pass(0.2); expect(b.p.t).toBe(40_000);
  });
});

test("the same capture has the same fingerprint, and another one another", () => {
  const f = [100, 5, 1, 2, "3,4"];
  expect(fingerprint(f)).toBe(fingerprint([...f])); expect(fingerprint(f)).toMatch(/^[0-9a-f]{24}$/);
  expect(fingerprint([...f, 1])).not.toBe(fingerprint(f)); expect(fingerprint([101, 5, 1, 2, "3,4"])).not.toBe(fingerprint(f));
});
