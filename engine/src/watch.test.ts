import { describe, expect, test } from "vitest";
import { GATE } from "./lines.ts";
import type { Host, Picture, Trouble } from "./picture.ts";
import { Watcher } from "./watch.ts";
import type { Happening } from "./watch.ts";

const DAY = 86_400_000, MIN = 60_000, T = Math.floor(1_800_000_000_000 / DAY) * DAY, M = 1e6;
const host = (id: string, more: Partial<Host> = {}): Host => ({ id, label: id, names: [], addresses: [`10.0.0.${id.length}`], macs: [], group: "LAN", state: "ok", kind: "computer", private: false, faded: false, checks: [], serves: [], sources: { x: 1 }, first: 0, last: 0, ...more }) as Host;
const picture = (hosts: Host[], more: Partial<Picture> = {}): Picture => ({ at: 0, hosts: Object.fromEntries(hosts.map((h) => [h.id, h])), tunnels: {}, ports: {}, troubles: [], ears: [], nearby: {}, layers: [{ source: "x", title: "X", state: "live", since: 0, behind: 0 }], ...more });
const A = host("pc", { macs: ["00:00:5e:00:53:01"] }), B = host("nas2", { macs: ["00:00:5e:00:53:02"] }), LINE = "pc|nas2";
const texts = (l: Happening[]) => l.map((e) => `${e.over ? "over: " : ""}${e.text}`);

/** Runs it for some time, in steps of 5 seconds, or of a minute for long times. */
function run(w: Watcher, from: number, to: number, rate: (t: number) => number, p = picture([A, B]), step = 5000, line = LINE): Happening[] {
  const out: Happening[] = [];
  for (let t = from; t < to; t += step) { const r = rate(t); out.push(...w.step(t, p, new Map(r ? [[line, r]] : []))); }
  return out;
}
/** An hour every night at 300 Mbit/s, otherwise 2. */
const nightly = (t: number) => (t % DAY < 60 * MIN ? 300 * M : 2 * M);

describe("spikes", () => {
  test("of a line it doesn't know yet: from 50 Mbit/s", () => {
    const w = new Watcher({}, []);
    expect(texts(run(w, T, T + 5 * MIN, () => 49 * M))).toEqual([]);
    expect(texts(run(w, T + 5 * MIN, T + 6 * MIN, () => 60 * M))).toEqual(["pc and nas2: 60 Mbit/s, which is unusual"]);
    expect(w.troubles()).toMatchObject([{ id: `spike ${LINE}`, type: "spike", host: "pc", line: LINE }]);
  });
  test("of a known one: 5 times its usual peak, and at least 10", () => {
    const w = new Watcher({}, []);
    run(w, T, T + 3 * DAY, () => 4 * M, undefined, MIN);
    expect(texts(run(w, T + 3 * DAY, T + 3 * DAY + 5 * MIN, () => 18 * M))).toEqual([]);
    expect(texts(run(w, T + 3 * DAY + 5 * MIN, T + 3 * DAY + 6 * MIN, () => 25 * M))).toEqual(["pc and nas2: 25 Mbit/s, usually up to 4 Mbit/s"]);
    const calm = new Watcher({}, []);
    run(calm, T, T + 2 * DAY, () => 0.1 * M, undefined, MIN);
    expect(run(calm, T + 2 * DAY, T + 2 * DAY + MIN, () => 9 * M)).toEqual([]);
    expect(run(calm, T + 2 * DAY + MIN, T + 2 * DAY + 2 * MIN, () => 11 * M)).toHaveLength(1);
  });
  test("a nightly backup is unusual twice, and then no longer", () => {
    const w = new Watcher({}, []), nights = Array.from({ length: 7 }, (_, d) => run(w, T + d * DAY, T + (d + 1) * DAY, nightly, undefined, MIN).filter((e) => !e.over).length);
    expect(nights.slice(0, 3).every((n) => n === 1)).toBe(true);
    expect(nights.slice(3)).toEqual([0, 0, 0, 0]);
  });
  test("over after 5 minutes under half of it, and not in a short pause", () => {
    const w = new Watcher({}, []);
    run(w, T, T + MIN, () => 100 * M);
    expect(run(w, T + MIN, T + 5 * MIN, () => 0)).toEqual([]);
    expect(run(w, T + 5 * MIN, T + 6 * MIN, () => 80 * M)).toEqual([]);
    expect(texts(run(w, T + 6 * MIN, T + 12 * MIN, () => 20 * M))).toEqual(["over: pc and nas2: up to 100 Mbit/s for 6 minutes"]);
    expect(w.troubles()).toEqual([]);
  });
  test("after a week off, nothing is known about what is usual", () => {
    const w = new Watcher({}, []);
    run(w, T, T + 7 * DAY, () => 30 * M, undefined, MIN);
    expect(run(w, T + 17 * DAY, T + 17 * DAY + 60 * MIN, () => 30 * M, undefined, MIN).filter((e) => e.type === "spike")).toEqual([]);
  });
  test("one of two sources that stops doesn't end a spike either", () => {
    const w = new Watcher({}, []);
    run(w, T, T + MIN, () => 100 * M);
    const out: Happening[] = [];
    for (let t = T + MIN; t < T + 20 * MIN; t += 5000) out.push(...w.step(t, picture([A, B]), new Map(), { whole: false }));
    expect(out).toEqual([]);
    expect(run(w, T + 20 * MIN, T + 26 * MIN, () => 0)).toMatchObject([{ over: true }]);
  });
  test("a source that stops says nothing about the end", () => {
    const w = new Watcher({}, []), old = picture([A, B], { layers: [{ source: "x", title: "X", state: "stale", since: 0, behind: 0 }] });
    run(w, T, T + MIN, () => 100 * M);
    expect(w.step(T + 30 * MIN, old, undefined)).toEqual([]);
    expect(w.troubles()).toHaveLength(1);
  });
  test("internet traffic counts per host here", () => { expect(texts(run(new Watcher({}, []), T, T + MIN, () => 90 * M, undefined, 5000, `pc|${GATE}`))).toEqual(["pc and the internet: 90 Mbit/s, which is unusual"]); });
  test("limits can be changed", () => {
    expect(run(new Watcher({}, [], { spike: 10, unknown: 200, times: 5, learn: 24 }), T, T + MIN, () => 100 * M)).toEqual([]);
    expect(run(new Watcher({}, [], { spike: 10, unknown: 5, times: 5, learn: 24 }), T, T + MIN, () => 6 * M)).toHaveLength(1);
  });
  test("what it learned survives, is small, and goes along when a host turns out to be another", () => {
    const w = new Watcher({}, []);
    run(w, T, T + 4 * DAY, () => 30 * M, undefined, MIN);
    const saved = JSON.parse(JSON.stringify(w.saved()));
    expect(JSON.stringify(saved).length).toBeLessThan(2000);
    const again = new Watcher(saved, []);
    expect(run(again, T + 4 * DAY, T + 4 * DAY + MIN, () => 100 * M)).toEqual([]);
    again.join("pc", "zpc");
    expect(Object.keys(again.usual())).toEqual(["nas2|zpc"]);
    expect(again.usual()["nas2|zpc"]).toBeGreaterThan(25 * M);
  });
  test("a clock that jumps, or a long sleep, is no spike and breaks nothing", () => {
    const w = new Watcher({}, []);
    run(w, T, T + MIN, () => 5 * M);
    expect([...run(w, T + 40 * DAY, T + 40 * DAY + MIN, () => 5 * M), ...run(w, T, T + MIN, () => 5 * M)].filter((e) => e.type === "spike")).toEqual([]);
  });
});

describe("devices", () => {
  const after = T + 25 * 3_600_000, C = host("cam", { macs: ["00:00:5e:00:53:03"] }), RND = host("phone 3", { private: true, names: ["anna"], macs: ["02:00:5e:00:53:04"], madeUp: true });
  const learned = () => { const w = new Watcher({}, []); run(w, T, T + 23 * 3_600_000, () => 0, undefined, 5 * MIN); return w; }; // a longer gap would count as sleep, and that is no learning
  test("in the first day everybody is known, and later only those", () => {
    const w = learned();
    expect(run(w, T + 23 * 3_600_000, after, () => 0, picture([A, B, C]), 5 * MIN)).toEqual([]);
    expect(texts(w.step(after, picture([A, B, C, RND]), new Map()))).toEqual(["phone 3 is new here"]);
    expect(w.troubles()).toMatchObject([{ type: "new", host: "phone 3", since: after }]);
    expect(w.step(after + 5000, picture([A, B, C, RND]), new Map())).toEqual([]);
  });
  test("until somebody says so, also over a restart", () => {
    const w = learned(), p = picture([A, B, C]);
    run(w, T + 23 * 3_600_000, after, () => 0, undefined, 5 * MIN);
    const [e] = w.step(after, p, new Map()), again = new Watcher(JSON.parse(JSON.stringify(w.saved())), [e!]);
    expect(again.step(after + MIN, p, new Map())).toEqual([]);
    expect(again.troubles()).toHaveLength(1);
    expect(again.know(C)).toBe(true);
    expect([again.troubles(), again.step(after + 2 * MIN, p, new Map())]).toEqual([[], []]);
    expect(new Watcher(again.saved(), [e!]).troubles()).toEqual([]);
  });
  test("hosts of before count as known from the start, and the first day began with them", () => {
    const w = new Watcher({}, [], undefined, [{ macs: A.macs, first: T - 3 * DAY }, { macs: B.macs, first: T - DAY }]);
    expect(w.step(T, picture([A, B]), new Map())).toEqual([]);
    expect(texts(w.step(T + MIN, picture([A, B, C]), new Map()))).toEqual(["cam is new here"]);
  });
  test("internet hosts and those without a hardware address aren't devices", () => { const w = learned(); expect(w.step(after, picture([host("web", { group: "Internet", macs: ["00:00:5e:00:53:09"] }), host("ghost")]), new Map())).toEqual([]); });
  test("an address held for days that suddenly belongs to another device", () => {
    const w = new Watcher({}, []), X = host("x", { macs: ["00:00:5e:00:53:07"], addresses: ["10.0.0.77"] });
    run(w, T, T + 4 * DAY, () => 0, picture([A, B, X]), 5 * MIN);
    const thief = { ...X, addresses: ["10.0.0.77", "10.0.0.2"] }, robbed = { ...A, addresses: [] };
    expect(texts(w.step(T + 4 * DAY, picture([robbed, B, thief]), new Map()))).toEqual(["10.0.0.2 belonged to pc, and now x answers there"]);
    expect(w.troubles()).toHaveLength(1);
    w.know(thief);
    expect(w.troubles()).toEqual([]);
    const short = new Watcher({}, []);
    run(short, T, T + DAY, () => 0, picture([A, B, X]), 5 * MIN);
    expect(short.step(T + DAY, picture([robbed, B, thief]), new Map())).toEqual([]);
  });
  test("silent for a day, and that is only said when the others are heard", () => {
    const w = new Watcher({}, []), old = { ...A, faded: true }, dead = [{ source: "x", title: "X", state: "failed" as const, since: 0, behind: 0 }];
    run(w, T, T + 30 * MIN, () => 0, undefined, MIN);
    expect(texts(run(w, T + 30 * MIN, T + 32 * MIN, () => 0, picture([old, B]), MIN))).toEqual(["pc hasn't been heard for a day"]);
    const out = new Watcher({}, []);
    run(out, T, T + 30 * MIN, () => 0, undefined, MIN);
    expect(run(out, T + 30 * MIN, T + 32 * MIN, () => 0, picture([old, { ...B, faded: true }], { layers: dead }), MIN)).toEqual([]);
    // It slept for 30 hours. Nobody has spoken yet, and after a while all are back.
    const slept = new Watcher({}, []);
    run(slept, T, T + 30 * MIN, () => 0, undefined, MIN);
    expect(run(slept, T + 30 * 60 * MIN, T + 30 * 60 * MIN + 5 * MIN, () => 0, picture([old, { ...B, faded: true }]), MIN)).toEqual([]);
    expect(run(slept, T + 30 * 60 * MIN + 5 * MIN, T + 30 * 60 * MIN + 40 * MIN, () => 0, picture([A, B]), MIN)).toEqual([]);
  });
  test("a host that is long known, and only now shows its hardware address, isn't new", () => {
    const w = learned(), printer = host("printer", { first: T - 30 * DAY });
    run(w, T + 23 * 3_600_000, after, () => 0, picture([A, B, printer]), 5 * MIN);
    expect(w.step(after + 5000, picture([A, B, { ...printer, macs: ["00:00:5e:00:53:0e"] }]), new Map())).toEqual([]);
    expect(texts(w.step(after + 9000, picture([{ ...A, first: T - 30 * DAY, macs: [...A.macs, "00:00:5e:00:53:0f"] }, B]), new Map()))).toEqual(["pc is new here"]); // a second one is
  });
  test("an address of somebody who left long ago is free", () => {
    const w = new Watcher({}, []), seen = (t: number) => (a: string) => (a === "10.0.0.2" ? T + 2 * 3_600_000 : t), X = host("x", { macs: ["00:00:5e:00:53:07"], addresses: ["10.0.0.77"] });
    for (let t = T; t < T + 11 * DAY; t += 5 * MIN) w.step(t, picture([A, B, X]), new Map(), { seen: t < T + 2 * 3_600_000 ? () => t : seen(t) });
    expect(w.step(T + 11 * DAY, picture([{ ...A, addresses: [] }, B, { ...X, addresses: ["10.0.0.2"] }]), new Map(), { seen: () => T + 11 * DAY })).toEqual([]);
  });
  test("an address that is given back is no longer taken", () => {
    const w = new Watcher({}, []), X = host("x", { macs: ["00:00:5e:00:53:07"], addresses: ["10.0.0.77"] });
    run(w, T, T + 4 * DAY, () => 0, picture([A, B, X]), 5 * MIN);
    expect(w.step(T + 4 * DAY, picture([{ ...A, addresses: [] }, B, { ...X, addresses: ["10.0.0.77", "10.0.0.2"] }]), new Map())).toHaveLength(1);
    w.step(T + 4 * DAY + MIN, picture([A, B, X]), new Map());
    expect(w.troubles()).toEqual([]);
  });
  test("a clock that is set right on the first day doesn't end it", () => {
    const w = new Watcher({}, []);
    run(w, T, T + 10 * MIN, () => 0, picture([A]), MIN);
    expect(run(w, T + 300 * DAY, T + 300 * DAY + 10 * MIN, () => 0, picture([A, B]), MIN)).toEqual([]);
  });
});

describe("events", () => {
  const bad: Trouble = { id: "check pc disk", type: "critical", host: "pc", text: "pc, disk: 96% full", since: T };
  test("trouble that comes and goes", () => {
    const w = new Watcher({}, []);
    expect(w.step(T, picture([A, B], { troubles: [bad] }), new Map())).toMatchObject([{ at: T, type: "critical", host: "pc", key: bad.id, text: bad.text }]);
    expect(w.step(T + 5000, picture([A, B], { troubles: [{ ...bad, text: "pc, disk: 97% full" }] }), new Map())).toEqual([]);
    expect(w.step(T + 9000, picture([A, B]), new Map())).toMatchObject([{ over: true, text: bad.text, key: bad.id }]);
  });
  test("trouble that gets worse is told", () => {
    const w = new Watcher({}, []), warn: Trouble = { ...bad, type: "warning", text: "pc, disk: 85% full" };
    w.step(T, picture([A, B], { troubles: [warn] }), new Map());
    expect(w.step(T + 5000, picture([A, B], { troubles: [bad] }), new Map())).toMatchObject([{ type: "critical", text: bad.text }]);
    expect(w.step(T + 9000, picture([A, B]), new Map())).toMatchObject([{ over: true, type: "critical" }]);
  });
  test("another source that has failed holds nothing up", () => {
    const w = new Watcher({}, []), layers = [{ source: "x", title: "X", state: "live" as const, since: 0, behind: 0 }, { source: "switch", title: "S", state: "failed" as const, since: 0, behind: 0 }], own = { ...bad, source: "x" };
    w.step(T, picture([A, B], { troubles: [own], layers }), new Map());
    expect(w.step(T + 5000, picture([A, B], { layers }), new Map())).toMatchObject([{ over: true }]);
    expect(w.step(T + 9000, picture([A, B], { troubles: [own], layers }), new Map())).toHaveLength(1);
    expect(w.step(T + 12_000, picture([A, B], { layers: layers.map((l) => ({ ...l, state: "failed" as const })) }), new Map())).toEqual([]);
  });
  test("what flapped and then got well ends well in the log", () => {
    const w = new Watcher({}, []), all: Happening[] = [];
    for (let i = 0; i < 30; i++) all.push(...w.step(T + i * 5000, picture([A, B], { troubles: i % 2 ? [bad] : [] }), new Map()));
    for (let t = T + 5 * MIN; t < T + 90 * MIN; t += MIN) all.push(...w.step(t, picture([A, B]), new Map()));
    expect(all.at(-1)).toMatchObject({ over: true, key: bad.id });
    expect(all.at(-1)!.at).toBeLessThan(T + 75 * MIN);
  });
  test("it knows which events are still open", () => {
    const w = new Watcher({}, []);
    w.step(T, picture([A, B], { troubles: [bad] }), new Map());
    expect(w.isOpen(bad.id)).toBe(true);
    w.step(T + 5000, picture([A, B]), new Map());
    expect(w.isOpen(bad.id)).toBe(false);
  });
  test("a restart repeats nothing, and takes the silence of sources that haven't spoken for no recovery", () => {
    const [e] = new Watcher({}, []).step(T, picture([A, B], { troubles: [bad] }), new Map()), w = new Watcher({}, [e!]);
    expect(w.step(T + 5000, picture([A, B]), new Map())).toEqual([]);
    expect(w.step(T + 20_000, picture([A, B], { troubles: [bad] }), new Map())).toEqual([]);
    expect(w.step(T + 25_000, picture([A, B]), new Map())).toHaveLength(1); // it was seen again, so this is real
    const gone = new Watcher({}, [e!]);
    gone.step(T + 5000, picture([A, B]), new Map());
    expect(gone.step(T + 4 * MIN, picture([A, B]), new Map())).toMatchObject([{ over: true }]);
  });
  test("alarms of a host go along when it turns out to be another", () => {
    const w = new Watcher({}, []), down: Trouble = { id: "down pc", type: "critical", host: "pc", text: "pc is down", since: T };
    w.step(T, picture([A, B], { troubles: [bad, down] }), new Map());
    w.join("pc", "zpc");
    expect(w.step(T + 5000, picture([{ ...A, id: "zpc" }, B], { troubles: [{ ...bad, id: "check zpc disk", host: "zpc" }, { ...down, id: "down zpc", host: "zpc" }] }), new Map())).toEqual([]);
  });
  test("for a recording, what is usual can be given", () => {
    const w = new Watcher({}, [], undefined, [], { [LINE]: 30 * M });
    expect(run(w, T, T + MIN, () => 100 * M)).toEqual([]);
    expect(texts(run(w, T + MIN, T + 2 * MIN, () => 200 * M))).toEqual(["pc and nas2: 200 Mbit/s, usually up to 30 Mbit/s"]);
  });
  test("links that change", () => {
    const w = new Watcher({}, []), port = (speed: number, up = true) => picture([A, B], { ports: { "sw 1": { id: "sw 1", device: "sw", port: 4, name: "", up, speed, errors: 0, hosts: ["pc"], stale: false } } });
    expect(w.step(T, port(1e9), new Map())).toEqual([]);
    expect(texts(w.step(T + 5000, port(1e8), new Map()))).toEqual(["pc's link has 100 Mbit/s, it had 1 Gbit/s"]);
    expect(texts(w.step(T + 9000, port(1e8, false), new Map()))).toEqual(["pc's link is down (port 4)"]);
    expect(texts(w.step(T + 12_000, port(1e9), new Map()))).toEqual(["pc's link is up again, 1 Gbit/s"]);
  });
  test("what keeps changing is told a few times an hour, and then once more", () => {
    const w = new Watcher({}, []), all: Happening[] = [];
    for (let i = 0; i < 60; i++) all.push(...w.step(T + i * 5000, picture([A, B], { troubles: i % 2 ? [bad] : [] }), new Map()));
    expect(all.length).toBeLessThan(10);
    expect(all.at(-1)!.text).toMatch(/keeps changing/);
    expect(w.step(T + 2 * 3_600_000, picture([A, B], { troubles: [bad] }), new Map())).toHaveLength(1);
  });
});
