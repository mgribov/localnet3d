import { gzipSync } from "node:zlib";
import { describe, expect, test } from "vitest";
import type { TrafficFact } from "../../engine/src/facts.ts";
import { hello, over4, pcap, pcapng, stream, tcp } from "../testing/build-captures.ts";
import type { Shot } from "../testing/build-captures.ts";
import { answer, frame, ip, ip6, join, mac, record, u16, udp, v4 } from "../testing/build-packets.ts";
import type { Raw } from "../lib/packets.ts";
import { Splitter } from "./file.ts";
import { Capture, readCapture } from "./index.ts";
import { appOf, byPorts, full, lookAt } from "../lib/protocols.ts";

const T = 1_800_000_000_000, ME = "10.0.0.5", WEB = "203.0.113.9", M = "00:00:5e:00:53:0a", R = "00:00:5e:00:53:01";
const shots: Shot[] = [0, 1, 2].map((i) => ({ at: T + i * 1000 + 0.25, bytes: over4(ME, WEB, 17, udp(4000, 443, `x${i}`)) }));
const all = async (b: Uint8Array, part = 1000) => { const out: Raw[] = [], notes: string[] = []; for await (const l of readCapture(stream(b, part), (n) => notes.push(n))) out.push(...l.map((r) => ({ ...r, bytes: r.bytes.slice() }))); return { out, notes }; };
const load = (list: Shot[], link = 1) => { const c = new Capture("x"); for (const s of list) c.add({ at: s.at, link, size: s.size ?? s.bytes.length, bytes: s.bytes }); c.settle(); return c; };

describe("files", () => {
  test.each([["pcap", pcap(shots)], ["pcap, the other byte order, nanoseconds", pcap(shots, { big: true, nano: true })], ["pcapng", pcapng(shots)], ["pcapng, the other byte order, nanoseconds", pcapng(shots, { big: true, resolution: 9 })],
    ["gzip", new Uint8Array(gzipSync(pcap(shots)))], ["two sections", join(pcapng(shots.slice(0, 1)), pcapng(shots.slice(1), { big: true }))]])("%s, in parts of any size", async (_, b) => {
    for (const part of [1, 7, 100_000]) {
      const { out, notes } = await all(b, part);
      expect(out.map((r) => [Math.round((r.at - T) * 1000) / 1000, r.link, r.size])).toEqual(shots.map((s) => [Math.round((s.at - T) * 1000) / 1000, 1, s.bytes.length]));
      expect(out[2]!.bytes).toEqual(shots[2]!.bytes);
      expect(notes).toEqual([]);
    }
  });
  test.each([["pcap", pcap(shots)], ["pcapng", pcapng(shots)]])("%s cut anywhere gives what is whole, and says so", (_, b) => {
    for (let n = 0; n < b.length; n++) {
      const s = new Splitter(), got = s.push(b.slice(0, n));
      if (n < 24) { expect(() => s.finish()).toThrow(n ? /isn't a capture/ : /empty/); continue; }
      s.finish();
      expect(got.length).toBeLessThan(3);
      for (const g of got) expect(g.size).toBe(shots[0]!.bytes.length);
    }
  });
  test("a damaged one plays up to the damage", async () => {
    const b = pcap(shots), at = 24 + 16 + shots[0]!.bytes.length + 8;
    b.fill(255, at, at + 4);
    expect(await all(b)).toMatchObject({ out: [{}], notes: [expect.stringMatching(/damaged/)] });
    const ng = pcapng(shots);
    ng.fill(255, ng.length - 60, ng.length - 40);
    expect((await all(ng)).out.length).toBeLessThan(3);
    expect(await all(new Uint8Array(gzipSync(pcap(shots))).slice(0, -12))).toMatchObject({ notes: [expect.stringMatching(/damaged|middle/)] });
  });
  test("damage of any kind never hangs or throws something odd", () => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (const good of [pcap(shots), pcapng(shots)]) for (let i = 0; i < 6000; i++) {
      const b = good.slice();
      for (let k = 0; k < 3; k++) b[24 + Math.floor(random() * (b.length - 24))] = Math.floor(random() * 256);
      const s = new Splitter(), c = new Capture("x");
      for (const r of s.push(b)) c.add(r);
      c.settle();
      if (c.count) c.factsAt(c.end);
    }
  });
  test("something else is refused", async () => { await expect(all(join("<html><body>this is no capture at all</body>"))).rejects.toThrow(/isn't a capture/); await expect(all(new Uint8Array(0))).rejects.toThrow(/empty/); });
  test("cut packets count with their real size", async () => { const { out } = await all(pcapng([{ ...shots[0]!, size: 1400 }])); expect(load([{ at: out[0]!.at, bytes: out[0]!.bytes, size: out[0]!.size }]).bytes).toBe(1400); });
});

describe("what conversations are", () => {
  test("ports, first bytes and names", () => {
    expect([byPorts(17, 5000, 53), byPorts(6, 443, 5000), byPorts(17, 5000, 443), byPorts(6, 5000, 6000), byPorts(1, undefined, undefined)]).toEqual(["DNS", "TLS", "QUIC", "Unknown", "ICMP"]);
    expect(lookAt(hello("www.example.com"))).toEqual({ protocol: "TLS", server: "www.example.com", line: "TLS client hello for www.example.com" });
    expect(lookAt(join("GET /secret?token=1 HTTP/1.1\r\nHost: example.com\r\nCookie: a\r\n\r\n"))).toEqual({ protocol: "HTTP", server: "example.com", line: "HTTP GET to example.com" });
    for (const no of ["bad\u001b[2J name", "10.0.0.5", "localhost"]) expect(lookAt(hello(no)).server).toBeUndefined(); // an address is no name
    expect([appOf("r1.googlevideo.com"), appOf("notyoutube.com"), full("TLS", "api.anthropic.com"), full("SSH", "github.com")]).toEqual(["YouTube", undefined, "TLS.Anthropic", "SSH"]);
    for (let n = 0; n < 120; n++) lookAt(hello("www.example.com").slice(0, n));
  });
});

describe("the index", () => {
  const talk = [{ at: T, bytes: over4("10.0.0.5", "10.0.0.1", 17, udp(5555, 53, join([0, 1, 1, 0], u16(1), u16(0), u16(0), u16(0), [3], "www", [7], "example", [3], "com", [0], u16(1), u16(1))), M) },
    { at: T + 20, bytes: over4("10.0.0.1", ME, 17, udp(53, 5555, join([0, 1, 0x81, 0x80], u16(1), u16(1), u16(0), u16(0), [3], "www", [7], "example", [3], "com", [0], u16(1), u16(1), record("www.example.com", 1, v4(WEB), 1))), R) },
    { at: T + 100, bytes: over4(ME, WEB, 6, tcp(6000, 443, 2), M) }, { at: T + 130, bytes: over4(WEB, ME, 6, tcp(443, 6000, 18), R) }, { at: T + 160, bytes: over4(ME, WEB, 6, tcp(6000, 443, 24, hello("www.example.com")), M) }, { at: T + 5200, bytes: over4(WEB, ME, 6, tcp(443, 6000, 24, "data"), R), size: 1514 }];
  const facts = (c: Capture, t: number) => c.factsAt(t).flatMap((b) => b.facts), traffic = (c: Capture, t: number) => facts(c, t).filter((f): f is TrafficFact => f.fact === "traffic");

  test("conversations with bytes both ways, names, and who opened them", () => {
    const c = load(talk);
    expect(c.talks.map((t) => [t.a, t.portA, t.b, t.portB, t.protocol, t.server, t.opener])).toEqual([[ME, 5555, "10.0.0.1", 53, "DNS", undefined, undefined], [ME, 6000, WEB, 443, "TLS", "www.example.com", "a"]]);
    const sum = traffic(c, c.end).filter((f) => f.id === c.talks[1]!.id).reduce((n, f) => [n[0]! + f.bytesAB, n[1]! + f.bytesBA], [0, 0]);
    expect(sum).toEqual([talk[2]!.bytes.length + talk[4]!.bytes.length, talk[3]!.bytes.length + 1514]);
    expect(facts(c, c.end)).toContainEqual(expect.objectContaining({ fact: "host", address: WEB, name: "www.example.com" }));
    expect(facts(c, T + 10)).not.toContainEqual(expect.objectContaining({ address: WEB }));
    expect(c.packets(T, T + 200, 100).map((p) => p.line)).toEqual(["DNS question: www.example.com A", "DNS answer: www.example.com A, 1 found", "", "", "TLS client hello for www.example.com"]);
  });
  test("every byte up to a moment, and none after it, wherever the moment falls", () => {
    let seed = 3;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647, many: Shot[] = Array.from({ length: 3000 }, () => ({ at: T + random() * 1_500_000, bytes: over4(`10.0.0.${1 + Math.floor(random() * 5)}`, WEB, 17, udp(1000 + Math.floor(random() * 3), 443, "abc")), size: 60 + Math.floor(random() * 1400) }));
    const c = load(many);
    for (const t of [T, T + 1, T + 77_777, T + 600_000, T + 1_234_567, T + 1_500_000]) {
      const recent = new Set(traffic(c, t).map((f) => f.id)), sum = traffic(c, t).reduce((n, f) => n + f.bytesAB + f.bytesBA, 0);
      expect(sum).toBe(many.filter((s) => s.at <= t).reduce((n, s) => n + s.size!, 0));
      expect(traffic(c, t).every((f) => f.to <= t && f.from <= f.to)).toBe(true);
      expect(recent.size).toBeLessThanOrEqual(15);
    }
    expect(c.histogram(100).reduce((a, b) => a + b)).toBe(c.bytes);
  });
  test("the order in the file doesn't matter", () => {
    const c = load(talk), mixed = load([...talk].reverse()), far = load([...Array.from({ length: 500 }, (_, i) => ({ at: T + 10_000 + i, bytes: shots[0]!.bytes })), ...talk]);
    expect(mixed.packets(T, T + 9000, 99).map((p) => p.at)).toEqual(c.packets(T, T + 9000, 99).map((p) => p.at));
    expect(far.packets(0, T * 2, 9999).map((p) => p.at)).toEqual([...talk.map((s) => s.at), ...Array.from({ length: 500 }, (_, i) => T + 10_000 + i)]);
  });
  test("packet by packet, forward and back", () => {
    const c = load(talk), times: number[] = [];
    for (let t = c.begin, i = 0; i < 9; i++) { times.push(t - T); t = c.step(t, 1); }
    expect(times).toEqual([0, 20, 100, 130, 160, 5200, 5200, 5200, 5200]);
    expect([c.step(T + 5200, -1) - T, c.step(T + 50, -1) - T, c.step(T, -1) - T]).toEqual([160, 20, 0]);
    expect(c.around(new Set([1]), T + 150, 2, 1).map((p) => [p.at - T, p.forward, p.flags])).toEqual([[100, true, 2], [130, false, 18], [160, true, 24]]);
  });
  test("other links, IPv6, VLAN, ICMP and ARP", () => {
    const four = ip(ME, WEB, 1, join([8, 0, 0, 0, 0, 1])), arp = frame(0x0806, join(u16(1), u16(0x0800), [6, 4], u16(2), mac(M), v4(ME), mac(R), v4("10.0.0.1")), M);
    for (const [link, bytes] of [[101, four], [228, four], [113, join(u16(0), u16(1), u16(6), mac(M), [0, 0], u16(0x0800), four)], [276, join(u16(0x0800), u16(0), [0, 0, 0, 1], u16(1), [0, 6], mac(M), [0, 0], four)], [1, frame(0x8100, join(u16(7), u16(0x0800), four))]] as const) expect(load([{ at: T, bytes: bytes as Uint8Array }], link as number).talks[0]).toMatchObject({ a: ME, b: WEB, protocol: "ICMP" });
    expect(load([{ at: T, bytes: frame(0x86dd, ip6("fe80::1", "2001:db8::2", 17, udp(1, 53, "x"))) }]).talks[0]).toMatchObject({ a: "fe80::1", b: "2001:db8::2", protocol: "DNS" });
    const c = load([{ at: T, bytes: arp }]);
    expect([c.count, c.talks.length, facts(c, T)[0]]).toEqual([1, 0, expect.objectContaining({ address: ME, mac: M, sure: true })]);
  });
});

describe("strangers and odd files", () => {
  const good = Array.from({ length: 50 }, (_, i) => ({ at: T + i * 100, bytes: over4(ME, WEB, 17, udp(4000, 443, "x"), M) }));
  test("no packet can stop the reading, on any port", () => {
    let seed = 11;
    const random = (n: number) => Math.floor(((seed = (seed * 16807) % 2147483647) / 2147483647) * n), ports = [53, 67, 68, 80, 137, 138, 443, 1900, 3702, 5353, 5355];
    const c = load(good);
    for (const port of ports) for (let n = 0; n < 1500; n++) {
      const body = Uint8Array.from({ length: random(60) }, () => random(256)), from = random(2) ? port : 5000, to = from === port ? 5000 : port;
      const whole = random(2) ? over4(ME, WEB, random(2) ? 17 : 6, random(2) ? udp(from, to, body) : tcp(from, to, random(64), body)) : frame(0x86dd, ip6("2001:db8::1", "2001:db8::2", 17, udp(from, to, body)));
      c.add({ at: T + 9000, link: 1, size: 100, bytes: whole.slice(0, whole.length - random(30)) });
    }
    expect(c.count).toBe(50 + ports.length * 1500);
    c.factsAt(c.end);
  });
  test("impossible times are left out, and a single wrong clock doesn't stretch the timeline", () => {
    const c = load([{ at: 5000, bytes: good[0]!.bytes }, ...good, { at: 1e22, bytes: good[0]!.bytes }, { at: -5, bytes: good[0]!.bytes }]);
    expect([c.begin, c.end]).toEqual([T, T + 4900]);
    expect(c.note).toMatch(/3 packets/);
    expect(load([{ at: T, bytes: good[0]!.bytes }, { at: T + 9e8, bytes: good[0]!.bytes }]).end).toBe(T + 9e8); // two packets far apart are a capture too
  });
  test("a day backwards is read as quickly as forwards, and gives the same", () => {
    const day = Array.from({ length: 20_000 }, (_, i) => ({ at: T + i * 4320, bytes: over4(ME, WEB, 17, udp(4000 + (i % 3), 443, "x")) })), start = performance.now(), back = load([...day].reverse()), took = performance.now() - start, c = load(day);
    expect(took).toBeLessThan(1500);
    const sum = (x: Capture, t: number) => x.factsAt(t).flatMap((b) => b.facts).reduce((n, f) => n + (f.fact === "traffic" ? f.bytesAB + f.bytesBA : 0), 0);
    for (const t of [T + 1e6, T + 5e7]) expect(sum(back, t)).toBe(sum(c, t));
  });
  test("a huge block in small parts is read quickly", () => {
    const b = pcapng(shots), big = new Uint8Array(40_000_012), v = new DataView(big.buffer);
    v.setUint32(0, 0xbad, true); v.setUint32(4, big.length, true); v.setUint32(big.length - 4, big.length, true);
    const s = new Splitter(), all = join(b.slice(0, 28)), start = performance.now();
    s.push(all);
    for (let i = 0; i < big.length; i += 65_536) s.push(big.subarray(i, i + 65_536));
    let n = 0;
    n += s.push(b.slice(28)).length;
    expect(n).toBe(3);
    expect(performance.now() - start).toBeLessThan(1000);
  });
  test("what unpacks to more than allowed is refused", async () => {
    const z = new Uint8Array(gzipSync(join(pcap(shots), new Uint8Array(3_000_000))));
    await expect((async () => { for await (const _ of readCapture(stream(z, 5000), undefined, undefined, 1_000_000)); })()).rejects.toThrow(/unpacks to more/);
  });
  test("more conversations than can be shown are left out, and told", () => {
    const c = new Capture("x", { talks: 100, hosts: 50 });
    for (let i = 0; i < 300; i++) c.add({ at: T + i, link: 1, size: 60, bytes: over4(ME, WEB, 17, udp(1000 + i, 443, "x")) });
    c.settle();
    expect([c.count, c.talks.length]).toEqual([300, 100]);
    expect(c.note).toMatch(/more than 100 conversations/);
  });
  test("an internet host keeps its name while somebody talks to it, and a service that answered once stays", () => {
    const c = load([{ at: T, bytes: over4(ME, WEB, 6, tcp(6000, 443, 24, hello("www.example.com")), M) }, ...Array.from({ length: 800 }, (_, i) => ({ at: T + 1000 + i * 1000, bytes: over4(ME, WEB, 6, tcp(6000, 443, 24), M) })),
      { at: T + 2000, bytes: over4("10.0.0.6", "10.0.0.7", 6, tcp(1, 8111, 2)) }, { at: T + 4000, bytes: over4("10.0.0.6", "10.0.0.7", 6, tcp(2, 8111, 2)) }, { at: T + 4001, bytes: over4("10.0.0.7", "10.0.0.6", 6, tcp(8111, 2, 18)) }].sort((a, b) => a.at - b.at)), f = c.factsAt(T + 790_000).flatMap((b) => b.facts);
    expect(f).toContainEqual(expect.objectContaining({ fact: "host", address: WEB, name: "www.example.com" }));
    expect(f).toContainEqual(expect.objectContaining({ fact: "traffic", b: { address: "10.0.0.7", port: 8111 }, bytesAB: 1, bytesBA: 1 }));
  });
  test("a server at home isn't renamed after the sites on it", () => {
    const ask = (name: string, at: number) => ({ at, bytes: over4(ME, "10.0.0.8", 6, tcp(6000 + at % 97, 443, 24, hello(name)), M) });
    const c = load([ask("photos.example.com", T), ask("wiki.example.com", T + 50)]);
    expect(c.factsAt(c.end)[0]!.facts.find((f) => f.fact === "host" && f.address === "10.0.0.8")).not.toHaveProperty("name");
  });
});

describe("who has which hardware address", () => {
  const six = (from: string, to: string, by: string, ttl = 255) => { const b = frame(0x86dd, ip6(from, to, 17, udp(443, 5000, "x")), by); b[14 + 7] = ttl; return b; };
  const macs = (c: Capture) => Object.fromEntries(c.everyone().map((f) => (f.fact === "host" ? [f.address, f.mac] : [])));
  test("the router's isn't that of the internet hosts behind it, also with IPv6 only", () => {
    const c = load([{ at: T, bytes: six("2606:4700::1", "2001:db8:1::5", R, 57) }, { at: T + 1, bytes: six("2a00:1450::9", "2001:db8:1::5", R, 113) }, { at: T + 2, bytes: six("2001:db8:1::5", "2606:4700::1", M, 64) }, { at: T + 3, bytes: six("fe80::1", "2001:db8:1::5", R, 255) }]);
    expect(macs(c)).toEqual({ "2606:4700::1": undefined, "2a00:1450::9": undefined, "2001:db8:1::5": M, "fe80::1": R });
  });
  test("nor that of another network behind it", () => {
    const c = load([1, 2, 3].map((n) => ({ at: T + n, bytes: over4(`10.9.0.${n}`, ME, 17, udp(1, 2, "x"), R) })).concat([{ at: T + 9, bytes: frame(0x0806, join(u16(1), u16(0x0800), [6, 4], u16(2), mac(R), v4("10.0.0.1"), mac(M), v4(ME)), R) }]));
    expect(macs(c)).toMatchObject({ "10.0.0.1": R, "10.9.0.1": undefined, "10.9.0.2": undefined });
  });
  test("one answer for the whole recording, also when it changes hands", () => {
    const c = load([{ at: T, bytes: over4(ME, WEB, 17, udp(1, 2, "x"), M) }, { at: T + 60_000, bytes: over4(ME, WEB, 17, udp(1, 2, "x"), "00:00:5e:00:53:0c") }]);
    for (const t of [T, T + 60_000]) expect(c.factsAt(t)[0]!.facts.find((f) => f.fact === "host" && f.address === ME)).toMatchObject({ mac: M });
  });
});
