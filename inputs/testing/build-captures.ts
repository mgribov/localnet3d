/** Makes capture files by hand, for tests. */
import type { Part } from "./build-packets.ts";
import { frame, ip, join, u16, u32 } from "./build-packets.ts";

export interface Shot { at: number; bytes: Uint8Array; /** as it was on the wire, if it was cut */ size?: number }
const le16 = (n: number) => [n & 255, (n >> 8) & 255], le32 = (n: number) => [...le16(n % 65536), ...le16(Math.floor(n / 65536) % 65536)];

export function pcap(shots: Shot[], { link = 1, nano = false, big = false } = {}): Uint8Array {
  const n4 = big ? u32 : le32, n2 = big ? u16 : le16, units = nano ? 1e6 : 1e3;
  return join(n4(nano ? 0xa1b23c4d : 0xa1b2c3d4), n2(2), n2(4), n4(0), n4(0), n4(65535), n4(link), ...shots.map((s) => join(n4(Math.floor(s.at / 1000)), n4(Math.round((s.at % 1000) * units)), n4(s.bytes.length), n4(s.size ?? s.bytes.length), s.bytes)));
}
const pad = (b: Uint8Array) => join(b, Array((4 - (b.length % 4)) % 4).fill(0));
export const block = (type: number, body: Uint8Array, big = false) => { const n4 = big ? u32 : le32, b = pad(body); return join(n4(type), n4(b.length + 12), b, n4(b.length + 12)); };
/** One section with one port. `resolution` is the power of ten of its clock. */
export function pcapng(shots: Shot[], { link = 1, big = false, resolution = 6 } = {}): Uint8Array {
  const n4 = big ? u32 : le32, n2 = big ? u16 : le16;
  const time = (at: number) => { const v = BigInt(Math.round(at * 1000)) * 10n ** BigInt(resolution - 6); return join(n4(Number(v >> 32n)), n4(Number(v & 0xffffffffn))); };
  return join(block(0x0a0d0d0a, join(n4(0x1a2b3c4d), n2(1), n2(0), n4(0xffffffff), n4(0xffffffff)), big), block(1, join(n2(link), n2(0), n4(0), n2(9), n2(1), [resolution, 0, 0, 0], n4(0)), big),
    block(5, join(n4(0), n4(0), n4(0)), big), ...shots.map((s) => block(6, join(n4(0), time(s.at), n4(s.bytes.length), n4(s.size ?? s.bytes.length), s.bytes), big)));
}
export const tcp = (from: number, to: number, flags: number, body: Part = []) => join(u16(from), u16(to), u32(1), u32(1), [0x50, flags], u16(1000), [0, 0, 0, 0], body);
export const over4 = (from: string, to: string, transport: number, body: Uint8Array, mac?: string) => frame(0x0800, ip(from, to, transport, body), mac);
/** The start of a TLS conversation, asking for a name. */
export function hello(name: string): Uint8Array {
  const n = join(name), sni = join(u16(0), u16(n.length + 5), u16(n.length + 3), [0], u16(n.length), n), rest = join([3, 3], Array(32).fill(7), [0], u16(2), [0x13, 1], [1, 0], u16(sni.length), sni);
  return join([0x16, 3, 1], u16(rest.length + 4), [1, 0], u16(rest.length), rest);
}
export const stream = (b: Uint8Array, part = 1000) => new ReadableStream<Uint8Array>({ start(c) { for (let i = 0; i < b.length; i += part) c.enqueue(b.slice(i, i + part)); c.close(); } });
