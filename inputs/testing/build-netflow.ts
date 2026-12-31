/** Makes NetFlow packets by hand, for tests. */
import { join, u16, u32, v4, v6 } from "./build-packets.ts";

export interface Flow { from: string; to: string; portFrom: number; portTo: number; transport: number; bytes: number; /** ms since 1970 */ first: number; last: number; in?: number; out?: number; direction?: number }
const u64 = (n: number) => [...u32(Math.floor(n / 4294967296)), ...u32(n % 4294967296)];

/** `boot` is when the router started, `now` its clock when it sends. */
export function v5(flows: Flow[], now: number, boot: number, sampling = 0): Uint8Array {
  return join(u16(5), u16(flows.length), u32(now - boot), u32(Math.floor(now / 1000)), u32((now % 1000) * 1e6), u32(1), [0, 0], u16(sampling ? 0x4000 | sampling : 0),
    ...flows.map((f) => join(v4(f.from), v4(f.to), u32(0), u16(f.in ?? 1), u16(f.out ?? 2), u32(10), u32(f.bytes), u32(f.first - boot), u32(f.last - boot), u16(f.portFrom), u16(f.portTo), [0, 0x18, f.transport, 0], u16(0), u16(0), [24, 24], u16(0))));
}
type Field = [id: number, size: number, value: (f: Flow) => number[]];
export const FOUR: Field[] = [[8, 4, (f) => v4(f.from)], [12, 4, (f) => v4(f.to)], [7, 2, (f) => u16(f.portFrom)], [11, 2, (f) => u16(f.portTo)], [4, 1, (f) => [f.transport]], [1, 4, (f) => u32(f.bytes)], [10, 2, (f) => u16(f.in ?? 1)], [14, 2, (f) => u16(f.out ?? 2)], [61, 1, (f) => [f.direction ?? 0]]];
export const SIX: Field[] = [[27, 16, (f) => v6(f.from)], [28, 16, (f) => v6(f.to)], ...FOUR.slice(2)];
const template = (id: number, fields: [number, number][]) => join(u16(id), u16(fields.length), ...fields.map(([i, s]) => join(u16(i), u16(s))));
const set = (id: number, body: Uint8Array) => { const pad = (4 - (body.length % 4)) % 4; return join(u16(id), u16(body.length + 4 + pad), body, Array(pad).fill(0)); };

export function v9(parts: { template?: boolean; data?: Flow[]; fields?: Field[]; id?: number; sampling?: number }, now: number, boot: number, domain = 7): Uint8Array {
  const fields: Field[] = [...(parts.fields ?? FOUR), [22, 4, (f) => u32(f.first - boot)], [21, 4, (f) => u32(f.last - boot)]], id = parts.id ?? 256;
  return join(u16(9), u16(1), u32(now - boot), u32(Math.floor(now / 1000)), u32(1), u32(domain), ...(parts.template ? [set(0, template(id, fields.map(([i, s]) => [i, s])))] : []),
    ...(parts.sampling ? [set(1, join(u16(300), u16(4), u16(4), u16(1), u16(4), u16(34), u16(4))), set(300, join(u32(1), u32(parts.sampling)))] : []),
    ...(parts.data ? [set(id, join(...parts.data.map((f) => join(...fields.map(([, , v]) => v(f))))))] : []));
}
export function ipfix(parts: { template?: boolean; data?: Flow[]; fields?: Field[]; id?: number }, now: number, domain = 7): Uint8Array {
  const fields: Field[] = [...(parts.fields ?? FOUR).map(([i, s, v]): Field => (i === 1 ? [1, 8, (f) => u64(f.bytes)] : [i, s, v])), [152, 8, (f) => u64(f.first)], [153, 8, (f) => u64(f.last)]], id = parts.id ?? 256;
  const body = join(...(parts.template ? [set(2, template(id, fields.map(([i, s]) => [i, s])))] : []), ...(parts.data ? [set(id, join(...parts.data.map((f) => join(...fields.map(([, , v]) => v(f))))))] : []));
  return join(u16(10), u16(16 + body.length), u32(Math.floor(now / 1000)), u32(1), u32(domain), body);
}
export { join };
