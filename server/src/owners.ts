/**
 * Who owns an internet address: DB-IP's free list of networks, kept on disk and fetched once a month. No address is ever looked up online.
 * "IP to ASN Lite" by DB-IP (https://db-ip.com), CC BY 4.0
 */
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { createGunzip } from "node:zlib";
import { toNumber } from "../../engine/src/addresses.ts";
import { sleep } from "../../engine/src/input.ts";
import { clean } from "../../engine/src/text.ts";

const NAME = /^owners-(\d{4}-\d{2})\.bin$/, MAGIC = 0x6c336432, FEWEST = 1000, HOUR = 3_600_000;
const url = (month: string) => `https://download.db-ip.com/free/dbip-asn-lite-${month}.csv.gz`;
interface Answer { ok: boolean; status: number; bytes(): Promise<Uint8Array> }
export interface OwnerOptions { on: boolean; now(): number; log(text: string): void; get?(url: string, headers?: Record<string, string>): Promise<Answer> }

const BRANDS: [RegExp, string][] = [[/^amazon(\.com|\s+(data services|technologies|web services))/i, "Amazon"], [/^akamai\b/i, "Akamai"], [/^google\b(?! (fiber|access))/i, "Google"], [/^google fiber/i, "Google Fiber"], [/^microsoft\b/i, "Microsoft"], [/^cloudflare\b/i, "Cloudflare"], [/^(facebook|meta platforms)\b/i, "Meta"],
  [/^apple (inc|communication ltd|distribution)/i, "Apple"], [/^netflix\b/i, "Netflix"], [/^fastly\b/i, "Fastly"], [/^comcast\b/i, "Comcast"], [/^(oracle)\b/i, "Oracle"], [/^digitalocean\b/i, "DigitalOcean"], [/^(verizon|mci communications)\b/i, "Verizon"], [/^at&t\b/i, "AT&T"]];
const LEGAL = /[\s,]+(inc|llc|l\.l\.c|ltd|limited|corp|corporation|co|company|gmbh|ag|s\.?a\.?s?|s\.?r\.?l|b\.?v|n\.?v|plc|pty|oy|ab|a\/s|as|kg|pte|s\.p\.a|lp|sp\. z o\.o)\.?$/i;
/** "Amazon.com, Inc." and "Amazon Data Services Ireland Ltd" are both Amazon. */
export function shortName(raw: string): string {
  let n = clean(raw, 60) ?? "Unknown";
  const brand = BRANDS.find(([r]) => r.test(n));
  if (brand) return brand[1];
  for (let i = 0; i < 3 && LEGAL.test(n); i++) n = n.replace(LEGAL, (all, word: string) => (/^company$/i.test(word) ? all : "")).trim() || n;
  return n;
}

interface List { month: string; from4: Uint32Array; to4: Uint32Array; name4: Uint32Array; from6: BigUint64Array; to6: BigUint64Array; name6: Uint32Array; names: string[] }

export class Owners {
  private folder: string;
  private o: OwnerOptions;
  private list: List | undefined;
  private known = new Map<string, string | undefined>();
  /** told when there is a list for the first time */
  onFirst: () => void = () => {};
  constructor(folder: string, options: OwnerOptions) { this.folder = folder; this.o = options; }

  start(stop: AbortSignal): void {
    if (this.o.on) void (async () => { while (!stop.aborted) { await this.refresh(); await sleep(this.list?.month === this.month(0) ? 24 * HOUR : 6 * HOUR, stop); } })();
  }
  private month(back: number): string { const d = new Date(this.o.now()); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - back, 1)).toISOString().slice(0, 7); }

  /** Takes the newest list on disk. False if there is none. */
  async load(): Promise<boolean> {
    if (!this.o.on || this.list) return !!this.list;
    for (const m of await this.months().catch(() => [] as string[])) {
      try { this.use(unpack(m, await readFile(this.file(m)))); return true; } catch { await rm(this.file(m), { force: true }).catch(() => {}); } // cut off or damaged
    }
    return false;
  }
  private async months(): Promise<string[]> { return (await readdir(this.folder)).flatMap((f) => f.match(NAME)?.[1] ?? []).sort().reverse(); }

  /** Fetches the list of this month if it isn't there. */
  async refresh(): Promise<void> {
    if (!this.o.on) return;
    try {
      await mkdir(this.folder, { recursive: true, mode: 0o700 });
      await this.load();
      for (const m of [this.month(0), ...(this.list ? [] : [this.month(1)])]) {
        if (this.list && this.list.month >= m) break;
        const bytes = await this.fetch(m);
        if (!bytes) continue;
        const list = await parse(m, bytes).catch((e) => { this.o.log(`the list of address owners can't be used: ${(e as Error).message}`); });
        if (!list) continue;
        await writeFile(`${this.file(m)}.new`, pack(list));
        await rename(`${this.file(m)}.new`, this.file(m));
        this.use(list);
        for (const old of await this.months()) if (old !== m) await rm(this.file(old), { force: true });
      }
    } catch (e) { this.o.log(`no list of address owners: ${(e as Error).message}`); }
  }
  private file(month: string): string { return join(this.folder, `owners-${month}.bin`); }
  private use(list: List): void { const first = !this.list; this.list = list; this.known.clear(); if (first) this.onFirst(); }

  private async fetch(month: string): Promise<Uint8Array | undefined> {
    const get = this.o.get ?? (async (u: string) => { const r = await fetch(u, { headers: { "user-agent": "localnet3d" }, signal: AbortSignal.timeout(120_000) }); return { ok: r.ok, status: r.status, bytes: async () => new Uint8Array(await r.arrayBuffer()) }; });
    try {
      const r = await get(url(month));
      if (r.ok) return await r.bytes();
      if (r.status !== 404) this.o.log(`the list of address owners can't be fetched: db-ip.com answers ${r.status}`);
    } catch (e) { this.o.log(`the list of address owners can't be fetched: ${(e as Error).message}`); }
    return undefined;
  }

  of(address: string): string | undefined {
    if (!this.list) return undefined;
    if (this.known.has(address)) return this.known.get(address);
    const n = toNumber(address), l = this.list;
    let found: string | undefined;
    if (n !== undefined) {
      const six = address.includes(":"), from = six ? l.from6 : l.from4, to = six ? l.to6 : l.to4, v = six ? n >> 64n : Number(n);
      let lo = 0, hi = from.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (from[m]! <= v) lo = m + 1; else hi = m; }
      if (lo && to[lo - 1]! >= v) found = l.names[(six ? l.name6 : l.name4)[lo - 1]!];
    }
    if (this.known.size > 20_000) this.known.clear();
    this.known.set(address, found);
    return found;
  }
}

/** Numbers that grow, without the memory of a plain list. */
class Growing<T extends Uint32Array | BigUint64Array> {
  length = 0;
  private a: T;
  private make: (n: number) => T;
  constructor(make: (n: number) => T) { this.make = make; this.a = make(1 << 16); }
  push(v: T[number]): void { if (this.length === this.a.length) { const b = this.make(this.length * 2); b.set(this.a as never); this.a = b; } this.a[this.length++] = v as never; }
  done(): T { return this.a.slice(0, this.length) as T; }
}
const HALF = (1n << 64n) - 1n;

/** Reads the list as it is fetched, a piece at a time, so that others get their turn. */
async function parse(month: string, zipped: Uint8Array): Promise<List> {
  const small = () => new Growing((n) => new Uint32Array(n)), large = () => new Growing((n) => new BigUint64Array(n));
  const from4 = small(), to4 = small(), name4 = small(), from6 = large(), to6 = large(), name6 = small(), numbers = new Map<string, number>(), names: string[] = [];
  const line = (text: string) => {
    const m = text.match(/^([0-9a-f.:]+),([0-9a-f.:]+),\d*,(?:"((?:[^"]|"")*)"|(.*?))\r?$/i), from = m ? toNumber(m[1]!.toLowerCase()) : undefined, to = m ? toNumber(m[2]!.toLowerCase()) : undefined;
    if (!m || from === undefined || to === undefined) return;
    const six = m[1]!.includes(":");
    if (six && ((from & HALF) !== 0n || (to & HALF) !== HALF)) return; // smaller than any network one could tell apart here
    const name = shortName((m[3] ?? m[4] ?? "").replaceAll('""', '"'));
    let n = numbers.get(name);
    if (n === undefined) { numbers.set(name, (n = names.length)); names.push(name); }
    if (six) { from6.push(from >> 64n); to6.push(to >> 64n); name6.push(n); } else { from4.push(Number(from)); to4.push(Number(to)); name4.push(n); }
  };
  const pieces = Readable.from((function* () { for (let i = 0; i < zipped.length; i += 16_384) yield zipped.subarray(i, i + 16_384); })()), utf8 = new TextDecoder();
  const open = createGunzip();
  pieces.on("error", (e) => open.destroy(e));
  let rest = "", size = 0;
  for await (const part of pieces.pipe(open)) {
    if ((size += (part as Uint8Array).length) > 400_000_000) throw new Error("it is far too large");
    const lines = (rest + utf8.decode(part as Uint8Array, { stream: true })).split("\n");
    rest = lines.pop()!;
    for (const l of lines) line(l);
    await new Promise((r) => setImmediate(r));
  }
  if (rest) line(rest);
  if (name4.length + name6.length < FEWEST) throw new Error("it doesn't look like the list");
  return { month, names, from4: from4.done(), to4: to4.done(), name4: name4.done(), from6: from6.done(), to6: to6.done(), name6: name6.done() };
}

/** Kept in the form it is used in, because a small computer needs many seconds to read the original. */
function pack(l: List): Uint8Array {
  const names = Buffer.from(JSON.stringify(l.names)), bytes = (a: Uint32Array | BigUint64Array) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
  const body = [names, l.from4, l.to4, l.name4, l.from6, l.to6, l.name6].map((a) => (a instanceof Buffer ? a : bytes(a as Uint32Array)));
  const whole = body.reduce((n, b) => n + b.length, 0);
  return Buffer.concat([Buffer.from(Uint32Array.of(MAGIC, names.length, l.name4.length, l.name6.length, whole).buffer), ...body]);
}
function unpack(month: string, file: Uint8Array): List {
  const b = new Uint8Array(file); // a Buffer's own slice would not copy
  const [magic, named, n4, n6, whole] = new Uint32Array(b.slice(0, 20).buffer);
  if (magic !== MAGIC || b.length !== 20 + whole! || whole !== named! + n4! * 12 + n6! * 20) throw new Error("damaged");
  let at = 20;
  const take = (n: number) => b.slice(at, (at += n)).buffer as ArrayBuffer, names = JSON.parse(new TextDecoder().decode(take(named!))) as string[];
  return { month, names, from4: new Uint32Array(take(n4! * 4)), to4: new Uint32Array(take(n4! * 4)), name4: new Uint32Array(take(n4! * 4)), from6: new BigUint64Array(take(n6! * 8)), to6: new BigUint64Array(take(n6! * 8)), name6: new Uint32Array(take(n6! * 4)) };
}
