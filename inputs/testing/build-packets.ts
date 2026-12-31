/** Builds packets by hand, for tests. */
import type { Packet, Raw } from "../lib/packets.ts";
import { decode } from "../lib/packets.ts";

export type Part = number[] | Uint8Array | string;
export const join = (...parts: Part[]): Uint8Array => Uint8Array.from(parts.flatMap((p) => (typeof p === "string" ? [...Buffer.from(p, "utf8")] : [...p])));
export const u16 = (n: number) => [(n >> 8) & 255, n & 255];
export const u32 = (n: number) => [...u16(Math.floor(n / 65536)), ...u16(n % 65536)];
export const mac = (m: string) => m.split(":").map((x) => parseInt(x, 16));
export const v4 = (a: string) => a.split(".").map(Number);
export const v6 = (a: string) => { const [h, t = ""] = a.split("::"), l = h ? h.split(":") : [], r = t ? t.split(":") : [], all = a.includes("::") ? [...l, ...Array(8 - l.length - r.length).fill("0"), ...r] : l; return all.flatMap((x) => u16(parseInt(x, 16))); };

export const A = "00:00:5e:00:53:0a", ALL = "ff:ff:ff:ff:ff:ff";
export const frame = (type: number, body: Part, from = A, to = ALL) => join(mac(to), mac(from), u16(type), body);
export const ip = (from: string, to: string, transport: number, body: Uint8Array, options: number[] = [], fragment = 0) =>
  join([0x45 + options.length / 4, 0], u16(20 + options.length + body.length), [0, 1], u16(fragment), [64, transport, 0, 0], v4(from), v4(to), options, body);
export const ip6 = (from: string, to: string, next: number, body: Uint8Array) => join([0x60, 0, 0, 0], u16(body.length), [next, 255], v6(from), v6(to), body);
export const udp = (from: number, to: number, body: Part) => { const b = join(body); return join(u16(from), u16(to), u16(8 + b.length), [0, 0], b); };
export const raw = (bytes: Uint8Array, link = 1): Raw => ({ at: 1000, link, size: bytes.length, bytes });
/** A UDP packet over IPv4 as it is heard. */
export const said = (from: string, to: string, portFrom: number, portTo: number, body: Part, sender = A): Packet => decode(raw(frame(0x0800, ip(from, to, 17, udp(portFrom, portTo, body)), sender)))!;

const label = (name: string) => [...name.split(".").filter(Boolean).flatMap((l) => { const b = [...Buffer.from(l)]; return [b.length, ...b]; }), 0];
export const record = (name: string, type: number, data: Part, cls = 0x8001) => { const d = join(data); return join(label(name), u16(type), u16(cls), u32(120), u16(d.length), d); };
export const dnsName = (name: string) => Uint8Array.from(label(name));
export const answer = (...records: Uint8Array[]) => join([0, 0, 0x84, 0, 0, 0], u16(records.length), [0, 0, 0, 0], ...records);
export const txt = (...pairs: string[]) => join(...pairs.map((p) => join([Buffer.byteLength(p)], p)));
