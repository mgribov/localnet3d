import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { MAC, T, engine, flow, host, hostBy, say } from "./testing.ts";
import type { Engine } from "./engine.ts";
import { isKnownProtocol, kindOf } from "./kinds.ts";

const tunnels = (e: Engine) => Object.values(e.picture().tunnels);
/** rates from A to B and back, where A is the given address */
const rates = (e: Engine, a: string) => { const t = tunnels(e)[0]!, first = t.a === hostBy(e, a)!.id; return first ? [t.rateAB, t.rateBA] : [t.rateBA, t.rateAB]; };

describe("speeds", () => {
  test("5 MB in 5 seconds is 8 Mbit/s", () => {
    const e = engine();
    say(e, T, flow("192.168.7.5:4000", "192.168.7.6:443", { bytesAB: 5e6, bytesBA: 0 }));
    expect(rates(e, "192.168.7.5")).toEqual([8e6, 0]);
  });

  test("the history spreads an amount over the time it covers", () => {
    const e = engine();
    const at = T - (T % 5000);
    say(e, at, flow("192.168.7.5:4000", "192.168.7.6:443", { at, from: at - 60_000, to: at, bytesAB: 12e6, bytesBA: 0 }));
    const h = e.detail(tunnels(e)[0]!.id)!.history.map((x) => x[0] + x[1]);
    expect(h).toHaveLength(120);
    expect(h.slice(-12).every((x) => Math.abs(x - 1.6e6) < 1)).toBe(true);
    expect(h[107]).toBe(0);
  });

  test("a source that reports a minute late still shows its speed", () => {
    const e = engine();
    say(e, T, flow("192.168.7.5:4000", "192.168.7.6:443", { from: T - 120_000, to: T - 60_000, bytesAB: 60e6, bytesBA: 0 }));
    expect(rates(e, "192.168.7.5")).toEqual([8e6, 0]);
    expect(e.picture().layers.find((l) => l.source === "flows")!.behind).toBe(60_000);
  });

  test("a conversation that stops falls to zero while its source goes on", () => {
    const e = engine();
    say(e, T, flow("192.168.7.5:4000", "192.168.7.6:443"));
    const later = T + 10_000;
    say(e, later, flow("192.168.7.7:4000", "192.168.7.8:443", { at: later, from: later - 5000, to: later }));
    const t = tunnels(e).find((x) => [x.a, x.b].includes(hostBy(e, "192.168.7.5")!.id))!;
    expect([t.rateAB, t.rateBA]).toEqual([0, 0]);
  });
});

describe("sources with other habits", () => {
  const one = (at: number, from: number, ab: number, ba: number) => flow("192.168.7.5:4000", "192.168.7.6:443", { at, from, to: at, bytesAB: ab, bytesBA: ba });
  test("each direction in a fact of its own", () => {
    const e = engine();
    say(e, T, one(T, T - 5000, 5e6, 0), one(T, T - 5000, 0, 5e6));
    expect(rates(e, "192.168.7.5")).toEqual([8e6, 8e6]);
  });
  test("many short facts", () => {
    const e = engine();
    for (let s = 1; s <= 5; s++) say(e, T + s * 1000, one(T + s * 1000, T + (s - 1) * 1000, s === 5 ? 0 : 1e6, 0));
    expect(rates(e, "192.168.7.5")[0]).toBeCloseTo(6.4e6);
  });
  test("a source that goes on without any traffic falls to zero, and isn't called late", () => {
    const e = engine();
    say(e, T, one(T, T - 5000, 5e6, 0));
    for (let s = 5; s <= 40; s += 5) { e.heard("flows", T + s * 1000); e.tick(T + s * 1000); }
    expect(rates(e, "192.168.7.5")).toEqual([0, 0]);
    expect(e.picture().layers[0]!.behind).toBe(0);
  });
  test("a slow first source and a fast second one count once", () => {
    const e = engine({ inputs: [{ id: "flows", title: "Slow", staleAfter: 150_000 }, { id: "other", title: "Fast", staleAfter: 20_000 }] });
    for (let s = 5; s <= 300; s += 5) {
      const at = T + s * 1000;
      say(e, at, { ...one(at, at - 5000, 5e6, 0), source: "other" });
      if (s % 60 === 0) say(e, at, one(at, at - 60_000, 60e6, 0));
    }
    const [t] = tunnels(e), c = e.detail(t!.id)!.conversations[0]!;
    expect(c.bytesAB + c.bytesBA).toBeCloseTo(300e6, -5);
    for (const h of e.detail(t!.id)!.history.slice(-60)) expect(h[0] + h[1]).toBeCloseTo(8e6, -4);
  });
  test("when an address moves, its traffic moves at once", () => {
    const e = engine();
    say(e, T, host({ address: "192.168.7.5", mac: MAC.a }), one(T, T - 5000, 5e6, 0));
    say(e, T + 5000, host({ at: T + 5000, address: "192.168.7.5", mac: MAC.b }), one(T + 5000, T, 5e6, 0));
    const now = tunnels(e).filter((t) => t.rateAB + t.rateBA > 0);
    expect(now).toHaveLength(1);
    expect([now[0]!.a, now[0]!.b]).toContain(hostBy(e, "192.168.7.5")!.id);
  });
  test("a request nobody answers makes no server", () => {
    const e = engine();
    say(e, T, flow("192.168.7.5:4000", "192.168.7.6:443", { opener: "a", bytesAB: 60, bytesBA: 0 }));
    expect(hostBy(e, "192.168.7.6")!.serves).toEqual([]);
  });
});

describe("counting once", () => {
  const seen = (source: string, at: number, bytesAB: number) => flow("192.168.7.5:4000", "192.168.7.6:443", { source, at, from: at - 5000, to: at, bytesAB, bytesBA: 0 });

  test("the first input in the settings counts", () => {
    const e = engine();
    say(e, T, seen("other", T, 1e6), seen("flows", T, 5e6), seen("other", T, 1e6));
    expect(rates(e, "192.168.7.5")).toEqual([8e6, 0]);
    expect(e.detail(tunnels(e)[0]!.id)!.conversations).toHaveLength(1);
  });

  test("seen from the other side it is the same conversation", () => {
    const e = engine();
    say(e, T, seen("flows", T, 5e6), flow("192.168.7.6:443", "192.168.7.5:4000", { source: "other", bytesAB: 0, bytesBA: 5e6 }));
    expect(rates(e, "192.168.7.5")).toEqual([8e6, 0]);
  });

  test("the second takes over when the first goes silent", () => {
    const e = engine();
    say(e, T, seen("flows", T, 5e6));
    const later = T + 30_000;
    say(e, later, seen("other", later, 10e6));
    expect(rates(e, "192.168.7.5")).toEqual([16e6, 0]);
  });
});

describe("tunnels", () => {
  test("many conversations are one tunnel, colored by the busiest kind", () => {
    const e = engine();
    const many = Array.from({ length: 20 }, (_, i) => flow(`192.168.7.5:${4000 + i}`, "192.168.7.6:443", { bytesAB: 100 }));
    say(e, T, ...many, flow("192.168.7.5:5000", "192.168.7.6:53", { protocol: "DNS", transport: "udp", bytesAB: 1e6 }));
    expect(tunnels(e)).toHaveLength(1);
    expect(tunnels(e)[0]).toMatchObject({ kind: "names" });
    expect(e.detail(tunnels(e)[0]!.id)!.conversations).toHaveLength(21);
    expect(tunnels(e)[0]!.protocols[0]).toMatchObject({ protocol: "DNS" });
  });

  test("end a minute after the last traffic", () => {
    const e = engine();
    say(e, T, flow("192.168.7.5:4000", "192.168.7.6:443"));
    e.tick(T + 59_000);
    expect(tunnels(e)).toHaveLength(1);
    e.tick(T + 61_000);
    expect(tunnels(e)).toEqual([]);
  });

  test("nothing leads from a host to itself, or to a broadcast", () => {
    const e = engine();
    say(e, T, host({ address: "192.168.7.5", mac: MAC.a }), host({ address: "fe80::5", mac: MAC.a }), flow("192.168.7.5:4000", "192.168.7.255:137"),
      flow("192.168.7.5:1", "192.168.7.6:2", { a: { address: "192.168.7.5" }, b: { address: "fe80::5" } }));
    expect(tunnels(e)).toEqual([]);
  });

  test("a host's speed is the sum of its tunnels", () => {
    const e = engine();
    say(e, T, flow("192.168.7.5:1", "192.168.7.6:443", { bytesAB: 5e6, bytesBA: 0 }), flow("192.168.7.7:1", "192.168.7.5:443", { bytesAB: 5e6, bytesBA: 0 }));
    expect(hostBy(e, "192.168.7.5")!.rate).toEqual({ in: 8e6, out: 8e6 });
  });
});

describe("who serves what", () => {
  const serves = (e: Engine, a: string) => hostBy(e, a)!.serves.map((s) => `${s.protocol} ${s.port}`);
  test("the side others open conversations to", () => {
    const e = engine();
    say(e, T, flow("192.168.7.5:4000", "192.168.7.6:9090", { opener: "a", protocol: "HTTP" }), flow("192.168.7.6:22", "192.168.7.7:50000", { opener: "b", protocol: "SSH" }));
    expect(serves(e, "192.168.7.6")).toEqual(["SSH 22", "HTTP 9090"]);
    expect(serves(e, "192.168.7.5")).toEqual([]);
  });
  test("without an opener, the known port decides, and two high ports decide nothing", () => {
    const e = engine();
    say(e, T, flow("192.168.7.5:53", "192.168.7.6:41000", { protocol: "DNS", transport: "udp" }), flow("192.168.7.7:41000", "192.168.7.8:42000"));
    expect(serves(e, "192.168.7.5")).toEqual(["DNS 53"]);
    expect([...serves(e, "192.168.7.7"), ...serves(e, "192.168.7.8")]).toEqual([]);
  });
});

test("kinds of communication", () => {
  expect([["TLS", 443], ["DNS", 53], ["TLS", 993], ["SSH", 22], ["NFS", 2049], ["YouTube", 443], ["HTTP", 8080], ["Unknown", 5353], ["Unknown", 9999], ["TLS.AmazonAWS", 443], ["DNS.Google", 53]]
    .map(([p, n]) => kindOf(p as string, n as number, "tcp"))).toEqual(["web", "names", "mail", "remote", "files", "media", "web", "names", "other", "web", "names"]);
});

test("every protocol nDPI knows has a kind", async () => {
  const names: string[] = JSON.parse(readFileSync(new URL("./fixtures/ndpi-protocols.json", import.meta.url), "utf8"));
  expect(names.filter((n) => !isKnownProtocol(n))).toEqual([]);
});

test("a tunnel knows who serves what in it", () => {
  const e = engine();
  say(e, T, flow("192.168.7.5:40000", "192.168.7.9:53", { protocol: "DNS", transport: "udp", opener: "a", bytesAB: 100, bytesBA: 200 }), flow("192.168.7.9:40001", "192.168.7.5:22", { protocol: "SSH", opener: "a", bytesAB: 300, bytesBA: 400 }), flow("192.168.7.5:40002", "192.168.7.9:53", { protocol: "DNS", transport: "udp", opener: "a", bytesAB: 0, bytesBA: 0 }));
  const [t] = Object.values(e.picture().tunnels), five = hostBy(e, "192.168.7.5")!.id;
  expect(t!.parts.map((s) => [(s.side === "a" ? t!.a : t!.b) === five, s.port, s.protocol, s.kind, s.ab + s.ba])).toEqual([[true, 22, "SSH", "remote", 1120], [false, 53, "DNS", "names", 480]]);
});

test("a small part beside a large one keeps its speed, and many ports are folded", () => {
  const e = engine();
  say(e, T, flow("192.168.7.5:40000", "192.168.7.9:53", { protocol: "DNS", transport: "udp", opener: "a", bytesAB: 6000, bytesBA: 6000 }), flow("192.168.7.5:40001", "192.168.7.9:443", { opener: "a", bytesAB: 0, bytesBA: 12_500_000 }),
    ...Array.from({ length: 60 }, (_, i) => flow("192.168.7.5:39999", `192.168.7.9:${50_000 + i}`, { opener: "a", protocol: "X", bytesAB: 10, bytesBA: 10 })));
  const [t] = Object.values(e.picture().tunnels), sum = t!.parts.reduce((n, p) => n + p.ab + p.ba, 0);
  expect(t!.parts.find((p) => p.port === 53)!.ab + t!.parts.find((p) => p.port === 53)!.ba).toBe(19_200);
  expect(t!.parts.length).toBeLessThanOrEqual(24);
  expect(Math.abs(sum - t!.rateAB - t!.rateBA)).toBeLessThan(100);
});
test("a tunnel that has ended keeps its last 10 minutes, but isn't shown", () => {
  const e = engine();
  say(e, T, flow("192.168.7.5:40000", "192.168.7.9:445", { bytesAB: 5_000_000 }));
  const id = Object.keys(e.picture().tunnels)[0]!, peak = (now: number) => { e.tick(now); return Math.max(...(e.detail(id)?.history.flat() ?? [0])); };
  expect(peak(T + 90_000)).toBe(8e6);
  expect(e.picture().tunnels).toEqual({});
  expect(e.past().map((p) => p.id)).toEqual([id]);
  say(e, T + 120_000, flow("192.168.7.5:40000", "192.168.7.9:445", { at: T + 120_000, from: T + 115_000, to: T + 120_000 }));
  expect(Object.keys(e.picture().tunnels)).toEqual([id]);
  expect(peak(T + 121_000)).toBe(8e6);
  expect(e.past()).toEqual([]);
  expect(peak(T + 900_000)).toBe(0);
});

test("the average of the last minute, by line, with the internet as one", () => {
  const e = engine();
  expect(e.minutes()).toBeUndefined();
  for (let i = 1; i <= 24; i++) { const at = T + i * 5000, w = { at, from: at - 5000, to: at }; say(e, at, flow("192.168.7.5:1", "192.168.7.9:445", { ...w, bytesAB: i > 12 ? 100_000 : 9e9, bytesBA: 0 }), flow("192.168.7.5:2", "203.0.113.1:443", { ...w, bytesAB: 0, bytesBA: 50_000 }), flow("203.0.113.2:443", "192.168.7.5:3", { ...w, bytesAB: 50_000, bytesBA: 0 })); }
  const five = hostBy(e, "192.168.7.5")!.id, m = [...e.minutes()!].sort((a, b) => a[1] - b[1]);
  expect(m.map(([, r]) => r)).toEqual([160_000, 160_000]);
  expect(m.map(([l]) => l)).toContain(`${five}|@internet`);
  e.tick(T + 600_000);
  expect(e.minutes()).toBeUndefined(); // nobody has spoken for long
});
