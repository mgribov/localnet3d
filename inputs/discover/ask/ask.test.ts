import { createSocket } from "node:dgram";
import type { Socket } from "node:dgram";
import { createServer } from "node:http";
import { afterEach, describe, expect, test } from "vitest";
import { answer, dnsName, join, mac, record, txt, u16, v4 } from "../../testing/build-packets.ts";
import type { Hint } from "../hint.ts";
import { Asker } from "./index.ts";
import type { AskOptions } from "./index.ts";
import { Pace, Permission } from "./permission.ts";

const ends: (() => void)[] = [];
afterEach(() => { for (const e of ends.splice(0)) e(); });
const yes = Permission.given(["127.0.7.0/29"]), HOST = "127.0.7.2";
const asker = (o: Partial<AskOptions> = {}) => {
  const hints: Hint[] = [], sent: [string, number, number][] = [], stop = new AbortController();
  const a = new Asker({ permission: yes, stop: stop.signal, same: false, emit: (h) => hints.push(...h), sent: (to, port) => sent.push([to, port, performance.now()]), ...o });
  return { a, hints, sent, stop };
};
const udp = (reply: (q: Buffer) => Uint8Array | undefined) => new Promise<number>((done) => {
  const s: Socket = createSocket("udp4");
  s.on("message", (q, r) => { const a = reply(q); if (a) s.send(a, r.port, r.address); });
  s.bind(0, HOST, () => done(s.address().port));
  ends.push(() => s.close());
});

describe("limits", () => {
  test("without permission, there is no way to ask", () => {
    for (const permission of [undefined, true, {}, { ranges: yes.ranges, covers: () => true, addresses: () => [HOST] }]) expect(() => asker({ permission: permission as any })).toThrow(/not allowed/);
    expect(() => new (Permission as any)()).toBeDefined();
  });
  test("only the permitted range, and never more than 1024 addresses", async () => {
    expect(yes.addresses()).toEqual([1, 2, 3, 4, 5, 6].map((n) => `127.0.7.${n}`));
    expect(Permission.given(["10.0.0.0/8"]).addresses()).toHaveLength(1024);
    expect(yes.covers("127.0.8.1")).toBe(false);
    const { a, sent } = asker({ at: { ping: ["true"], ports: [1] } });
    await a.sweep();
    await a.search(["127.0.8.1", "8.8.8.8", "224.0.0.251"]);
    await a.ports(["127.0.8.1", "8.8.8.8"]);
    expect(sent.map((s) => s[0]).sort()).toEqual(yes.addresses());
  }, 8000);
  test("never more than 50 in any second", async () => {
    const { a, sent } = asker({ permission: Permission.given(["127.0.6.0/25"]), at: { ping: ["true"] } });
    await a.sweep();
    expect(sent).toHaveLength(126);
    for (let i = 50; i < sent.length; i++) expect(sent[i]![2] - sent[i - 50]![2]).toBeGreaterThan(985);
  }, 8000);
  test("stops at once", async () => {
    const { a, sent, stop } = asker({ permission: Permission.given(["127.0.4.0/22"]), at: { ping: ["true"] } });
    setTimeout(() => stop.abort(), 300);
    const start = performance.now();
    await a.sweep();
    expect(performance.now() - start).toBeLessThan(1000);
    expect(sent.length).toBeLessThan(25);
  });
});

test("stopping while descriptions wait for their turn hurts nobody, and gives the turns back", async () => {
  const unhandled: unknown[] = [], note = (e: unknown) => unhandled.push(e);
  process.on("unhandledRejection", note);
  ends.push(() => process.off("unhandledRejection", note));
  const s: Socket = createSocket("udp4");
  s.on("message", (_, r) => { for (let i = 0; i < 300; i++) s.send(`HTTP/1.1 200 OK\r\nST: x\r\nLOCATION: http://${HOST}:1/${i}\r\n\r\n`, r.port, r.address); });
  await new Promise<void>((d) => s.bind(0, HOST, d));
  ends.push(() => s.close());
  const pace = new Pace(), { a, stop, sent } = asker({ pace, at: { netbios: 1, bonjour: 1, ssdp: s.address().port } });
  setTimeout(() => stop.abort(), 600);
  await a.search([HOST]).catch(() => {});
  const start = performance.now();
  await pace.turn(new AbortController().signal);
  expect(performance.now() - start).toBeLessThan(100);
  await new Promise((r) => setTimeout(r, 50));
  expect(unhandled).toEqual([]);
  expect(sent.length).toBeLessThan(10); // one device can't take everyone's turns
});

test("who is there", async () => {
  const { a, hints } = asker({ at: { ping: ["sh", "-c", `[ "$0" = ${HOST} ]`] } });
  expect(await a.sweep()).toEqual([HOST]);
  expect(hints).toEqual([{ address: HOST, from: "a ping", weight: 2 }]);
});

test("NetBIOS, Bonjour and UPnP, with the device's own description", async () => {
  const web = createServer((_, r) => r.end("<root><device><friendlyName>Bob&apos;s TV</friendlyName><modelName>M1</modelName><manufacturer>Maker</manufacturer></device></root>"));
  await new Promise<void>((d) => web.listen(0, HOST, d));
  ends.push(() => web.close());
  const http = (web.address() as { port: number }).port, entry = (n: string, use: number, flags: number) => join(n.padEnd(15, " "), [use], u16(flags));
  const netbios = await udp((q) => (q[2] === 0 ? join([0x13, 0x37, 0x84, 0, 0, 0, 0, 1, 0, 0, 0, 0, 32, ...Array(32).fill(65), 0], u16(33), u16(1), [0, 0, 0, 0], u16(65), [2], entry("DESK-PC", 0, 0x400), entry("WORKGROUP", 0, 0x8400), mac("00:00:5e:00:53:0a")) : undefined));
  const bonjour = await udp(() => answer(record("_ipp._tcp.local", 12, dnsName("P._ipp._tcp.local"), 1), record("P._ipp._tcp.local", 16, txt("ty=Printer X")), record("p.local", 1, v4(HOST))));
  const ssdp = await udp(() => Buffer.from(`HTTP/1.1 200 OK\r\nST: roku:ecp\r\nLOCATION: http://${HOST}:${http}/d.xml\r\n\r\n`));
  const { a, hints } = asker({ at: { netbios, bonjour, ssdp } });
  await a.search([HOST]);
  expect(hints).toEqual(expect.arrayContaining([expect.objectContaining({ address: HOST, mac: "00:00:5e:00:53:0a", name: "DESK-PC", kind: "computer" }), expect.objectContaining({ kind: "printer", service: "offers printing" }),
    expect.objectContaining({ kind: "media", service: "is a Roku" }), expect.objectContaining({ name: "Bob's TV", model: "M1", maker: "Maker" })]));
}, 8000);

test("web pages by their title", async () => {
  const web = createServer((_, r) => r.end("<html><title>Home Assistant</title>"));
  await new Promise<void>((d) => web.listen(0, HOST, d));
  ends.push(() => web.close());
  const { port } = web.address() as { port: number }, { a, hints } = asker({ at: { ports: [port, 1] } });
  expect(await a.ports([HOST])).toEqual([{ address: HOST, port }]);
  expect(hints).toContainEqual(expect.objectContaining({ kind: "server", service: "runs Home Assistant" }));
});
