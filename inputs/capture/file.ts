/** Capture files as tcpdump, Wireshark and others write them: pcap and pcapng, also gzipped. Damage ends the file early, and is told. */
import type { Raw } from "../lib/packets.ts";

const LARGEST = 1 << 18, LARGEST_BLOCK = 1 << 26;
interface Port { link: number; keep: number; /** ms per unit of time */ unit: number; offset: number }

/** Takes the bytes in parts of any size, and gives the packets that are complete. Their bytes are only valid until the next part. */
export class Splitter {
  /** what was wrong with the file, if anything */
  note: string | undefined;
  private have = new Uint8Array(0);
  /** parts of something large, until all of it is here */
  private pieces: Uint8Array[] = [];
  private waiting = 0;
  private need = 0;
  private kind: "pcap" | "ng" | undefined;
  private little = true;
  private unit = 1e-3;
  private link = 1;
  private ports: Port[] = [];
  private last = 0;
  private over = false;

  push(part: Uint8Array): Raw[] {
    if (this.over) return [];
    this.pieces.push(part.slice());
    this.waiting += part.length;
    if (this.have.length + this.waiting < this.need) return []; // joining for every part would take forever with a large one
    const b = new Uint8Array(this.have.length + this.waiting);
    let filled = this.have.length;
    b.set(this.have);
    for (const p of this.pieces) { b.set(p, filled); filled += p.length; }
    this.pieces = []; this.waiting = 0; this.need = 0;
    const view = new DataView(b.buffer, b.byteOffset, b.length), out: Raw[] = [];
    let at = 0;
    if (!this.kind) {
      if (b.length < 24) { this.have = b.slice(); return []; }
      at = this.start(view);
    }
    try { at = this.kind === "pcap" ? this.plain(b, view, at, out) : this.blocks(b, view, at, out); } catch (e) {
      if (!(e instanceof Damage)) throw e;
      this.over = true;
      this.note = "The file is damaged. This is what came before the damage.";
      this.have = new Uint8Array(0);
      return out;
    }
    this.have = b.slice(at);
    return out;
  }
  /** To be called after the last part. */
  finish(): void {
    if (!this.kind) throw new Error(this.have.length + this.waiting ? "This isn't a capture. It takes pcap and pcapng files, as tcpdump and Wireshark write them." : "This file is empty.");
    if (this.have.length + this.waiting && !this.over) this.note = "The file ends in the middle of a packet. Everything before it is here.";
  }

  private start(v: DataView): number {
    const magic = v.getUint32(0, true);
    if (magic === 0x0a0d0d0a) { this.kind = "ng"; return 0; }
    this.little = magic === 0xa1b2c3d4 || magic === 0xa1b23c4d;
    if (!this.little && magic !== 0xd4c3b2a1 && magic !== 0x4d3cb2a1) throw new Error("This isn't a capture. It takes pcap and pcapng files, as tcpdump and Wireshark write them.");
    this.unit = magic === 0xa1b23c4d || magic === 0x4d3cb2a1 ? 1e-6 : 1e-3;
    this.link = v.getUint32(20, this.little) & 0xffff;
    this.kind = "pcap";
    return 24;
  }

  private plain(b: Uint8Array, v: DataView, at: number, out: Raw[]): number {
    const l = this.little;
    while (b.length - at >= 16) {
      const kept = v.getUint32(at + 8, l), size = v.getUint32(at + 12, l);
      if (kept > LARGEST) throw new Damage();
      if (b.length - at - 16 < kept) { this.need = 16 + kept; break; }
      out.push({ at: v.getUint32(at, l) * 1000 + v.getUint32(at + 4, l) * this.unit, link: this.link, size, bytes: b.subarray(at + 16, at + 16 + kept) });
      at += 16 + kept;
    }
    return at;
  }

  private blocks(b: Uint8Array, v: DataView, at: number, out: Raw[]): number {
    while (b.length - at >= 12) {
      const type = v.getUint32(at, true); // a section starts with a block whose type reads the same both ways
      if (type === 0x0a0d0d0a) {
        const order = v.getUint32(at + 8, true);
        if (order !== 0x1a2b3c4d && order !== 0x4d3c2b1a) throw new Damage();
        this.little = order === 0x1a2b3c4d;
        this.ports = [];
      }
      const l = this.little, length = v.getUint32(at + 4, l), body = at + 8;
      if (length < 12 || length % 4 || length > LARGEST_BLOCK) throw new Damage();
      if (b.length - at < length) { this.need = length; break; }
      const end = at + length - 4, packet = (port: Port | undefined, time: number, from: number, kept: number, size: number) => {
        if (from + kept > end) throw new Damage();
        if (port) out.push({ at: (this.last = time), link: port.link, size, bytes: b.subarray(from, from + kept) });
      }, time = (p: Port | undefined, high: number, low: number) => (p ? (high * 4294967296 + low) * p.unit + p.offset : 0);
      switch (l ? type : v.getUint32(at, false)) {
        case 1: if (length >= 20) this.ports.push(this.port(v, body, end)); else throw new Damage(); break;
        case 6: { if (length < 32) throw new Damage(); const p = this.ports[v.getUint32(body, l)]; packet(p, time(p, v.getUint32(body + 4, l), v.getUint32(body + 8, l)), body + 20, v.getUint32(body + 12, l), v.getUint32(body + 16, l)); break; }
        case 2: { if (length < 32) throw new Damage(); const p = this.ports[v.getUint16(body, l)]; packet(p, time(p, v.getUint32(body + 4, l), v.getUint32(body + 8, l)), body + 20, v.getUint32(body + 12, l), v.getUint32(body + 16, l)); break; }
        case 3: { if (length < 16) throw new Damage(); const p = this.ports[0], size = v.getUint32(body, l); packet(p, this.last, body + 4, Math.min(size, p?.keep || size, length - 16), size); break; }
      }
      at += length;
    }
    return at;
  }

  private port(v: DataView, body: number, end: number): Port {
    const l = this.little, p: Port = { link: v.getUint16(body, l), keep: v.getUint32(body + 4, l), unit: 1e-3, offset: 0 };
    for (let at = body + 8; at + 4 <= end;) {
      const code = v.getUint16(at, l), size = v.getUint16(at + 2, l);
      if (!code || at + 4 + size > end) break;
      if (code === 9 && size >= 1) { const r = v.getUint8(at + 4); p.unit = 1000 * (r & 0x80 ? 2 ** -(r & 0x7f) : 10 ** -r); }
      if (code === 14 && size >= 8) p.offset = Number(v.getBigInt64(at + 4, l)) * 1000;
      at += 4 + size + ((4 - (size % 4)) % 4);
    }
    return p;
  }
}
class Damage extends Error {}

/** The packets of a file, in bunches. Throws if it is no capture at all. */
export async function* readCapture(file: ReadableStream<Uint8Array>, told: (note: string) => void = () => {}, read: (bytes: number) => void = () => {}, /** bytes when unpacked */ most = Infinity): AsyncGenerator<Raw[]> {
  const counted = file.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ transform(part, to) { read(part.length); to.enqueue(part); } })), [stream, zipped] = await peek(counted), s = new Splitter();
  const parts = (zipped ? stream.pipeThrough(new DecompressionStream("gzip") as unknown as TransformStream<Uint8Array, Uint8Array>) : stream).getReader();
  let broken = false, unpacked = 0;
  for (;;) {
    let part: Awaited<ReturnType<typeof parts.read>>;
    try { part = await parts.read(); } catch (e) { if (!zipped) throw e; broken = true; break; } // a cut or damaged gzip
    if (part.done) break;
    if ((unpacked += part.value.length) > most) { void parts.cancel(); throw new Error(`It unpacks to more than ${(most / 1e9).toFixed(1)} GB, which is too much.`); }
    const list = s.push(part.value);
    if (list.length) yield list;
  }
  s.finish();
  if (broken) s.note ??= "The compressed file is damaged or cut off. Everything before that is here.";
  if (s.note) told(s.note);
}

/** Looks at the first bytes without taking them away. */
async function peek(s: ReadableStream<Uint8Array>): Promise<[ReadableStream<Uint8Array>, boolean]> {
  const r = s.getReader();
  let first = new Uint8Array(0), done = false;
  while (first.length < 2 && !done) { const p = await r.read(); done = p.done; if (p.value) { const n = new Uint8Array(first.length + p.value.length); n.set(first); n.set(p.value, first.length); first = n; } }
  return [new ReadableStream({
    start(c) { if (first.length) c.enqueue(first); if (done) c.close(); },
    async pull(c) { const p = await r.read(); if (p.done) c.close(); else c.enqueue(p.value); },
    cancel(why) { return r.cancel(why); },
  }), first[0] === 0x1f && first[1] === 0x8b];
}
