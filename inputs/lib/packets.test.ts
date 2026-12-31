import { expect, test } from "vitest";
import { A, ALL, frame, ip, ip6, join, mac, raw, u16, u32, udp } from "../testing/build-packets.ts";
import { decode, readPcap, v6Text } from "./packets.ts";
import type { Raw } from "./packets.ts";

const hello = udp(1000, 2000, "hello"), plain = ip("10.0.0.5", "10.0.0.255", 17, hello);
const wanted = { from: "10.0.0.5", to: "10.0.0.255", transport: 17, portFrom: 1000, portTo: 2000 };
const says = (r: Raw) => { const p = decode(r); return p && Buffer.from(p.payload).toString(); };

test("Ethernet, with and without VLAN", () => {
  expect(decode(raw(frame(0x0800, plain)))).toMatchObject({ ...wanted, macFrom: A, macTo: ALL, type: 0x0800 });
  expect(decode(raw(frame(0x8100, join(u16(0x2005), u16(0x0800), plain))))).toMatchObject({ ...wanted, vlan: 5 });
  expect(says(raw(join(frame(0x0800, plain), [0, 0, 0, 0])))).toBe("hello"); // padding is left out
});

test("other links: Linux cooked, raw IP, loopback", () => {
  for (const r of [raw(join([0, 1, 0, 1, 0, 6], mac(A), [0, 0], u16(0x0800), plain), 113), raw(join(u16(0x0800), Array(8).fill(0), [1, 6], mac(A), [0, 0], plain), 276), raw(plain, 101), raw(join([2, 0, 0, 0], plain), 0)]) expect(decode(r)).toMatchObject(wanted);
  expect(decode(raw(plain, 999))).toBeUndefined();
});

test("IPv4 options, and a later fragment without ports", () => {
  expect(says(raw(frame(0x0800, ip("10.0.0.5", "10.0.0.255", 17, hello, [1, 1, 1, 0]))))).toBe("hello");
  const later = decode(raw(frame(0x0800, ip("10.0.0.5", "10.0.0.255", 17, hello, [], 100))))!;
  expect(later).toMatchObject({ from: "10.0.0.5", transport: 17 });
  expect(later.portFrom).toBeUndefined();
});

test("IPv6 with extension headers", () => {
  const hop = join([17, 0, 5, 2, 0, 0, 1, 0], hello);
  expect(decode(raw(frame(0x86dd, ip6("fe80::1", "ff02::fb", 0, hop))))).toMatchObject({ from: "fe80::1", to: "ff02::fb", transport: 17, portTo: 2000 });
  expect(v6Text(Uint8Array.from([0x20, 1, 0xd, 0xb8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]))).toBe("2001:db8::1");
  expect(v6Text(new Uint8Array(16))).toBe("::");
});

test("cut short anywhere, a packet is read or left out, but never an error", () => {
  for (const full of [frame(0x0800, plain), frame(0x8100, join(u16(5), u16(0x0800), plain)), frame(0x86dd, ip6("fe80::1", "ff02::fb", 0, join([17, 0, 5, 2, 0, 0, 1, 0], hello)))])
    for (let n = 0; n <= full.length; n++) for (const link of [1, 113, 276, 101, 0]) decode(raw(full.slice(0, n), link));
});

const file = (little: boolean, nano: boolean, ...packets: Uint8Array[]) => {
  const n32 = (n: number) => (little ? u32(n).reverse() : u32(n)), n16 = (n: number) => (little ? u16(n).reverse() : u16(n));
  return join(n32(nano ? 0xa1b23c4d : 0xa1b2c3d4), n16(2), n16(4), n32(0), n32(0), n32(65535), n32(1), ...packets.map((p) => join(n32(1700000000), n32(nano ? 500_000_000 : 500_000), n32(p.length), n32(p.length + 7), p)));
};
async function read(bytes: Uint8Array, step: number): Promise<Raw[]> {
  const out: Raw[] = [];
  for await (const r of readPcap((async function* () { for (let i = 0; i < bytes.length; i += step) yield bytes.slice(i, i + step); })())) out.push(r);
  return out;
}
test("captures in both byte orders and both clocks, in pieces of any size", async () => {
  for (const [l, n] of [[true, false], [false, false], [true, true], [false, true]] as const) for (const step of [1, 7, 1000]) {
    const got = await read(file(l, n, frame(0x0800, plain), frame(0x0800, plain)), step);
    expect(got.map((r) => [r.at, r.link, r.size - r.bytes.length])).toEqual([[1700000000500, 1, 7], [1700000000500, 1, 7]]);
  }
  await expect(read(join("GIF89a", Array(40).fill(0)), 9)).rejects.toThrow(/isn't a capture/);
});
