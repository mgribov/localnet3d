/** Asks the network who is there. Every packet passes `send`, which knows the permission, the ranges and the pace. */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createSocket } from "node:dgram";
import type { Socket } from "node:dgram";
import { reverse } from "node:dns/promises";
import { readFile } from "node:fs/promises";
import { connect as connectTcp } from "node:net";
import { connect as connectTls } from "node:tls";
import { sleep } from "../../../engine/src/input.ts";
import type { Hint } from "../hint.ts";
import { bonjour } from "../heard/dns.ts";
import { ssdp } from "../heard/ssdp.ts";
import { wsDiscovery } from "../heard/windows.ts";
import { Pace, Permission } from "./permission.ts";
import { BONJOUR_SERVICES, PORTS, bonjourQuestion, describes, netbiosAnswer, netbiosQuestion, pageSays, portSays, ssdpQuestion, wsQuestion } from "./questions.ts";

export interface AskOptions {
  permission: Permission;
  stop: AbortSignal;
  emit(hints: Hint[]): void;
  /** whether this computer is on the network itself. Behind a router, or in WSL, group questions can't get there. */
  same: boolean;
  /** shared with whoever else sends, so that the limit holds for all of them together */
  pace?: Pace;
  /** told about every packet, for tests */
  sent?(to: string, port: number): void;
  /** other ports, for tests */
  at?: { netbios?: number; bonjour?: number; ssdp?: number; ports?: number[]; ping?: string[] };
}
const GROUPS = new Set(["224.0.0.251", "239.255.255.250"]);

export class Asker {
  private o: AskOptions;
  private pace: Pace;
  constructor(o: AskOptions) {
    if (!(o.permission instanceof Permission)) throw new Error("not allowed to ask");
    this.o = o;
    this.pace = o.pace ?? new Pace();
  }

  /** The only way out. */
  private async may(to: string, port: number): Promise<void> {
    if (!(this.o.same && GROUPS.has(to)) && !this.o.permission.covers(to)) throw new Error(`${to} is outside the network that may be asked`);
    await this.pace.turn(this.o.stop);
    this.o.sent?.(to, port);
  }
  private async each<T>(list: T[], many: number, work: (x: T) => Promise<void>): Promise<void> {
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(many, list.length) }, async () => { while (next < list.length && !this.o.stop.aborted) await work(list[next++]!).catch(() => {}); }));
  }

  /** Who is there? Even a device that ignores pings has to give its hardware address, when it is on the same network. */
  async sweep(): Promise<string[]> {
    const found = new Set<string>(), list = this.o.permission.addresses();
    await this.each(list, 64, async (a) => {
      await this.may(a, 0);
      // On the same network, the kernel asks up to three times for the hardware address of somebody who isn't there.
      if (this.o.same) for (let i = 0; i < 2; i++) await this.pace.turn(this.o.stop);
      const [program, ...args] = this.o.at?.ping ?? ["ping", "-c", "1", "-W", "1", "-n"];
      const ok = await new Promise<boolean>((done) => { const p = spawn(program!, [...args, a], { stdio: "ignore", timeout: 4000 }); p.on("error", () => done(false)); p.on("close", (c) => done(c === 0)); });
      if (ok) { found.add(a); this.o.emit([{ address: a, from: "a ping", weight: 2 }]); }
    });
    if (this.o.same) for (const line of (await readFile("/proc/net/arp", "utf8").catch(() => "")).split("\n").slice(1)) {
      const [address, , flags, mac] = line.split(/\s+/);
      if (address && mac && flags !== "0x0" && this.o.permission.covers(address)) { found.add(address); this.o.emit([{ address, mac, from: "ARP", weight: 5 }]); }
    }
    return [...found];
  }

  /** Names from the usual DNS server. These questions don't go to the devices. */
  async names(addresses: string[]): Promise<void> {
    await this.each(addresses.filter((a) => this.o.permission.covers(a)), 16, async (a) => {
      await this.pace.turn(this.o.stop);
      const [name] = await reverse(a);
      if (name) this.o.emit([{ address: a, name, from: "DNS", weight: 7 }]);
    });
  }

  /** Group questions, and the same ones to each device, for those that don't listen to groups. */
  async search(addresses: string[]): Promise<void> {
    const socket: Socket = createSocket("udp4"), at = { netbios: 137, bonjour: 5353, ssdp: 1900, ...this.o.at }, seen = new Map<string, number>();
    /** descriptions fetched, with a limit, because one device could name thousands */
    const told = new Set<string>();
    await new Promise<void>((done) => socket.bind(0, done));
    socket.on("error", () => {});
    socket.on("message", (bytes, r) => {
      if (!this.o.permission.covers(r.address)) return;
      const p = { at: 0, size: bytes.length, type: 0x0800, from: r.address, portFrom: r.port, payload: new Uint8Array(bytes) };
      try {
        if (r.port === at.netbios) this.o.emit(netbiosAnswer(r.address, p.payload));
        else if (r.port === at.bonjour) this.o.emit(bonjour(p));
        else if (r.port === 3702 || bytes.includes("ProbeMatch")) this.o.emit(wsDiscovery(p));
        else for (const h of ssdp(p)) { this.o.emit([h]); if (h.location && !told.has(h.location) && told.size < 200 && (seen.get(r.address) ?? 0) < 4) { told.add(h.location); seen.set(r.address, (seen.get(r.address) ?? 0) + 1); this.describe(r.address, h.location).catch(() => {}); } }
      } catch { /* not an answer to these questions */ }
    });
    const say = async (to: string, port: number, bytes: Uint8Array) => { await this.may(to, port); await new Promise<void>((done) => socket.send(bytes, port, to, () => done())); };
    try {
      if (this.o.same) {
        await say("224.0.0.251", 5353, bonjourQuestion(["_services._dns-sd._udp.local"]));
        await say("224.0.0.251", 5353, bonjourQuestion(BONJOUR_SERVICES));
        await say("239.255.255.250", 1900, ssdpQuestion());
        await say("239.255.255.250", 3702, wsQuestion(randomUUID()));
      }
      await this.each(addresses.filter((a) => this.o.permission.covers(a)), 8, async (a) => {
        await say(a, at.netbios, netbiosQuestion());
        await say(a, at.bonjour, bonjourQuestion(BONJOUR_SERVICES));
        await say(a, at.ssdp, ssdpQuestion());
      });
      await sleep(2500, this.o.stop);
    } finally { socket.close(); }
  }

  private async describe(address: string, location: string): Promise<void> {
    const u = new URL(location);
    if (u.hostname !== address || u.protocol !== "http:") return;
    await this.may(address, Number(u.port) || 80);
    const text = await this.page(location);
    if (text) this.o.emit(describes(address, text.body));
  }

  private async page(url: string): Promise<{ body: string; server?: string } | undefined> {
    try {
      const r = await fetch(url, { redirect: "manual", signal: AbortSignal.any([this.o.stop, AbortSignal.timeout(3000)]) });
      let body = "";
      for await (const part of r.body ?? []) { body += Buffer.from(part).toString("latin1"); if (body.length > 60_000) break; }
      return { body: Buffer.from(body, "latin1").toString("utf8"), ...(r.headers.get("server") && { server: r.headers.get("server")! }) };
    } catch { return undefined; }
  }

  /** A few usual ports, and what the pages behind them are called. */
  async ports(addresses: string[]): Promise<{ address: string; port: number }[]> {
    const open: { address: string; port: number }[] = [], ports = this.o.at?.ports ?? PORTS;
    await this.each(addresses.filter((a) => this.o.permission.covers(a)).flatMap((address) => ports.map((port) => ({ address, port }))), 48, async ({ address, port }) => {
      await this.may(address, port);
      const yes = await new Promise<boolean>((done) => { const s = connectTcp({ host: address, port, timeout: 900 }), end = (x: boolean) => { s.destroy(); done(x); }; s.once("connect", () => end(true)).once("timeout", () => end(false)).once("error", () => end(false)); });
      if (!yes) return;
      open.push({ address, port });
      this.o.emit(portSays(address, port));
      if (port === 22 || port === 9100) return;
      let certificate: string | undefined, page: Awaited<ReturnType<Asker["page"]>>;
      await this.may(address, port);
      if (port === 443) certificate = await new Promise<string | undefined>((done) => {
        // Only to read the name in it. Nothing is sent over this connection, so an unknown certificate is fine.
        const s = connectTls({ host: address, port, rejectUnauthorized: false, timeout: 2000 }), end = (x?: string) => { s.destroy(); done(x); };
        s.once("secureConnect", () => { const cn = s.getPeerCertificate()?.subject?.CN; end(Array.isArray(cn) ? cn[0] : cn); }).once("timeout", () => end()).once("error", () => end());
      }); else page = await this.page(`http://${address}:${port}/`);
      this.o.emit(pageSays(address, port, page?.body.match(/<title[^>]*>([^<]{1,200})/i)?.[1], page?.server, certificate));
    });
    return open;
  }
}
