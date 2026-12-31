import { describe, expect, test } from "vitest";
import type { Line } from "../../engine/src/lines.ts";
import { GATE, farLinesOf, linesOf } from "../../engine/src/lines.ts";
import { aimLine, arcPoint, radiusOf } from "./arc.ts";
import { forward, look } from "./flight.ts";
import { aged, successor, successorLine } from "./follow.ts";
import { cablesOf, plugsOf } from "./lenses.ts";
import { apply, involved, isActive, only, suggest, words } from "./filter.ts";

const line = (a: string, b: string, more: Partial<Line> = {}): Line => ({ id: `${a}|${b}`, a, b, rateAB: 1e6, rateBA: 3e6, kind: "web", count: 1, last: 0, stale: false, tunnels: [`${a}|${b}`],
  protocols: [{ protocol: "TLS.Amazon", kind: "web", share: 0.75 }, { protocol: "DNS", kind: "names", share: 0.25 }], parts: [{ side: "b", port: 443, transport: "tcp", protocol: "TLS.Amazon", kind: "web", ab: 0.9e6, ba: 2.1e6 }, { side: "b", port: 53, transport: "udp", protocol: "DNS", kind: "names", ab: 0.1e6, ba: 0.9e6 }], ...more });
const scene = { hosts: { a: { label: "atlas", group: "LAN" }, b: { label: "db", group: "Servers" }, c: { label: "cam", group: "LAN" } } } as any;
const lines = [line("a", "b"), line("c", GATE, { protocols: [{ protocol: "QUIC", kind: "web", share: 1 }], parts: [{ transport: "udp", protocol: "QUIC", kind: "web", ab: 1000, ba: 0 }], rateAB: 1000, rateBA: 0 }), line("a", "c", { kind: "remote", protocols: [{ protocol: "SSH", kind: "remote", share: 0 }], parts: [{ side: "a", port: 22, transport: "tcp", protocol: "SSH", kind: "remote", ab: 0, ba: 0 }], rateAB: 0, rateBA: 0 })];
/** as the page does it: tunnels first, then lines */
const tunnels = { "a|b": { ...lines[0]!, source: "x" }, "a|c": { ...lines[2]!, source: "x" }, "c|i": { ...lines[1]!, id: "c|i", b: "i", source: "x" } }, whole = { hosts: { ...scene.hosts, i: { label: "web", group: "Internet" } }, tunnels } as any;
const ids = (f: object) => apply(linesOf(only(whole, f)), f).map((l) => l.id).sort((x, y) => lines.findIndex((l) => l.id === x) - lines.findIndex((l) => l.id === y));

describe("filters", () => {
  test("each one, and only the matching share of the speed", () => {
    expect(ids({})).toEqual(lines.map((l) => l.id));
    expect(apply(lines, { kind: "names" })).toMatchObject([{ id: "a|b", rateAB: 0.1e6, rateBA: 0.9e6, kind: "names", protocols: [{ protocol: "DNS", share: 1 }], parts: [{ port: 53 }] }]);
    expect(apply(lines, { port: 53 })[0]!.kind).toBe("names");
    expect(ids({ kind: "remote" })).toEqual(["a|c"]); // quiet now, and still there
    expect(ids({ protocol: "tls" })).toEqual(["a|b"]);
    expect(ids({ protocol: "Amazon" })).toEqual(["a|b"]);
    expect(ids({ port: 53 })).toEqual(["a|b"]);
    expect(ids({ group: "Servers" })).toEqual(["a|b"]);
    expect(ids({ group: "Internet" })).toEqual(["c|@internet"]);
    expect(ids({ host: "c" })).toEqual(["c|@internet", "a|c"]);
    expect(ids({ min: 10_000 })).toEqual(["a|b"]);
  });
  test("together they have to hold for the same conversations", () => {
    expect(ids({ kind: "names", port: 443 })).toEqual([]);
    expect(ids({ protocol: "TLS", port: 53 })).toEqual([]);
    expect(ids({ protocol: "TLS", port: 443, kind: "web" })).toEqual(["a|b"]);
  });
  test("together, and with nothing left", () => {
    expect(ids({ host: "a", kind: "web", min: 2.9e6 })).toEqual(["a|b"]);
    expect(ids({ host: "a", kind: "web", min: 3.1e6 })).toEqual([]);
    expect(ids({ host: "gone" })).toEqual([]);
  });
  test("mean the same on both sides of the gate", () => {
    const far = (f: object) => apply(farLinesOf(only(whole, f)), f).map((l) => l.id);
    expect([far({}), far({ host: "c" }), far({ host: "a" }), far({ group: "LAN" }), far({ group: "Servers" }), far({ kind: "web" }), far({ host: "i" }), ids({ host: "i" })]).toEqual([["@internet|i"], ["@internet|i"], [], ["@internet|i"], [], ["@internet|i"], ["@internet|i"], ["c|@internet"]]);
  });
  test("in words", () => {
    expect(words({ kind: "names", port: 53, min: 1e6, host: "a", group: "LAN" }, scene)).toBe("only names, port 53, group LAN, atlas, above 1 Mbit/s");
    expect(words({ host: "gone" }, scene)).toBe("only a host that has gone");
    expect([isActive({}), isActive({ port: 53 }), isActive({ kind: undefined })]).toEqual([false, true, false]);
  });
  test("hosts that take part", () => {
    expect([...involved(apply(lines, { port: 53 }), { port: 53, host: "c" })].sort()).toEqual(["a", "b", "c"]);
  });
  test("offered while searching", () => {
    expect(suggest("443", lines)).toEqual([{ text: "Only port 443", filter: { port: 443 } }]);
    expect(suggest("dns", lines)).toContainEqual({ text: "Only DNS", filter: { protocol: "DNS" } });
    expect(suggest("rem", lines)).toEqual([{ text: "Only remote access", filter: { kind: "remote" } }]);
    for (const t of ["", "70000", "0", "10.0.5.1", "zzz"]) expect(suggest(t, lines)).toEqual([]);
  });
});

describe("arcs", () => {
  test("from end to end, rising in between", () => {
    expect(arcPoint([0, 0, 0], [40, 2, 0], 0)).toEqual([0, 0, 0]);
    expect(arcPoint([0, 0, 0], [40, 2, 0], 1)).toEqual([40, 2, 0]);
    expect(arcPoint([0, 0, 0], [40, 2, 0], 0.5)[1]).toBeGreaterThan(2);
  });
  test("aiming finds the tunnel under the pointer, along all of it", () => {
    const list = [{ id: 1, from: [-20, 0, 0], to: [20, 0, 0], radius: 0.1 }, { id: 2, from: [-20, 0, 30], to: [20, 10, 30], radius: 0.1 }] as any[], eye: [number, number, number] = [0, 20, -50];
    for (const l of list) for (const t of [0.1, 0.33, 0.5, 0.77]) { const hit = aimLine(eye, forward(look(eye, arcPoint(l.from, l.to, t))), list)!; expect(hit.line.id).toBe(l.id); expect(Math.abs(hit.t - t)).toBeLessThan(0.05); }
    expect(aimLine(eye, [0, 1, 0], list)).toBeUndefined();
    expect(aimLine(eye, forward(look(eye, [0, -8, 0])), list)).toBeUndefined();
  });
  test("wider with speed, never without end", () => {
    const r = [0, 1e3, 1e6, 1e9, 1e12].map(radiusOf);
    expect([...r].sort((a, b) => a - b)).toEqual(r);
    expect(r[0]).toBeGreaterThan(0);
    expect(r[4]).toBeLessThan(1);
  });
});

describe("lenses", () => {
  const serves = (port: number, clients = 1, protocol = "X") => ({ port, clients, protocol, transport: "tcp", kind: "other" }) as any;
  test("services are plugs around their host, without passing client ports", () => {
    const p = plugsOf({ serves: [serves(53, 9, "DNS"), serves(62704, 1, "STUN"), serves(8001, 1, "HTTP.API"), serves(40000, 5, "Unknown")] }, [10, 0, 0], 2);
    expect(p.map((x) => x.text)).toEqual(["DNS 53", "HTTP 8001", "tcp 40000"]);
    for (const x of p) expect(Math.hypot(x.at[0] - 10, x.at[2])).toBeCloseTo(3.6);
    expect(plugsOf({ serves: Array.from({ length: 30 }, (_, i) => serves(1 + i, i)) }, [0, 0, 0], 2)).toHaveLength(8);
  });
  const port = (n: number, hosts: string[], more = {}) => ({ id: `sw ${n}`, device: "sw", port: n, name: "", up: true, speed: 1e9, errors: 0, hosts, stale: false, ...more });
  const wired = (ports: any[], troubles: any[] = []) => cablesOf({ ports: Object.fromEntries(ports.map((p) => [p.id, p])), troubles, hosts: Object.fromEntries(["sw", "ap", "pc", "tv", "cam", "sw2"].map((id) => [id, { id, label: id, kind: id === "ap" ? "network" : "computer" }])) } as any);
  test("cables end at the host that is alone, or at what spreads the others", () => {
    expect(wired([port(1, ["tv", "ap", "cam"]), port(2, ["pc"], { errors: 3 }), port(3, []), port(4, ["gone"])]).map((c) => [c.from, c.to, c.text, c.bad, c.shared])).toEqual([
      ["sw", "ap", "port 1, 1 Gbit/s", false, false], ["ap", "tv", undefined, false, true], ["ap", "cam", undefined, false, true], ["sw", "pc", "port 2, 1 Gbit/s, 3 errors", true, false]]);
  });
  test("a slow link is bad, and hosts without anything between them all hang on the port", () => {
    expect(wired([port(5, ["pc"], { speed: 1e8 })], [{ type: "link", host: "pc" }])[0]).toMatchObject({ bad: true, text: "port 5, 100 Mbit/s" });
    expect(wired([port(1, ["tv", "cam"])]).map((c) => c.from)).toEqual(["sw", "sw"]);
  });
});

describe("panels follow what they are about", () => {
  const h = (id: string, macs: string[], addresses: string[]) => ({ id, macs, addresses }) as any;
  const before = { x: h("x", [], ["10.0.0.5"]), y: h("y", ["m1"], ["10.0.0.6"]), gone: h("gone", [], ["10.0.0.7"]) };
  const after = { y: h("y", ["m1"], ["10.0.0.6"]), m2: h("m2", ["m2"], ["10.0.0.5", "fe80::1"]) };
  test("a host that was recognized as another one", () => {
    expect([successor("x", before, after), successor("y", before, after), successor("gone", before, after), successor("never", before, after)]).toEqual(["m2", "y", undefined, undefined]);
  });
  test("a line, whose ends may change sides", () => {
    expect(successorLine("x|y", before, after, new Set(["m2|y"]))).toBe("m2|y");
    expect(successorLine("x|y", before, after, new Set(["y|m2"]))).toBe("y|m2");
    expect(successorLine(`x|${GATE}`, before, after, new Set([`m2|${GATE}`]))).toBe(`m2|${GATE}`);
    expect(successorLine("gone|y", before, after, new Set(["m2|y"]))).toBeUndefined();
    expect(successorLine("x|y", before, after, new Set())).toBeUndefined();
  });
  test("without a connection, everything is old", () => {
    const s = aged({ hosts: { a: { id: "a", stale: false, serves: [{ port: 1, stale: false }] } }, tunnels: { t: { stale: false } }, ports: { p: { stale: false } } } as any) as any;
    expect([s.hosts.a.stale, s.hosts.a.serves[0].stale, s.tunnels.t.stale, s.ports.p.stale]).toEqual([true, true, true, true]);
  });
});
