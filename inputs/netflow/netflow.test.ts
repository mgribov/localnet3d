import { createSocket } from "node:dgram";
import { describe, expect, test } from "vitest";
import type { TrafficFact } from "../../engine/src/facts.ts";
import { FOUR, SIX, ipfix, join, v5, v9 } from "../testing/build-netflow.ts";
import type { Flow } from "../testing/build-netflow.ts";
import { u16, u32 } from "../testing/build-packets.ts";
import { testContract } from "../testing/contract.ts";
import netflow from "./index.ts";
import { Reader } from "./read.ts";
import { Smooth } from "./smooth.ts";
import { Engine } from "../../engine/src/engine.ts";

const NOW = 1_800_000_000_000, BOOT = NOW - 5_000_000, R = "10.0.0.1";
const web: Flow = { from: "10.0.0.5", to: "203.0.113.9", portFrom: 50_000, portTo: 443, transport: 6, bytes: 1000, first: NOW - 20_000, last: NOW - 5000 }, back: Flow = { ...web, from: web.to, to: web.from, portFrom: 443, portTo: 50_000, bytes: 9000 };
const read = (r: Reader, b: Uint8Array, now = NOW, by = R) => r.read(b, by, now) as TrafficFact[];
const short = (l: TrafficFact[]) => l.map((f) => [f.a.address, f.a.port, f.b.address, f.b.port, f.bytesAB, f.bytesBA, f.from - NOW, f.to - NOW, f.protocol, f.transport]);
const WEB = [["10.0.0.5", 50_000, "203.0.113.9", 443, 1000, 0, -20_000, -5000, "TLS", "tcp"], ["10.0.0.5", 50_000, "203.0.113.9", 443, 0, 9000, -20_000, -5000, "TLS", "tcp"]];

describe("the three versions say the same", () => {
  test("5", () => expect(short(read(new Reader("x"), v5([web, back], NOW, BOOT)))).toEqual(WEB));
  test("9", () => expect(short(read(new Reader("x"), v9({ template: true, data: [web, back] }, NOW, BOOT)))).toEqual(WEB));
  test("IPFIX", () => expect(short(read(new Reader("x"), ipfix({ template: true, data: [web, back] }, NOW)))).toEqual(WEB));
  test("IPv6", () => expect(short(read(new Reader("x"), ipfix({ template: true, fields: SIX, data: [{ ...web, from: "2001:db8::5", to: "2001:db8::9" }] }, NOW)))[0]!.slice(0, 3)).toEqual(["2001:db8::5", 50_000, "2001:db8::9"]));
});

/** Version 9 without any times. */
const plain9 = (fields: typeof FOUR, f: Flow, template: boolean) => { const t = join(u16(400), u16(fields.length), ...fields.map(([i, l]) => join(u16(i), u16(l)))), d = join(...fields.map(([, , v]) => v(f))), pad = (4 - (d.length % 4)) % 4; return join(u16(9), u16(1), u32(1), u32(NOW / 1000), u32(1), u32(9), ...(template ? [join(u16(0), u16(4 + t.length), t)] : []), join(u16(400), u16(4 + d.length + pad), d, Array(pad).fill(0))); };

describe("templates", () => {
  test("data that comes before its template waits for it", () => {
    const r = new Reader("x");
    expect(read(r, v9({ data: [web] }, NOW, BOOT))).toEqual([]);
    expect(short(read(r, v9({ template: true }, NOW, BOOT)))).toEqual([WEB[0]]);
  });
  test("belong to one sender and one domain", () => {
    const r = new Reader("x");
    read(r, v9({ template: true }, NOW, BOOT));
    expect([read(r, v9({ data: [web] }, NOW, BOOT, 8)), read(r, v9({ data: [web] }, NOW, BOOT), NOW, "10.0.0.2")]).toEqual([[], []]);
    expect(read(r, v9({ data: [web] }, NOW, BOOT))).toHaveLength(1);
  });
  test("a new one replaces the old one", () => {
    const r = new Reader("x");
    read(r, ipfix({ template: true }, NOW));
    expect(short(read(r, ipfix({ template: true, fields: [...FOUR].reverse(), data: [web] }, NOW)))).toEqual([WEB[0]]);
  });
});

describe("what routers do", () => {
  test("a clock that is wrong is set right", () => expect(short(read(new Reader("x"), v5([{ ...web, first: web.first - 7.2e6, last: web.last - 7.2e6 }], NOW - 7.2e6, BOOT - 7.2e6)))[0]!.slice(6, 8)).toEqual([-20_000, -5000]));
  test("sampled flows are scaled up, by the packet, an option or the settings", () => {
    expect(read(new Reader("x"), v5([web], NOW, BOOT, 100))[0]!.bytesAB).toBe(100_000);
    const r = new Reader("x");
    read(r, v9({ template: true, sampling: 50 }, NOW, BOOT));
    expect(read(r, v9({ data: [web] }, NOW, BOOT))[0]!.bytesAB).toBe(50_000);
    expect(read(new Reader("x", 10), v5([web], NOW, BOOT, 100))[0]!.bytesAB).toBe(10_000);
  });
  test("the same flow, seen going in and coming out, counts once", () => {
    const r = new Reader("x"), out = { ...web, in: 2, out: 3, direction: 1 };
    expect(read(r, v9({ template: true, data: [web, out] }, NOW, BOOT))).toHaveLength(1);
    expect(read(r, v9({ data: [web] }, NOW, BOOT))).toHaveLength(0); // sent again
    expect(read(r, v9({ data: [{ ...web, first: web.last, last: web.last + 5000 }] }, NOW, BOOT))).toHaveLength(1); // it went on
  });
  test("two routers, or two interfaces, that see the same flow", () => {
    const r = new Reader("x"), later = { ...web, first: web.first + 3, last: web.last + 2, in: 5, out: 6 };
    expect(read(r, v5([web], NOW, BOOT))).toHaveLength(1);
    expect([read(r, v5([later], NOW, BOOT)), read(r, v5([later], NOW, BOOT), NOW, "10.0.0.2")]).toEqual([[], []]);
    const next = { ...web, first: web.last + 1, last: web.last + 4000 };
    expect([read(r, v5([{ ...next, in: 5 }], NOW, BOOT)).length, read(r, v5([next], NOW, BOOT)).length]).toEqual([0, 1]);
    expect(read(r, v5([{ ...web, first: NOW + 390_000, last: NOW + 399_000 }], NOW + 400_000, BOOT), NOW + 400_000, "10.0.0.2")).toHaveLength(1); // the first one has been silent for long
  });
  test("both directions in one record", () => {
    const both = [...FOUR.map((f): typeof f => (f[0] === 1 ? [1, 4, () => u32(0)] : f)), [23, 4, () => u32(777)] as (typeof FOUR)[number]];
    expect(read(new Reader("x"), v9({ template: true, fields: both, data: [web] }, NOW, BOOT))[0]).toMatchObject({ a: { port: 50_000 }, bytesAB: 0, bytesBA: 777 });
  });
  test("sampling as so many taken and so many left out, or in the flow itself", () => {
    const fields = [...FOUR, [305, 4, () => u32(1)] as (typeof FOUR)[number], [306, 4, () => u32(999)] as (typeof FOUR)[number]];
    expect(read(new Reader("x"), ipfix({ template: true, fields, data: [web] }, NOW))[0]!.bytesAB).toBe(1_000_000);
    expect(read(new Reader("x"), v9({ template: true, fields: [...FOUR, [34, 4, () => u32(20)]], data: [web] }, NOW, BOOT))[0]!.bytesAB).toBe(20_000);
  });
  test("an uptime that starts over every 49 days", () => {
    const wrap = 4_294_967_296, boot = NOW - 10_000, raw = v5([web], NOW, boot), v = new DataView(raw.buffer); // it started over 10 seconds ago, and the flow began before
    v.setUint32(24 + 24, wrap - 10_000); v.setUint32(24 + 28, 5000);
    expect(short(read(new Reader("x"), raw))[0]!.slice(6, 8)).toEqual([-20_000, -5000]);
  });
  test("flows without times all count", () => {
    const r = new Reader("x");
    let n = 0;
    for (let i = 0; i < 5; i++) n += read(r, plain9(FOUR, web, i === 0), NOW + i * 60_000).length;
    expect(n).toBe(5);
  });
  test("one that only reports what comes out counts, too", () => expect(read(new Reader("x"), v9({ template: true, data: [{ ...web, direction: 1 }] }, NOW, BOOT))).toHaveLength(1));
  test("ICMP has no ports", () => expect(read(new Reader("x"), v5([{ ...web, transport: 1, portFrom: 0, portTo: 2048 }], NOW, BOOT))[0]).toMatchObject({ a: { address: "10.0.0.5" }, transport: "icmp", protocol: "ICMP" }));
  test("times that make no sense become now", () => { const [f] = read(new Reader("x"), v5([{ ...web, first: NOW + 9e8, last: NOW - 9e8 }], NOW, BOOT)); expect(f!.from).toBeLessThanOrEqual(f!.to); expect(f!.to).toBeLessThanOrEqual(NOW); });
});

describe("smooth", () => {
  /** A steady 40 Mbit/s that is reported every so often, and small flows in between. What does the engine show? */
  function shown(every: number, minutes: number): number[] {
    const e = new Engine({ inputs: [{ id: "x", title: "X", staleAfter: 180_000 }], groups: [{ name: "LAN", ranges: ["10.0.0.0/24"], direct: true }], hosts: [] }), smooth = new Smooth("x"), out: number[] = [];
    for (let t = NOW; t < NOW + minutes * 60_000; t += 1000) {
      const s = (t - NOW) / 1000, flows: TrafficFact[] = [], fact = (id: string, from: number, bytes: number): TrafficFact => ({ fact: "traffic", source: "x", at: t, id, from, to: t, a: { address: "10.0.0.5", port: 4000 }, b: { address: id, port: 443 }, protocol: "TLS", transport: "tcp", bytesAB: 0, bytesBA: bytes });
      if (s && s % every === 0) flows.push(fact("203.0.113.1", t - every * 1000, (40e6 / 8) * every));
      if (s % 7 === 0) flows.push(fact("203.0.113.2", t - 2000, 5000));
      smooth.add(flows, t);
      const l = smooth.due(t);
      if (l.length) e.apply(l, t);
      e.tick(t);
      if (s > every * 2 + 60 && s % 5 === 0) out.push(Math.round((Object.values(e.picture().tunnels).find((x) => e.picture().hosts[x.b]!.addresses[0] === "203.0.113.1" || e.picture().hosts[x.a]!.addresses[0] === "203.0.113.1") ?? { rateAB: 0, rateBA: 0 }).rateBA / 1e6) + Math.round((Object.values(e.picture().tunnels).find((x) => e.picture().hosts[x.b]!.addresses[0] === "203.0.113.1" || e.picture().hosts[x.a]!.addresses[0] === "203.0.113.1") ?? { rateAB: 0, rateBA: 0 }).rateAB / 1e6));
    }
    return out;
  }
  test.each([[60, 8], [62, 8], [300, 25]])("reports every %i seconds show a steady speed", (every, minutes) => { const l = shown(every, minutes); expect(l.length).toBeGreaterThan(20); expect(Math.min(...l)).toBeGreaterThanOrEqual(38); expect(Math.max(...l)).toBeLessThanOrEqual(42); });
  test("not a byte is lost or made up, however late or uneven", () => {
    const s = new Smooth("x");
    let seed = 9, inn = 0, out = 0;
    const random = (n: number) => Math.floor(((seed = (seed * 16807) % 2147483647) / 2147483647) * n);
    for (let t = NOW; t < NOW + 900_000; t += 1000) {
      if (t < NOW + 400_000) { const to = t - random(3000), from = to - random(random(4) ? 5000 : 290_000), bytes = 1 + random(1e6); inn += bytes; s.add([{ fact: "traffic", source: "x", at: t, id: `${random(20)}`, from, to, a: { address: "10.0.0.5" }, b: { address: "10.0.0.6" }, protocol: "X", transport: "other", bytesAB: bytes, bytesBA: 0 }], t); }
      for (const f of s.due(t)) { out += f.bytesAB; expect(f.to).toBeLessThanOrEqual(t); expect(f.from).toBeLessThanOrEqual(f.to); }
    }
    expect(Math.abs(out - inn) / inn).toBeLessThan(1e-3);
    expect(s.size).toBe(0);
  });
});

test("nothing a stranger sends does harm", () => {
  let seed = 5;
  const random = (n: number) => Math.floor(((seed = (seed * 16807) % 2147483647) / 2147483647) * n), good = [v5([web, back], NOW, BOOT), v9({ template: true, data: [web, back], sampling: 10 }, NOW, BOOT), ipfix({ template: true, data: [web, back] }, NOW)], r = new Reader("x"), start = performance.now();
  for (let i = 0; i < 60_000; i++) {
    const b = good[i % 3]!.slice(0, random(4) ? undefined : random(150));
    for (let k = 0; k < 4 && b.length; k++) b[random(b.length)] = random(256);
    for (const f of read(r, b, NOW, `10.${random(250)}.${random(250)}.1`)) { expect(Number.isFinite(f.bytesAB + f.bytesBA + f.from + f.to)).toBe(true); expect(f.from).toBeLessThanOrEqual(f.to); }
  }
  // Endless templates, fields without a length, sets that point at themselves.
  for (let i = 0; i < 20_000; i++) read(r, join(u16(9), u16(1), u32(1), u32(1), u32(1), u32(i), u16(0), u16(16), u16(256 + (i % 60_000)), u16(2), u16(1), u16(0), u16(2), u16(0)), NOW, R);
  read(r, join(u16(10), u16(24), u32(1), u32(1), u32(1), u16(300), u16(0), u32(0)), NOW);
  expect(r.size).toBeLessThan(5000);
  expect(performance.now() - start).toBeLessThan(6000);
});

const free = () => new Promise<number>((done) => { const s = createSocket("udp4"); s.bind(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => done(port)); }); });
testContract(netflow, async () => {
  const port = await free(), s = createSocket("udp4"), timer = setInterval(() => { const now = Date.now(); s.send(v5([{ ...web, first: now - 5000, last: now - 1000 }], now, now - 1e6), port, "127.0.0.1"); }, 100);
  setTimeout(() => { clearInterval(timer); s.close(); }, 12_000).unref();
  const taken = createSocket("udp4"), busy = await new Promise<number>((done) => taken.bind(0, "127.0.0.1", () => done(taken.address().port)));
  setTimeout(() => taken.close(), 12_000).unref();
  return { delay: 14_000, good: { port, address: "127.0.0.1", from: [] }, bad: [{ settings: { port: 0 }, field: "port" }, { settings: { port: 2055, from: ["x"] }, field: "from" }, { settings: { port: 2055, sampling: 0 }, field: "sampling" }], broken: { refuses: { port: busy, address: "127.0.0.1", from: [] } } };
});
test("only listed routers count, and the others are named once", async () => {
  const port = await free(), logs: string[] = [], facts: unknown[] = [], stop = AbortSignal.timeout(700), s = createSocket("udp4");
  setTimeout(() => { for (let i = 0; i < 5; i++) s.send(v5([web], NOW, BOOT), port, "127.0.0.1"); }, 200);
  await netflow.create({ port, address: "127.0.0.1", from: ["10.0.0.1"] }, { id: "n", now: Date.now, log: (t) => logs.push(t) }).run((f) => { facts.push(...f); }, stop);
  s.close();
  expect([facts, logs]).toEqual([[], [expect.stringMatching(/127\.0\.0\.1 sends NetFlow, but isn't in the list/)]]);
});

test("a flood of made-up senders is contained", async () => {
  const port = await free(), stop = new AbortController(), logs: string[] = [], seen = new Set<string>(), s = createSocket("udp4");
  const running = netflow.create({ port, address: "127.0.0.1", from: [] }, { id: "n", now: Date.now, log: (t) => logs.push(t) }).run((l) => { for (const f of l) if (f.fact === "traffic") { seen.add(f.a.address); seen.add(f.b.address); } }, stop.signal);
  await new Promise((r) => setTimeout(r, 200));
  for (let i = 0; i < 700; i++) { const now = Date.now(); s.send(v5(Array.from({ length: 30 }, (_, k) => ({ ...web, from: `10.${i % 250}.${i >> 2 & 255}.${k + 1}`, first: now - 1500, last: now - 1000 })), now, now - 1e6), port, "127.0.0.1"); if (i % 20 === 0) await new Promise((r) => setTimeout(r, 5)); }
  await new Promise((r) => setTimeout(r, 11_000));
  stop.abort(); await running; s.close();
  expect(seen.size).toBeGreaterThan(100);
  expect(seen.size).toBeLessThan(3000);
  expect(logs.join()).toMatch(/new addresses/);
}, 15_000);
