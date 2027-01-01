/** Everything setup sends goes through here, so that a "no" can be kept. */
import { readFileSync } from "node:fs";
import { toNumber } from "../../engine/src/addresses.ts";
import { guessKind } from "../../engine/src/makers.ts";
import type { HostKind } from "../../engine/src/facts.ts";
import discover, { askRound } from "../../inputs/discover/index.ts";
import { heard } from "../../inputs/discover/heard/index.ts";
import { Pace } from "../../inputs/discover/ask/permission.ts";
import { Findings } from "../../inputs/discover/hints.ts";
import { openEar } from "../../inputs/lib/ear.ts";
import type { EarSettings } from "../../inputs/lib/ear.ts";
import { decode } from "../../inputs/lib/packets.ts";
import { FOLDER } from "../../server/src/settings.ts";
import { earKey, ownKey } from "./key.ts";
import type { Tools } from "../../engine/src/input.ts";
import { lookup, reverse } from "node:dns/promises";
import { connect } from "node:net";
import { networkInterfaces } from "node:os";

export interface Device { address?: string; mac?: string; name?: string; maker?: string; kind?: HostKind; why?: string }
export interface Look { ranges: string[]; ear?: EarSettings; /** the yes */ ask: boolean; seconds: number; progress(devices: number): void }

export interface Net {
  /** Listens, and with permission asks, for up to so many seconds. */
  look(o: Look): Promise<Device[]>;
  /** Tries an ear for a few seconds. Fails with a message that says what is wrong. */
  hear(ear: EarSettings, ranges: string[]): Promise<{ ok: boolean; text: string }>;
  /** a key that can only listen, and the line that allows it on the other computer */
  key(port: string): Promise<{ key: string; line: string }>;
  /** for sources that reach another computer */
  tools?: Tools;
  /** the router this computer uses, and whether that is only the inside of a virtual machine */
  router(): { address?: string; /** its hardware address, by which a network is recognized */ mac?: string; virtual: boolean };
  /** network ports to listen on */
  ports(): string[];
  /** names of addresses, asked from the usual DNS server */
  names(addresses: string[]): Promise<Map<string, string>>;
  find(name: string): Promise<string | undefined>;
  open(address: string, port: number): Promise<boolean>;
  /** waits until something more may be sent */
  turn(): Promise<void>;
}

/** Everything setup sends takes its turn here. */
export const PACE = new Pace();
const always = new AbortController().signal;

/** The hints of listening and asking, until the time is up or, when only asking, until everyone was asked. */
async function look(o: Look): Promise<Device[]> {
  const stop = new AbortController(), findings = new Findings(o.ranges), timer = setTimeout(() => stop.abort(), o.seconds * 1000), told = setInterval(() => o.progress(findings.size), 1000);
  const listening = o.ear ? (async () => { for await (const r of openEar(o.ear!, stop.signal)) { const p = decode(r); if (p) for (const h of heard(p)) findings.add(h, r.at); } })().catch(() => {}) : Promise.resolve();
  const asking = o.ask ? askRound({ stop: stop.signal, pace: PACE, emit: (l) => { for (const h of l) findings.add(h, Date.now()); } }, o.ranges, new Set()).catch(() => {}) : Promise.resolve();
  if (o.ask) { await asking; if (o.ear) await Promise.race([listening, new Promise((r) => setTimeout(r, 5000))]); } else await listening;
  stop.abort();
  clearTimeout(timer);
  clearInterval(told);
  const out = new Map<string, Device>();
  for (const { fact: _, source: __, at: ___, sure: ____, ...d } of findings.facts("setup", 0)) { const k = d.mac ?? d.address!, was = out.get(k); if (!was || (was.address?.includes(":") && !d.address?.includes(":"))) out.set(k, { ...d, ...(!d.kind && d.maker && guessKind(d.maker) && { kind: guessKind(d.maker)!, why: `its maker is ${d.maker}` }) }); }
  return [...out.values()].sort((a, b) => Number(toNumber(a.address ?? "255.255.255.255") ?? 0n) - Number(toNumber(b.address ?? "255.255.255.255") ?? 0n));
}

/** Works through a list with a few at a time. */
export async function inTurns<T, R>(list: T[], many: number, work: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(list.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(many, list.length) }, async () => { while (next < list.length) { const i = next++; out[i] = await work(list[i]!); } }));
  return out;
}

export const net: Net = {
  look,
  hear: (ear, ranges) => discover.setup.test({ ranges, ear, ask: false, again: 10 }),
  key: (port) => earKey(FOLDER, port),
  tools: { key: (name, line, login) => ownKey(FOLDER, name, line, login) },
  router() {
    try {
      const row = readFileSync("/proc/net/route", "utf8").split("\n").map((l) => l.split("\t")).find((f) => f[1] === "00000000" && f[2] !== "00000000");
      const address = row?.[2]?.match(/../g)?.reverse().map((x) => parseInt(x, 16)).join(".");
      const virtual = /microsoft/i.test(readFileSync("/proc/version", "utf8")) && !!address?.startsWith("172.");
      const mac = virtual ? undefined : readFileSync("/proc/net/arp", "utf8").split("\n").map((l) => l.split(/\s+/)).find((f) => f[0] === address && f[2] !== "0x0")?.[3];
      return { ...(address && { address }), ...(mac && { mac }), virtual };
    } catch { return { virtual: false }; }
  },
  ports: () => Object.entries(networkInterfaces()).filter(([n, l]) => !/^(lo|docker|br-|veth|virbr|wg|tun)/.test(n) && l?.some((i) => !i.internal && i.family === "IPv4")).map(([n]) => n),
  async names(addresses) {
    const out = new Map<string, string>();
    await inTurns(addresses, 32, async (a) => { await PACE.turn(always); const [name] = await reverse(a).catch(() => []); if (name) out.set(a, name); });
    return out;
  },
  find: async (name) => { await PACE.turn(always); return lookup(name, { family: 4 }).then((r) => r.address, () => undefined); },
  turn: () => PACE.turn(always),
  open: async (address, port) => { await PACE.turn(always); return new Promise<boolean>((done) => {
    const s = connect({ host: address, port, timeout: 900 }), end = (yes: boolean) => { s.destroy(); done(yes); };
    s.once("connect", () => end(true)).once("timeout", () => end(false)).once("error", () => end(false));
  }); },
};
