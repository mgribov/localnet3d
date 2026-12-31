import { describe, expect, test } from "vitest";
import { look } from "./flight.ts";
import { Joystick, bend, pick } from "./joystick.ts";
import type { Pad } from "./joystick.ts";
import { Mover } from "./move.ts";

/** The lever at 1 is empty, and at -1 full. */
const pad = (x = 0, y = 0, z = 1, ...down: number[]): Pad => ({ id: "stick", axes: [x, y, z], buttons: Array.from({ length: 11 }, (_, i) => ({ pressed: down.includes(i + 1) })) });

describe("a joystick", () => {
  test("rests near the middle, and is gentle there", () => {
    expect([bend(0.1), bend(-0.1), bend(NaN)].map((v) => v + 0)).toEqual([0, 0, 0]);
    expect([bend(1), bend(-1), bend(5)]).toEqual([1, -1, 1]);
    expect(bend(0.5)).toBeLessThan(0.25);
  });
  test("a gamepad, or an empty place, isn't one", () => {
    const p = pad();
    expect(pick([null, { ...p, mapping: "standard" }, { ...p, axes: [] }, p])).toBe(p);
    expect(pick([null])).toBeUndefined();
  });
  test("the lever only counts once it was moved, and again after a flight", () => {
    const s = new Joystick();
    expect(s.read(pad(0, 0, -1)).drive.ahead).toBe(0); // it was left at full
    expect(s.read(pad(0, 0, -0.98)).drive.ahead).toBe(0);
    expect(s.read(pad(0, 0, -0.8)).drive.ahead).toBeGreaterThan(40);
    expect(s.read(pad(0, 0, -0.8, 10)).drive.ahead).toBeLessThan(-40);
    expect(s.read(pad(0, 0, 0.97)).drive.ahead + 0).toBe(0);
    s.park();
    expect(s.read(pad(0, 0, -0.8)).drive.ahead).toBe(0);
    expect(s.read(pad(0, 0, -0.8)).drive.ahead).toBe(0);
    s.flips = { pitch: false, lever: true };
    expect(s.read(pad(0, 0, 0.9)).drive.ahead).toBeGreaterThan(40);
  });
  test("a deed counts once for each press, and not for what was held when it was plugged in", () => {
    const s = new Joystick();
    expect(s.read(pad(0, 0, 1, 5, 1))).toMatchObject({ deeds: [], trigger: undefined });
    expect(s.read(pad(0, 0, 1, 5))).toMatchObject({ deeds: [], trigger: "up" });
    s.read(pad());
    expect(s.read(pad(0, 0, 1, 5)).deeds).toEqual(["next"]);
    expect(s.read(pad(0, 0, 1, 5)).deeds).toEqual([]);
    expect([pad(0, 0, 1, 1), pad(0, 0, 1, 1), pad(), pad()].map((p) => s.read(p).trigger)).toEqual(["down", "held", "up", undefined]);
  });
  test("a slightly bent stick isn't busy, so that the mouse can point", () => {
    const s = new Joystick(); s.read(pad(0.05, 0.05));
    expect(s.read(pad(0.06, 0.04)).busy).toBe(false);
    expect(s.read(pad(0.6)).busy).toBe(true);
  });
  test("button 9 slides instead of turning", () => {
    const s = new Joystick(); s.read(pad());
    expect(s.read(pad(1, -1, 1, 9)).drive).toMatchObject({ yaw: 0, pitch: 0, side: 1, up: 1 });
  });

  const flown = (p: Pad, flips = { pitch: false, lever: false }) => { const s = new Joystick(), m = new Mover(look([0, 10, 0], [0, 10, 50])); s.flips = flips; s.read(pad()); for (let i = 0; i < 60; i++) { m.drive = s.read(p).drive; m.frame(1 / 60); } return m; };
  test("right turns right, back looks up, the lever flies ahead", () => {
    expect(flown(pad(1)).pose.yaw).toBeGreaterThan(1);
    expect(flown(pad(0, 1)).pose.pitch).toBeLessThan(-1);
    expect(flown(pad(0, 1), { pitch: true, lever: false }).pose.pitch).toBeGreaterThan(1);
    const on = flown(pad(0, 0, -1)).pose.at;
    expect(on[2]).toBeGreaterThan(15); expect(on[2]).toBeLessThan(40); expect(on[1]).toBeCloseTo(10, 5);
    expect(flown(pad(1, 0, 1, 9)).pose.at[0]).toBeGreaterThan(6);
  });
  test("the stick ends a flight, the lever alone doesn't", () => {
    const m = new Mover(look([0, 10, 0], [0, 10, 50])), to = look([30, 10, 0], [0, 0, 0]), drive = { yaw: 0, pitch: 0, side: 0, up: 0, ahead: 50 };
    m.flyTo(to, []); m.drive = drive; m.frame(0.05); expect(m.flying).toBe(true);
    m.drive = { ...drive, yaw: 0.3 }; m.frame(0.05); expect(m.flying).toBe(false);
  });
});

describe("the keys are the thrusters of a small ship", () => {
  const ship = (yaw = 0) => { const m = new Mover({ at: [0, 10, 0], yaw, pitch: 0 }); return m; };
  const run = (m: Mover, seconds: number) => { for (let i = 0; i < seconds * 60; i++) m.frame(1 / 60); return m.pose.at; }, speed = (m: Mover) => { const a = [...m.pose.at]; m.frame(1 / 60); return Math.hypot(...m.pose.at.map((v, i) => v - a[i]!)) * 60; };
  test("it picks up speed, glides on, and slows down by itself", () => {
    const m = ship(); m.key("KeyW", true);
    run(m, 0.3); const early = speed(m); run(m, 1.5); const late = speed(m);
    expect(early).toBeLessThan(late * 0.6);
    m.key("KeyW", false); run(m, 0.5);
    expect(speed(m)).toBeGreaterThan(late * 0.4);
    run(m, 8); expect(speed(m)).toBeLessThan(0.5);
  });
  test("it drifts on while it turns, and the thrust goes where it looks", () => {
    const m = ship(); m.key("KeyW", true); run(m, 1.5); m.key("KeyW", false);
    m.pose = { ...m.pose, yaw: Math.PI / 2 }; const z = m.pose.at[2]; run(m, 0.5);
    expect(m.pose.at[2] - z).toBeGreaterThan(5); expect(m.pose.at[0]).toBeCloseTo(0, 3);
    m.key("KeyW", true); run(m, 1); expect(m.pose.at[0]).toBeGreaterThan(8);
  });
  test("each key has its direction, the other one brakes, Shift is stronger, X stops", () => {
    const way = (k: string) => { const m = ship(); m.key(k, true); return run(m, 1).map((v, i) => Math.sign(Math.round(v - [0, 10, 0][i]!))); };
    expect([way("KeyW"), way("KeyS"), way("KeyA"), way("KeyD"), way("KeyE"), way("KeyQ")]).toEqual([[0, 0, 1], [0, 0, -1], [-1, 0, 0], [1, 0, 0], [0, 1, 0], [0, -1, 0]].map((l) => l.map((v) => v + 0)));
    const fast = ship(), slow = ship(); fast.key("ShiftLeft", true); for (const m of [fast, slow]) { m.key("KeyW", true); run(m, 1); }
    expect(speed(fast)).toBeGreaterThan(speed(slow) * 2);
    const back = ship(), alone = ship(); for (const m of [back, alone]) { m.key("KeyW", true); run(m, 1); m.key("KeyW", false); } back.key("KeyS", true); for (const m of [back, alone]) run(m, 0.4);
    expect(speed(back)).toBeLessThan(speed(alone) * 0.6);
    expect(fast.key("KeyX", true)).toBe(true); fast.key("KeyW", false); run(fast, 0.8); expect(speed(fast)).toBeLessThan(2);
  });
  test("the lever of a joystick keeps its speed", () => {
    const m = ship(); m.drive = { yaw: 0, pitch: 0, side: 0, up: 0, ahead: 50 }; run(m, 6); expect(speed(m)).toBeCloseTo(50, 0);
  });
  test("a flight to somewhere starts from rest and ends there", () => {
    const m = ship(); m.key("KeyW", true); run(m, 1); m.key("KeyW", false); const to = look([30, 10, 0], [0, 0, 0]); m.flyTo(to, []); run(m, 3); expect(m.pose).toEqual(to);
  });
});
