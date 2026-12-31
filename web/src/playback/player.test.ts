import { describe, expect, test } from "vitest";
import { GATE } from "../../../engine/src/lines.ts";
import { over4, pcap, tcp } from "../../../inputs/testing/build-captures.ts";
import { udp } from "../../../inputs/testing/build-packets.ts";
import { Desk, flagText } from "./desk.ts";
import type { FromWorker } from "./messages.ts";
import { NOBODY } from "./moment.ts";
import { Playback } from "./playback.ts";
import type { Desk as Desk0 } from "./playback.ts";
import { Player } from "./player.ts";

describe("the clock", () => {
  const player = () => { const p = new Player(); p.range(1000, 61_000); return p; };
  test("plays at its speed, and stops at the end", () => {
    const p = player();
    p.frame(1);
    expect(p.t).toBe(1000);
    p.toggle(); p.speed = 10; p.frame(0.5);
    expect(p.t).toBe(6000);
    p.frame(100);
    expect([p.t, p.playing]).toEqual([61_000, false]);
    p.toggle();
    expect([p.t, p.playing]).toEqual([1000, true]);
  });
  test("paused, nothing moves at all", () => { const p = player(), was = { ...p }; for (let i = 0; i < 100; i++) p.frame(0.1); expect({ ...p }).toEqual(was); });
  test("steps and jumps stay inside", () => {
    const p = player();
    p.toggle(); p.step(-5000); expect([p.t, p.playing]).toEqual([1000, false]);
    p.jump(1e9); expect(p.t).toBe(61_000);
    for (let i = 0; i < 20; i++) p.faster(1); expect(p.speed).toBe(100);
    for (let i = 0; i < 20; i++) p.faster(-1); expect([p.speed, p.single, p.span]).toEqual([0.01, true, 15]);
  });
  test("waits for what isn't read yet", () => { const p = player(); p.toggle(); p.frame(30, 5000); expect([p.t, p.playing]).toEqual([5000, true]); p.range(1000, 90_000); p.frame(1, 90_000); expect(p.t).toBe(6000); });
});

describe("the desk", () => {
  const T = 1_700_000_000_000, shots = Array.from({ length: 50 }, (_, i) => (i % 2 ? { at: T + i * 100, bytes: over4("203.0.113.7", "10.0.0.6", 6, tcp(443, 5000, 24), "00:00:5e:00:53:01") } : { at: T + i * 100, bytes: over4("10.0.0.6", "203.0.113.7", 6, tcp(5000, 443, i ? 16 : 2), "00:00:5e:00:53:06") })).concat([{ at: T + 6000, bytes: over4("10.0.0.7", "10.0.0.6", 17, udp(5, 53, "x"), "00:00:5e:00:53:07") }]);
  const open = async (b: Uint8Array | Blob) => { const said: FromWorker[] = [], d = new Desk((m) => said.push(m)); await d.open({ type: "open", file: b instanceof Blob ? b : new Blob([b as Uint8Array<ArrayBuffer>]), name: "a.pcap", profile: NOBODY }, undefined, 5); return { d, said, last: () => said.filter((m) => m.type !== "events").at(-1)! as any }; };
  test("reads, and answers about moments", async () => {
    const { d, last } = await open(pcap(shots));
    expect(last()).toMatchObject({ type: "progress", done: true, count: 51, begin: T, end: T + 6000 });
    expect(last().histogram).toHaveLength(300);
    const line = `00:00:5e:00:53:06|${GATE}`;
    d.ask({ type: "scene", n: 1, t: T + 4000, lines: [line, "nobody|x"] });
    expect(last()).toMatchObject({ type: "scene", n: 1, scene: { at: T + 4000 }, details: { [line]: { total: 1 } } });
    expect(last().details["nobody|x"]).toBeUndefined();
    const rows = last().packets[line];
    expect(rows).toHaveLength(39);
    const there = `${GATE}|203.0.113.7`;
    d.ask({ type: "scene", n: 9, t: T + 4000, lines: [there] });
    expect(last().packets[there].find((x: any) => x.at === T + 4000)).toMatchObject({ forward: true, portA: 5000, with: "00:00:5e:00:53:06" });
    expect(rows.find((r: any) => r.at === T + 4000)).toMatchObject({ forward: true, portA: 5000, portB: 443, flags: "ACK", with: "203.0.113.7" });
    expect(rows.find((r: any) => r.at === T + 3900)).toMatchObject({ forward: false, portA: 5000, portB: 443 });
    d.ask({ type: "packets", n: 2, from: T, to: T + 300 });
    expect(last()).toMatchObject({ type: "packets", n: 2, lines: [line, there], line: [0, 0, 0, 0], far: [1, 1, 1, 1], forward: [true, false, true, false] });
    d.ask({ type: "step", t: T + 100, by: 1 });
    expect(last()).toEqual({ type: "step", t: T + 200 });
  });
  test("says what is wrong", async () => {
    expect((await open(new TextEncoder().encode("<html>no capture, but long enough to look at"))).last()).toEqual({ type: "failed", text: expect.stringMatching(/a\.pcap: This isn't a capture/) });
    expect((await open(pcap([]))).last().text).toMatch(/holds no packets/);
    expect((await open(pcap(shots).slice(0, -5))).last()).toMatchObject({ done: true, note: expect.stringMatching(/middle of a packet/) });
    const huge = new Blob(["x"]); Object.defineProperty(huge, "size", { value: 3e9 });
    expect((await open(huge)).last().text).toMatch(/3\.0 GB.*editcap/);
  });
  test("flags in words", () => { expect([flagText(18), flagText(0), flagText(25)]).toEqual(["SYN ACK", "", "ACK PSH FIN"]); });
});

describe("a file that is still being read", () => {
  const start = () => {
    const sent: any[] = [], desk: Desk0 = { postMessage: (m) => void sent.push(m), terminate() {}, onmessage: null }, p = new Playback({ name: "x" } as File, NOBODY, desk, { scene() {}, failed() {}, changed() {}, owners() {} });
    const say = (m: object) => desk.onmessage!({ data: m as any }), progress = (end: number, done = false) => say({ type: "progress", read: 1, total: 2, begin: 1000, end, count: 1, histogram: [], done });
    return { p, sent, say, progress };
  };
  test("pause holds, also at the edge of what is read", () => {
    const { p, progress } = start();
    progress(5000);
    p.frame(60, []);
    expect([p.player.t, p.player.playing]).toEqual([5000, true]); // waits there for more
    p.player.toggle();
    for (let i = 0; i < 5; i++) p.frame(0.1, []);
    expect(p.player.playing).toBe(false);
    progress(9000);
    p.frame(0.1, []);
    expect([p.player.t, p.player.playing]).toEqual([5000, false]);
  });
  test("packets on their way stay while more is read", () => {
    const { p, progress, say } = start(), count = () => { let n = 0; p.under(() => n++); return n; };
    progress(5000); p.player.jump(4000); p.player.playing = false;
    say({ type: "packets", n: 1, from: 1750, to: 7000, at: [3900, 3950], line: [0, 0], far: [-1, -1], forward: [true, true], size: [1, 1], lines: ["a|b"] });
    expect(count()).toBe(2);
    progress(6000);
    expect(count()).toBe(2);
  });
});
