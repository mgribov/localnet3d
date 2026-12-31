import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join as path } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { Fact, TrafficFact } from "../../engine/src/facts.ts";
import { Meter } from "../lib/meter.ts";
import { hello, over4, pcap, tcp } from "../testing/build-captures.ts";
import { answer, frame, ip6, join, record, u16, udp, v4, v6 } from "../testing/build-packets.ts";
import { testContract } from "../testing/contract.ts";
import listen, { missedIn } from "./index.ts";

const T = 1_800_000_000_000, ME = "10.0.0.5", WEB = "203.0.113.9", M = "00:00:5e:00:53:0a", R = "00:00:5e:00:53:01";
const add = (m: Meter, bytes: Uint8Array, at = T, size = bytes.length) => m.add({ at, link: 1, size, bytes }), traffic = (l: Fact[]) => l.filter((f): f is TrafficFact => f.fact === "traffic");

describe("the meter", () => {
  test("adds up both ways, and starts over", () => {
    const m = new Meter("x");
    add(m, over4(ME, WEB, 6, tcp(6000, 443, 2), M), T, 74); add(m, over4(WEB, ME, 6, tcp(443, 6000, 18), R), T, 74);
    add(m, over4(ME, WEB, 6, tcp(6000, 443, 24, hello("www.youtube.com")), M), T, 500); add(m, over4(WEB, ME, 6, tcp(443, 6000, 24), R), T, 1514);
    const f = m.flush(T, T + 5000);
    expect(traffic(f)).toEqual([{ fact: "traffic", source: "x", at: T + 5000, id: expect.any(String), from: T, to: T + 5000, a: { address: ME, port: 6000 }, b: { address: WEB, port: 443 }, opener: "a", protocol: "TLS.YouTube", transport: "tcp", bytesAB: 574, bytesBA: 1588 }]);
    expect(f).toContainEqual({ fact: "host", source: "x", at: T + 5000, address: ME, mac: M });
    expect(f).toContainEqual({ fact: "host", source: "x", at: T + 5000, address: WEB, name: "www.youtube.com" });
    expect(m.flush(T + 5000, T + 10_000)).toEqual([]);
  });
  test("names from DNS, for whoever is spoken to later", () => {
    const m = new Meter("x");
    add(m, over4("10.0.0.1", ME, 17, udp(53, 5555, answerFor("cdn.example.com"))));
    m.flush(T, T + 5000);
    add(m, over4(ME, WEB, 17, udp(4000, 443, "x")), T + 700_000);
    expect(m.flush(T + 700_000, T + 705_000)).toContainEqual(expect.objectContaining({ address: WEB, name: "cdn.example.com" }));
  });
  test("knows whether it sees others", () => {
    const m = new Meter("x", [M]);
    add(m, over4(ME, WEB, 17, udp(1, 2, "x"), M)); add(m, frame(0x86dd, ip6("fe80::1", "ff02::1", 17, udp(1, 2, "x")), R));
    expect(m.foreign).toBe(0);
    const other = over4("10.0.0.8", "10.0.0.9", 17, udp(1, 2, "x"), "00:00:5e:00:53:08");
    other.set([0, 0, 0x5e, 0, 0x53, 9]);
    add(m, other);
    expect(m.foreign).toBe(1);
  });
  test("a hardware address is only told of hosts here, and never of the router's with an internet address", () => {
    const m = new Meter("x"), six = (from: string, to: string, by: string, body = udp(443, 5000, "x"), next = 17) => frame(0x86dd, ip6(from, to, next, body), by);
    add(m, six("2606:4700::1", "2001:db8:1::5", R)); add(m, six("2001:db8:1::5", "2606:4700::1", M)); add(m, six("fe80::5", "ff02::1", M)); add(m, six("fd00::7", "2606:4700::1", "00:00:5e:00:53:07"));
    const told = () => m.flush(T, T + 70_000).filter((f) => f.fact === "host" && f.mac).map((f) => (f.fact === "host" ? [f.address, f.mac] : []));
    expect(told()).toEqual([["fe80::5", M], ["fd00::7", "00:00:5e:00:53:07"]]);
    // A neighbor that says "this is me", without a router in between, is here.
    add(m, six("2001:db8:1::5", "fe80::1", M, join([136, 0, 0, 0, 0x60, 0, 0, 0], v6("2001:db8:1::5")), 58)); add(m, six("2001:db8:1::5", "2606:4700::1", M));
    expect(m.flush(T + 70_000, T + 140_000)).toContainEqual(expect.objectContaining({ fact: "host", address: "2001:db8:1::5", mac: M }));
  });
  test("invented hosts don't fill the picture, and it says so", () => {
    const m = new Meter("x");
    for (let i = 0; i < 30_000; i++) add(m, over4(`10.${i >> 16}.${(i >> 8) & 255}.${i & 255}`, "10.200.0.1", 17, udp(1, 443, "x")), T + i);
    const hosts = new Set(traffic(m.flush(T, T + 30_000)).map((f) => f.a.address));
    expect(hosts.size).toBeLessThan(3000);
    expect(m.refused).toBeGreaterThan(20_000);
    add(m, over4("10.0.0.1", "10.200.0.1", 17, udp(9, 443, "x")), T + 31_000); // whoever was there before still counts
    expect(traffic(m.flush(T + 30_000, T + 35_000))).toHaveLength(1);
  });
  test("after a port scan, others count again at once", () => {
    const m = new Meter("x");
    for (let i = 0; i < 260_000; i++) add(m, over4("10.0.0.8", "10.0.0.9", 6, tcp(1 + (i % 60_000), 1 + Math.floor(i / 5), 2)), T);
    m.flush(T, T + 5000); m.flush(T + 40_000, T + 45_000);
    add(m, over4(ME, WEB, 17, udp(5, 443, "x")), T + 46_000);
    expect(traffic(m.flush(T + 45_000, T + 50_000))).toHaveLength(1);
  });
  test("rubbish, floods and long times stay harmless", () => {
    const m = new Meter("x"), start = performance.now();
    let seed = 3;
    const random = (n: number) => Math.floor(((seed = (seed * 16807) % 2147483647) / 2147483647) * n);
    for (let i = 0; i < 30_000; i++) { const b = over4(ME, WEB, random(2) ? 6 : 17, random(2) ? tcp(6000, [53, 80, 443][random(3)]!, 24, "GET / HTTP/1.1") : udp(53, 5000, "xxxxxxxxxxxxxxxxxxxx")).slice(0, random(90)); if (b.length) b[random(b.length)] = random(256); add(m, b, T + i); }
    for (let i = 0; i < 250_000; i++) add(m, over4(`10.${i >> 16}.${(i >> 8) & 255}.${i & 255}`, WEB, 17, udp(1, 443, "x")), T + 100_000);
    expect(m.flush(T, T + 105_000).length).toBeLessThan(150_000);
    m.flush(T, T + 3_600_000);
    expect(performance.now() - start).toBeLessThan(6000);
  }, 10_000);
});
const answerFor = (name: string) => { const q = join(...name.split(".").map((l) => join([l.length], l)), [0], u16(1), u16(1)), a = answer(record(name, 1, v4(WEB), 1)); return join([0, 1, 0x81, 0x80], u16(1), u16(1), [0, 0, 0, 0], q, a.slice(12)); };

/** Stand-ins for tcpdump, found first in the PATH. */
const before = process.env.PATH;
beforeAll(async () => {
  const dir = await mkdtemp(path(tmpdir(), "listen-")), b = Buffer.from(pcap(Array.from({ length: 20 }, (_, i) => ({ at: T + i, bytes: over4(ME, WEB, 17, udp(4000, 443, "x"), M) })))).toString("base64");
  await writeFile(path(dir, "tcpdump"), `#!/bin/bash
case "$2" in
  denied) echo "tcpdump: denied: You don't have permission to capture on that device" >&2; exit 1 ;;
  odd) echo '<html> this is no capture at all' ;;
  *) trap 'echo "20 packets captured, 30 packets received by filter, 500 packets dropped by kernel" >&2' USR1; echo ${b} | base64 -d; while :; do sleep 0.2; done ;;
esac
`);
  await chmod(path(dir, "tcpdump"), 0o755);
  process.env.PATH = `${dir}:${before}`;
});
afterAll(() => { process.env.PATH = before; });

testContract(listen, () => ({
  good: { interface: "eth0", look: 300 }, bad: [{ settings: {}, field: "interface" }, { settings: { interface: "a;b" }, field: "interface" }, { settings: { interface: "eth0", look: 1 }, field: "look" }],
  broken: { refuses: { interface: "denied", look: 300 }, nonsense: { interface: "odd", look: 300 } },
}));

test("missed packets are all counted", () => { expect(missedIn("10 packets captured\n813 packets received by filter\n800 packets dropped by kernel\n3 packets dropped by interface\n")).toBe(803); expect(missedIn("5 packets dropped by kernel\n9 packets dropped by kernel\n")).toBe(9); expect(missedIn("listening")).toBeUndefined(); });
