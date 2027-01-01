import { describe, expect, test } from "vitest";
import { A, answer, dnsName, frame, ip6, join, mac, raw, record, said, txt, u16, u32, v4, v6 } from "../testing/build-packets.ts";
import { decode } from "../lib/packets.ts";
import type { Packet } from "../lib/packets.ts";
import { random } from "../demo/network.ts";
import { heard } from "./heard/index.ts";

const B = "00:00:5e:00:53:0b", ME = "10.0.0.5", GROUP = "224.0.0.251";
const arp = (op: number, m: string, a: string, sender = m) => decode(raw(frame(0x0806, join(u16(1), u16(0x0800), [6, 4], u16(op), mac(m), v4(a), mac("00:00:00:00:00:00"), v4("10.0.0.9")), sender)))!;
const dhcp = (op: number, options: (number | number[] | string)[][], { own = "0.0.0.0", given = "0.0.0.0" } = {}) =>
  join([op, 1, 6, 0], u32(7), [0, 0, 0, 0], v4(own), v4(given), v4("0.0.0.0"), v4("0.0.0.0"), mac(A), Array(10 + 64 + 128).fill(0), u32(0x63825363), ...options.map(([k, v]) => { const b = join(v as number[]); return join([k as number, b.length], b); }), [255]);
const bonjour = (...r: Uint8Array[]) => said(ME, GROUP, 5353, 5353, answer(...r));
const nb = (name: string, use: number) => [32, ...[...name.padEnd(15, " ")].map((c) => c.charCodeAt(0)).concat(use).flatMap((x) => [65 + (x >> 4), 65 + (x & 15)]), 0];
const icmp6 = (type: number, body: Uint8Array, from = "fe80::5") => decode(raw(frame(0x86dd, ip6(from, "ff02::1", 58, join([type, 0, 0, 0], body)))))!;
const lldp = join([2, 7, 4], mac(B), [4, 2, 5, 49], u16((5 << 9) | 6), "switch", u16((6 << 9) | 5), "SW-8G", u16((7 << 9) | 4), u16(4), u16(4), [0, 0]);
const hello = '<s:Envelope><s:Body><d:Hello><d:Types>wsdp:Device pub:Computer</d:Types><d:XAddrs>http://10.0.0.5:5357/x</d:XAddrs></d:Hello></s:Body></s:Envelope>';

const SAMPLES: Record<string, Packet> = {
  arp: arp(1, A, ME), "arp probe": arp(1, A, "0.0.0.0"), "arp for others": arp(2, B, ME, A),
  "dhcp windows": said("0.0.0.0", "255.255.255.255", 68, 67, dhcp(1, [[53, [3]], [50, v4(ME)], [12, "DESK-PC"], [60, "MSFT 5.0"], [55, [1, 3, 6, 15, 31, 33, 43, 44, 46, 47, 119, 121, 249, 252]]])),
  "dhcp apple": said("0.0.0.0", "255.255.255.255", 68, 67, dhcp(1, [[53, [1]], [12, "Annas-iPhone"], [55, [1, 121, 3, 6, 15, 108, 114, 119, 252]]])),
  "dhcp agrees": said("10.0.0.2", "255.255.255.255", 67, 68, dhcp(2, [[53, [5]], [54, v4("10.0.0.2")], [3, v4("10.0.0.1")]], { given: ME }), B),
  printer: bonjour(record("_ipp._tcp.local", 12, dnsName("Office._ipp._tcp.local"), 1), record("Office._ipp._tcp.local", 33, join([0, 0, 0, 0], u16(631), dnsName("office.local"))), record("Office._ipp._tcp.local", 16, txt("ty=EPSON ET-1 Series", "rp=x")), record("office.local", 1, v4(ME))),
  speaker: bonjour(record("_googlecast._tcp.local", 12, dnsName("x._googlecast._tcp.local"), 1), record("x._googlecast._tcp.local", 16, txt("md=Nest Mini", "fn=Kitchen speaker")), record("abc.local", 1, v4(ME))),
  mac: bonjour(record("Mac-mini._device-info._tcp.local", 16, txt("model=Macmini9,1")), record("Mac-mini.local", 28, v6("fe80::5")), record("Mac-mini.local", 1, v4(ME))),
  tv: bonjour(record("TV._airplay._tcp.local", 16, txt("model=TV-1", "manufacturer=TV maker")), record("tv.local", 1, v4(ME))),
  matter: bonjour(record("_matter._tcp.local", 12, dnsName("0123456789ABCDEF-00000000000000A1._matter._tcp.local"), 1), record("0123456789ABCDEF-00000000000000A1._matter._tcp.local", 33, join([0, 0, 0, 0], u16(5540), dnsName("plug.local"))), record("plug.local", 1, v4(ME))),
  repeater: bonjour(record("_ipp._tcp.local", 12, dnsName("Office._ipp._tcp.local"), 1), record("office.local", 1, v4("10.0.0.77"))),
  "mdns question": said(ME, GROUP, 5353, 5353, join([0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0], dnsName("_ipp._tcp.local"), u16(12), u16(1))),
  roku: said(ME, "239.255.255.250", 1900, 1900, "NOTIFY * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nNT: roku:ecp\r\nSERVER: Roku/9 UPnP/1.0\r\nLOCATION: http://10.0.0.5:8060/\r\n\r\n"),
  "ssdp elsewhere": said(ME, "239.255.255.250", 1900, 1900, "NOTIFY * HTTP/1.1\r\nNT: urn:schemas-upnp-org:device:InternetGatewayDevice:1\r\nLOCATION: http://192.0.2.1/evil\r\n\r\n"),
  "netbios claim": said(ME, "10.0.0.255", 137, 137, join([0, 1], u16(0x2910), u16(1), [0, 0, 0, 0], u16(1), nb("DESK-PC", 0), u16(32), u16(1), [0xc0, 12], u16(32), u16(1), u32(300), u16(6), u16(0), v4(ME))),
  "netbios question": said(ME, "10.0.0.255", 137, 137, join([0, 1], u16(0x0110), u16(1), [0, 0, 0, 0, 0, 0], nb("SOMEONE-ELSE", 0), u16(32), u16(1))),
  "netbios message": said(ME, "10.0.0.255", 138, 138, join([17, 2, 0, 1], v4(ME), u16(138), u16(100), u16(0), nb("DESK-PC", 0), nb("WORKGROUP", 0x1e))),
  windows: said(ME, "239.255.255.250", 3702, 3702, hello),
  lldp: decode(raw(frame(0x88cc, lldp, B, "01:80:c2:00:00:0e")))!,
  "spanning tree": decode(raw(join(mac("01:80:c2:00:00:00"), mac(B), u16(38), [0x42, 0x42, 3, 0, 0, 0, 0, 0, 0x80, 0], mac(A), u32(0), [0x80, 0], mac(B), [0x80, 1], Array(10).fill(0))))!,
  "ipv6 is mine": icmp6(136, join([0x20, 0, 0, 0], v6("2001:db8::5"), [2, 1], mac(A)), "2001:db8::5"),
  "ipv6 router": icmp6(134, join([64, 0, 0, 0], Array(8).fill(0))),
};
const say = (name: string) => heard(SAMPLES[name]!);

describe("each protocol", () => {
  test("ARP", () => {
    expect(say("arp")).toEqual([{ mac: A, address: ME, from: "ARP", weight: 5 }]);
    expect(say("arp probe")).toEqual([{ mac: A, from: "ARP", weight: 5 }]);
    expect(say("arp for others")).toEqual([]);
  });
  test("DHCP", () => {
    expect(say("dhcp windows")).toEqual([expect.objectContaining({ mac: A, address: ME, name: "DESK-PC", os: "Windows", kind: "computer" })]);
    expect(say("dhcp apple")[0]).toMatchObject({ name: "Annas-iPhone", os: "an Apple system" });
    expect(say("dhcp agrees")).toEqual([expect.objectContaining({ mac: A, address: ME }), expect.objectContaining({ mac: B, address: "10.0.0.2", service: expect.stringMatching(/DHCP/) }), expect.objectContaining({ address: "10.0.0.1", kind: "router" })]);
  });
  test("Bonjour", () => {
    expect(say("printer")).toEqual(expect.arrayContaining([expect.objectContaining({ mac: A, address: ME, name: "office" }), expect.objectContaining({ kind: "printer", service: "offers printing" }), expect.objectContaining({ model: "EPSON ET-1 Series" })]));
    expect(say("speaker")).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "media", model: "Nest Mini" }), expect.objectContaining({ name: "Kitchen speaker" })]));
    expect(say("mac")).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "computer", model: "Macmini9,1" }), expect.objectContaining({ name: "Mac-mini" })]));
    expect(say("matter")).toEqual(expect.arrayContaining([expect.objectContaining({ alias: "matter:0123456789abcdef-00000000000000a1", address: ME }), expect.objectContaining({ service: "is a Matter device" })]));
    expect(say("tv")).toContainEqual(expect.objectContaining({ kind: "media" }));
    expect(say("mac").some((h) => h.kind === "media")).toBe(false);
    expect(say("repeater")).toEqual([{ mac: A, address: ME, from: "Bonjour", weight: 1 }]);
    expect(say("mdns question")).toEqual([{ mac: A, address: ME, from: "Bonjour", weight: 1 }]);
  });
  test("UPnP, and a description is only followed on the device itself", () => {
    expect(say("roku")).toEqual([expect.objectContaining({ kind: "media", service: "is a Roku", location: "http://10.0.0.5:8060/" })]);
    expect(say("ssdp elsewhere")[0]).not.toHaveProperty("location");
  });
  test("Windows", () => {
    for (const s of ["netbios claim", "netbios message"]) expect(say(s)).toEqual([expect.objectContaining({ name: "DESK-PC", kind: "computer" })]);
    expect(say("netbios question")).toEqual([{ mac: A, address: ME, from: "NetBIOS", weight: 1 }]);
    expect(say("windows")).toEqual([expect.objectContaining({ kind: "computer", service: "is a Windows computer" })]);
  });
  test("switches", () => {
    expect(say("lldp")).toEqual([expect.objectContaining({ mac: B, name: "switch", model: "SW-8G", kind: "network" })]);
    expect(say("spanning tree")).toEqual([expect.objectContaining({ mac: B, kind: "network" })]);
    const tree = (from: string, bridge: string) => heard(decode(raw(join(mac("01:80:c2:00:00:00"), mac(from), u16(38), [0x42, 0x42, 3, 0, 0, 0, 0, 0, 0x80, 0], mac(bridge), u32(0), [0x80, 0], mac(bridge), [0x80, 7], Array(10).fill(0))))!)[0];
    expect(tree("00:00:5e:00:53:21", "00:00:5e:00:53:20")).toMatchObject({ mac: "00:00:5e:00:53:20", also: "00:00:5e:00:53:21" });
    expect(tree("02:00:5e:00:53:21", "00:00:5e:00:53:20")).not.toHaveProperty("also"); // it only says so
  });
  test("IPv6", () => {
    expect(say("ipv6 is mine")).toEqual([expect.objectContaining({ mac: A, address: "2001:db8::5" })]);
    expect(say("ipv6 router")).toEqual([expect.objectContaining({ mac: A, address: "fe80::5", kind: "router" })]);
  });
  test("anything else says that its sender exists", () => {
    expect(heard(said(ME, "255.255.255.255", 5000, 5001, "?"))).toEqual([{ mac: A, address: ME, from: "a broadcast", weight: 1 }]);
  });
});

test("names that point at themselves, and names without end", () => {
  const loop = join([0, 0, 0x84, 0, 0, 0, 0, 1, 0, 0, 0, 0], [0xc0, 12], u16(12), u16(1), u32(1), u16(2), [0xc0, 12]);
  expect(heard(said(ME, GROUP, 5353, 5353, loop))).toHaveLength(1);
  const long = join([0, 0, 0x84, 0, 0, 0, 0, 1, 0, 0, 0, 0], ...Array.from({ length: 10 }, () => join([63], "a".repeat(63))), [0]);
  expect(heard(said(ME, GROUP, 5353, 5353, long))).toHaveLength(1);
});

test("200,000 damaged packets: no error, no endless loop, no huge answer", () => {
  const r = random("damage"), all = Object.values(SAMPLES), start = performance.now();
  for (let i = 0; i < 200_000; i++) {
    const p = all[i % all.length]!, b = p.payload.slice(0, r() < 0.3 ? Math.floor(r() * p.payload.length) : undefined);
    for (let n = 1 + Math.floor(r() * 4); n > 0 && b.length; n--) b[Math.floor(r() * b.length)] = Math.floor(r() * 256);
    const hints = heard({ ...p, payload: b });
    if (hints.length > 400) throw new Error(`${hints.length} hints`);
  }
  expect(performance.now() - start).toBeLessThan(20_000);
}, 25_000);
