/** From a stream of tcpdump's bytes to packets with addresses and ports. Everything read here comes from strangers, so nothing is trusted. */

export interface Raw { at: number; link: number; /** as it was on the wire, even if cut short here */ size: number; bytes: Uint8Array }
export interface Packet {
  at: number; size: number;
  macFrom?: string; macTo?: string; vlan?: number;
  /** what the frame carries: 0x0800 IPv4, 0x86dd IPv6, 0x0806 ARP, 0x88cc LLDP, or 0 for the older kind with a length instead */
  type: number;
  from?: string; to?: string;
  transport?: number; portFrom?: number; portTo?: number;
  /** how many routers it may still pass */
  hops?: number;
  /** of TCP: FIN 1, SYN 2, RST 4, PSH 8, ACK 16, URG 32 */
  flags?: number;
  payload: Uint8Array;
}

const LARGEST = 1 << 18;

/** Splits the output of `tcpdump -w -` into packets, as they arrive. */
export async function* readPcap(stream: AsyncIterable<Uint8Array>): AsyncGenerator<Raw> {
  let have = new Uint8Array(0), little = true, nano = false, link = -1;
  for await (const part of stream) {
    if (have.length) { const joined = new Uint8Array(have.length + part.length); joined.set(have); joined.set(part, have.length); have = joined; } else have = new Uint8Array(part);
    let at = 0;
    const view = new DataView(have.buffer, have.byteOffset, have.length);
    if (link < 0) {
      if (have.length < 24) continue;
      const magic = view.getUint32(0, true);
      if (magic === 0xa1b2c3d4 || magic === 0xa1b23c4d) little = true;
      else if (magic === 0xd4c3b2a1 || magic === 0x4d3cb2a1) little = false;
      else throw new Error("this isn't a capture of tcpdump");
      nano = magic === 0xa1b23c4d || magic === 0x4d3cb2a1;
      link = view.getUint32(20, little) & 0xffff;
      at = 24;
    }
    while (have.length - at >= 16) {
      const kept = view.getUint32(at + 8, little), size = view.getUint32(at + 12, little);
      if (kept > LARGEST) throw new Error("the capture is damaged");
      if (have.length - at - 16 < kept) break;
      yield { at: view.getUint32(at, little) * 1000 + view.getUint32(at + 4, little) / (nano ? 1e6 : 1e3), link, size, bytes: have.slice(at + 16, at + 16 + kept) };
      at += 16 + kept;
    }
    have = have.slice(at);
  }
}

/** Reads bytes in order, and stops with an error at the end. Whoever uses it catches that. */
export class Cursor {
  at = 0;
  readonly bytes: Uint8Array;
  constructor(bytes: Uint8Array, at = 0) { this.bytes = bytes; this.at = at; }
  get left(): number { return this.bytes.length - this.at; }
  need(n: number): void { if (n < 0 || this.left < n) throw new RangeError("short"); }
  u8(): number { this.need(1); return this.bytes[this.at++]!; }
  u16(): number { this.need(2); return (this.bytes[this.at++]! << 8) | this.bytes[this.at++]!; }
  u32(): number { return this.u16() * 65536 + this.u16(); }
  take(n: number): Uint8Array { this.need(n); const b = this.bytes.subarray(this.at, this.at + n); this.at += n; return b; }
  skip(n: number): void { this.need(n); this.at += n; }
  mac(): string { return macText(this.take(6)); }
  v4(): string { return this.take(4).join("."); }
  v6(): string { return v6Text(this.take(16)); }
}
export const macText = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(":");
export function v6Text(b: Uint8Array): string {
  const parts = Array.from({ length: 8 }, (_, i) => ((b[2 * i]! << 8) | b[2 * i + 1]!).toString(16));
  let best = { at: -1, n: 1 };
  for (let i = 0; i < 8; i++) { let n = 0; while (i + n < 8 && parts[i + n] === "0") n++; if (n > best.n) best = { at: i, n }; }
  return best.at < 0 ? parts.join(":") : `${parts.slice(0, best.at).join(":")}::${parts.slice(best.at + best.n).join(":")}`;
}
const utf8 = new TextDecoder();
export const text = (b: Uint8Array) => utf8.decode(b);

/** Undefined for what can't be read. Never an error. */
export function decode(raw: Raw): Packet | undefined {
  try { return open(raw); } catch { return undefined; }
}

function open({ at, link, size, bytes }: Raw): Packet | undefined {
  const c = new Cursor(bytes), p: Packet = { at, size, type: 0, payload: bytes };
  if (link === 1) {
    p.macTo = c.mac();
    p.macFrom = c.mac();
    p.type = c.u16();
    for (let i = 0; i < 3 && (p.type === 0x8100 || p.type === 0x88a8 || p.type === 0x9100); i++) { p.vlan ??= c.u16() & 0xfff; if (i) c.u16(); p.type = c.u16(); }
    if (p.type < 0x600) { p.payload = c.take(Math.min(p.type, c.left)); p.type = 0; return p; }
  } else if (link === 113) { c.skip(6); p.macFrom = c.mac(); c.skip(2); p.type = c.u16(); }
  else if (link === 276) { p.type = c.u16(); c.skip(10); p.macFrom = c.mac(); c.skip(2); }
  else if (link === 101 || link === 12 || link === 14 || link === 228 || link === 229) p.type = (bytes[0]! >> 4) === 6 ? 0x86dd : 0x0800;
  else if (link === 0 || link === 108) { const family = c.take(4); p.type = Math.max(...family) === 2 ? 0x0800 : 0x86dd; }
  else return undefined;

  if (p.type === 0x0800) ip4(c, p); else if (p.type === 0x86dd) ip6(c, p); else p.payload = bytes.subarray(c.at);
  return p;
}

function ip4(c: Cursor, p: Packet): void {
  const start = c.at, first = c.u8(), header = (first & 15) * 4;
  if (first >> 4 !== 4 || header < 20) throw new RangeError("not IPv4");
  c.skip(1);
  const total = c.u16();
  c.skip(2);
  const later = (c.u16() & 0x1fff) !== 0;
  p.hops = c.u8();
  p.transport = c.u8();
  c.skip(2);
  p.from = c.v4();
  p.to = c.v4();
  c.at = start;
  c.skip(header);
  ports(c, p, later, total ? Math.max(0, total - header) : c.left);
}

function ip6(c: Cursor, p: Packet): void {
  if (c.u8() >> 4 !== 6) throw new RangeError("not IPv6");
  c.skip(3);
  let length = c.u16(), next = c.u8(), later = false;
  p.hops = c.u8();
  p.from = c.v6();
  p.to = c.v6();
  for (let i = 0; i < 8 && [0, 43, 44, 51, 60].includes(next); i++) {
    const kind = next;
    next = c.u8();
    const n = c.u8();
    if (kind === 44) { later ||= (c.u16() & 0xfff8) !== 0; c.skip(4); length -= 8; }
    else { const rest = (kind === 51 ? (n + 2) * 4 : (n + 1) * 8) - 2; c.skip(rest); length -= rest + 2; }
    if (later) break;
  }
  p.transport = next;
  ports(c, p, later, Math.max(0, length));
}

function ports(c: Cursor, p: Packet, later: boolean, length: number): void {
  const end = Math.min(c.bytes.length, c.at + length);
  if (!later && (p.transport === 6 || p.transport === 17)) {
    const start = c.at;
    p.portFrom = c.u16();
    p.portTo = c.u16();
    if (p.transport === 17) c.skip(4);
    else { c.skip(8); const header = (c.u8() >> 4) * 4; p.flags = c.u8() & 63; c.at = start; c.skip(header); }
  }
  p.payload = c.bytes.subarray(Math.min(c.at, end), end);
}
