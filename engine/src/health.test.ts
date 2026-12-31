import { describe, expect, test } from "vitest";
import { MAC, T, engine, flow, health, host, hostBy, port, say } from "./testing.ts";
import type { Engine } from "./engine.ts";

const types = (e: Engine) => e.picture().troubles.map((t) => `${t.type} ${t.text}`);

describe("health", () => {
  test("a host is as well as its worst check, and down beats all", () => {
    const e = engine();
    const state = () => hostBy(e, "192.168.7.5")!.state;
    say(e, T, health({}), health({ check: "disk" }), health({ check: "new", state: "pending" }));
    expect(state()).toBe("ok");
    say(e, T, health({ check: "a", state: "unknown" }));
    expect(state()).toBe("unknown");
    say(e, T, health({ check: "b", state: "warning" }));
    expect(state()).toBe("warning");
    say(e, T, health({ check: "c", state: "critical" }));
    expect(state()).toBe("critical");
    say(e, T, health({ state: "critical", text: "no answer" }));
    expect(hostBy(e, "192.168.7.5")).toMatchObject({ state: "down", stateText: "no answer" });
  });

  test("a host nobody watches says so", () => {
    const e = engine();
    say(e, T, host({ address: "192.168.7.5" }));
    expect(hostBy(e, "192.168.7.5")).toMatchObject({ state: "unwatched", checks: [] });
  });

  test("a removed check goes, and a removed host is unwatched", () => {
    const e = engine();
    say(e, T, health({}), health({ check: "disk", state: "critical" }));
    say(e, T, { fact: "gone", source: "health", at: T, host: "192.168.7.5", check: "disk" });
    expect(hostBy(e, "192.168.7.5")!.state).toBe("ok");
    say(e, T, { fact: "gone", source: "health", at: T, host: "192.168.7.5" });
    expect(hostBy(e, "192.168.7.5")!.state).toBe("unwatched");
  });
});

describe("several names on one address", () => {
  const www = { name: "www", host: "192.168.7.5" }, mail = { name: "mail", host: "192.168.7.5" };
  test("neither hides the other's problems", () => {
    const e = engine();
    say(e, T, health({ ...www, state: "critical", text: "no answer" }), health({ ...www, check: "HTTP", state: "critical" }), health({ ...mail }), health({ ...mail, check: "HTTP" }));
    expect(hostBy(e, "192.168.7.5")!.state).toBe("critical");
    expect(e.picture().troubles.map((t) => t.text)).toEqual([expect.stringContaining("www"), expect.stringContaining("www HTTP")]);
    say(e, T, { fact: "gone", source: "health", at: T, host: "192.168.7.5", name: "www" });
    expect(hostBy(e, "192.168.7.5")).toMatchObject({ state: "ok", checks: [{ name: "HTTP" }] });
  });
});

describe("a replaced network card", () => {
  test("takes the host's health along, and the old one is forgotten", () => {
    const e = engine();
    say(e, T, host({ address: "192.168.7.5", mac: MAC.a }), health({ state: "critical", text: "no answer" }));
    say(e, T + 1000, host({ at: T + 1000, address: "192.168.7.5", mac: MAC.b }));
    expect(Object.values(e.picture().hosts).map((h) => h.state).sort()).toEqual(["down", "unwatched"]);
    say(e, T + 2000, health({ at: T + 2000 }));
    expect(e.picture().troubles).toEqual([]);
    e.tick(T + 31 * 86_400_000);
    say(e, T + 31 * 86_400_000, health({ at: T + 31 * 86_400_000 }));
    expect(Object.values(e.picture().hosts)).toHaveLength(1);
  });
});

describe("switch ports", () => {
  const rate = (e: Engine) => e.picture().ports["192.168.7.254 1"]!.rate;
  test("speed from two readings, also across a counter's end", () => {
    const e = engine();
    say(e, T, port({ bytesIn: 1000 }));
    expect(rate(e)).toBeUndefined();
    say(e, T + 10_000, port({ at: T + 10_000, bytesIn: 10_001_000, wrap: 2 ** 32 }));
    expect(rate(e)).toEqual({ in: 8e6, out: 0 });
    say(e, T + 20_000, port({ at: T + 20_000, bytesIn: 2 ** 32 - 5e6, wrap: 2 ** 32 }));
    say(e, T + 30_000, port({ at: T + 30_000, bytesIn: 5e6, wrap: 2 ** 32 }));
    expect(rate(e)).toEqual({ in: 8e6, out: 0 });
  });

  test("a restarted switch gives no speed instead of a huge one", () => {
    const e = engine();
    say(e, T, port({ bytesIn: 3e9, speed: 1e8, wrap: 2 ** 32 }));
    say(e, T + 10_000, port({ at: T + 10_000, bytesIn: 500, speed: 1e8, wrap: 2 ** 32 }));
    expect(rate(e)).toBeUndefined();
  });

  test.each([45, 60, 90])("a switch restarted during %d seconds of silence invents no speed", (gap) => {
    const e = engine(), boot = T - 1e9;
    say(e, T, port({ bytesIn: 1e9, wrap: 2 ** 32, boot }));
    say(e, T + gap * 1000, port({ at: T + gap * 1000, bytesIn: 5000, wrap: 2 ** 32, boot: T + gap * 1000 - 20_000 }));
    expect(rate(e)).toBeUndefined();
    const old = engine(); // a device that doesn't say when it started
    say(old, T, port({ bytesIn: 1e9, wrap: 2 ** 32 }));
    say(old, T + gap * 1000, port({ at: T + gap * 1000, bytesIn: 5000, wrap: 2 ** 32 }));
    expect(rate(old)).toBeUndefined();
  });

  test("a speed no link can carry is not believed", () => {
    const e = engine();
    say(e, T, port({ bytesIn: 0 }));
    say(e, T + 1000, port({ at: T + 1000, bytesIn: 9e10 }));
    expect(rate(e)).toBeUndefined();
  });

  test("a lone device gets the port's figures, several share them, and the rest is unexplained", () => {
    const e = engine();
    say(e, T, host({ address: "192.168.7.5", mac: MAC.a }), host({ address: "192.168.7.6", mac: MAC.b }), host({ address: "192.168.7.7", mac: MAC.c }));
    const both = (at: number, n: number) => [port({ at, behind: [MAC.a], bytesIn: n, bytesOut: 0 }), port({ at, port: 2, name: "2", behind: [MAC.b, MAC.c], bytesIn: n })];
    say(e, T, ...both(T, 0));
    const t = T + 5000;
    say(e, t, ...both(t, 5e6), flow("192.168.7.5:4000", "192.168.7.1:443", { at: t, from: T, to: t, bytesAB: 1.25e6, bytesBA: 0 }));
    // What comes in at the port is what the host sends.
    expect(hostBy(e, "192.168.7.5")!.port).toMatchObject({ port: 1, speed: 1e9, rate: { in: 0, out: 8e6 } });
    expect(e.picture().ports["192.168.7.254 1"]).toMatchObject({ unexplained: 6e6 });
    expect(hostBy(e, "192.168.7.6")!.port).toBeUndefined();
    expect(e.picture().ports["192.168.7.254 2"]!.hosts).toHaveLength(2);
  });

  test("errors are those of the last hour", () => {
    const e = engine();
    say(e, T, port({ errors: 100 }));
    say(e, T + 60_000, port({ at: T + 60_000, errors: 103 }));
    expect(e.picture().ports["192.168.7.254 1"]!.errors).toBe(3);
    e.tick(T + 3_700_000);
    expect(e.picture().ports["192.168.7.254 1"]!.errors).toBe(0);
  });
});

describe("trouble", () => {
  const plug = (e: Engine, at: number, speed: number, up = true) => say(e, at, host({ address: "192.168.7.5", mac: MAC.a, name: "pc" }), port({ at, speed, up, behind: [MAC.a] }));

  test("a link slower than it once was", () => {
    const e = engine();
    plug(e, T, 1e9);
    expect(types(e)).toEqual([]);
    plug(e, T + 10_000, 1e8);
    expect(types(e)).toEqual(["link pc runs at 100 Mbit/s instead of 1 Gbit/s"]);
  });

  test("a link slower than the settings say, but not for a sleeper", () => {
    const e = engine({ hosts: [{ match: "pc", link: 1e9 }] });
    plug(e, T, 1e8);
    expect(types(e)).toHaveLength(1);
    const tv = engine({ hosts: [{ match: "pc", sleeper: true }] });
    plug(tv, T, 1e9);
    plug(tv, T + 1, 1e7);
    expect(types(tv)).toEqual([]);
  });

  test("a link is only compared on the same switch port", () => {
    const e = engine();
    plug(e, T, 1e9);
    say(e, T + 1000, port({ at: T + 1000, speed: 1e9, behind: [] }), port({ at: T + 1000, port: 2, speed: 1e8, behind: [MAC.a] }));
    expect(types(e)).toEqual([]);
  });

  test("a host that can't be judged is named too", () => {
    const e = engine();
    say(e, T, health({ name: "far", state: "unknown", text: "unreachable" }));
    expect(types(e)).toEqual(["unknown far: unreachable"]);
  });

  test("an input that never says anything doesn't wait for good", () => {
    const e = engine();
    e.tick(T);
    expect(types(e)).toEqual([]);
    e.tick(T + 60_000);
    expect(types(e)).toHaveLength(3);
  });

  test("silence is noticed even after the clock was set back", () => {
    const e = engine();
    say(e, T, health({}), flow("192.168.7.5:1", "192.168.7.6:443"), host({ source: "other", address: "192.168.7.9" }));
    e.tick(T - 3_600_000);
    e.tick(T - 3_600_000 + 60_000);
    expect(types(e)).toHaveLength(3);
  });

  test("an input that goes silent, and its data is marked, not removed", () => {
    const e = engine({ inputs: [{ id: "flows", title: "Flows", staleAfter: 20_000 }, { id: "health", title: "Health", staleAfter: 40_000 }] });
    say(e, T, health({}), flow("192.168.7.5:4000", "192.168.7.6:443"));
    e.tick(T + 25_000);
    let p = e.picture();
    expect(Object.values(p.tunnels)[0]!.stale).toBe(true);
    expect(hostBy(e, "192.168.7.5")!.stale).toBe(false);
    expect(types(e)).toEqual(["input Flows has stopped answering"]);
    e.failed("health", "login refused", T + 26_000);
    p = e.picture();
    expect(p.layers.find((l) => l.source === "health")).toMatchObject({ state: "failed", reason: "login refused", since: T + 26_000 });
    expect(hostBy(e, "192.168.7.5")).toMatchObject({ stale: true, state: "ok" });
    say(e, T + 30_000, health({ at: T + 30_000 }));
    expect(hostBy(e, "192.168.7.5")!.stale).toBe(false);
  });

  test("the most serious comes first, then the oldest", () => {
    const e = engine();
    say(e, T, health({ check: "w", state: "warning", since: T - 9 }), health({ check: "u", state: "unknown", since: T - 99 }), health({ check: "late", state: "critical", since: T - 1 }),
      health({ check: "early", state: "critical", since: T - 50 }));
    e.failed("other", "refused", T);
    expect(e.picture().troubles.map((t) => t.type)).toEqual(["critical", "critical", "input", "warning", "unknown"]);
    expect(e.picture().troubles[0]!.text).toMatch(/early/);
  });

  test("trouble knows when it began", () => {
    const e = engine();
    say(e, T, health({ state: "critical", since: T - 777 }));
    expect(e.picture().troubles[0]!.since).toBe(T - 777);
    const slow = engine({ inputs: ["flows", "other"].map((id) => ({ id, title: id, staleAfter: 1e9 })) });
    plug(slow, T, 1e9);
    plug(slow, T + 10_000, 1e8);
    expect(slow.picture().troubles[0]!.since).toBe(T + 10_000);
    plug(slow, T + 90_000, 1e8);
    expect(slow.picture().troubles[0]!.since).toBe(T + 10_000);
    plug(slow, T + 95_000, 1e9);
    expect(slow.picture().troubles).toEqual([]);
    plug(slow, T + 99_000, 1e8);
    expect(slow.picture().troubles[0]!.since).toBe(T + 99_000);
  });

  test("a host that is down hides its failing checks", () => {
    const e = engine();
    say(e, T, health({ name: "box", state: "critical", text: "no answer" }), health({ check: "disk", state: "critical" }));
    expect(types(e)).toEqual(["critical box is down: no answer"]);
  });
});
