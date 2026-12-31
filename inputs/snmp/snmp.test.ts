import { createSocket } from "node:dgram";
import { expect, test } from "vitest";
import { testContract } from "../testing/contract.ts";
import { connect, makeSnmp } from "./index.ts";
import type { Connect } from "./index.ts";
import { OID, behind, portNumbers, portRows } from "./parse.ts";
import type { Column } from "./parse.ts";

const col = (o: Record<string, number | string>): Column => new Map(Object.entries(o));
const ports = [101, 102, 103];
const each = (f: (i: number) => number | string) => col(Object.fromEntries(ports.map((p, i) => [p, f(i)])));
/** Shaped like a small ProCurve: an interface that is no port, and no bridge port table. */
const WALK: Record<string, Column> = {
  [OID.descr]: new Map([["2", "IP Interface"], ...each((i) => `Port #${i + 1}`)]), [OID.type]: new Map<string, number | string>([["2", 6], ...each(() => 117)]),
  [OID.speed]: each((i) => [1e9, 1e8, 1e7][i]!), [OID.up]: each((i) => (i === 2 ? 2 : 1)), [OID.in]: each(() => 1), [OID.out]: each(() => 1),
  [OID.inErrors]: each((i) => i), [OID.outErrors]: each(() => 1), [OID.in64]: each(() => 3806379599), [OID.out64]: each((i) => (i === 1 ? 2 ** 40 : 77)),
  [OID.behind]: col({ "0.0.94.0.83.10": 1, "0.0.94.0.83.11": 1, "0.0.94.0.83.12": 2, "0.0.94.0.83.13": 0, "1.128.194.0.0.1": 1 }),
};

test("ports are numbered as printed on the switch", () => {
  expect([...portNumbers(new Map(), WALK[OID.descr]!)]).toEqual([["101", 1], ["102", 2], ["103", 3]]);
  expect(portNumbers(col({ "7": 101 }), WALK[OID.descr]!).get("101")).toBe(7);
});

test("a switch without any numbers in its names is numbered by index", () => {
  expect([...portNumbers(new Map(), col({ "4": "wan", "5": "lan" }))]).toEqual([["4", 4], ["5", 5]]);
});

test("rows hold only real ports, with the bigger counters", () => {
  const c = Object.fromEntries((["descr", "type", "speed", "up", "in", "out", "inErrors", "outErrors", "mega", "in64", "out64"] as const).map((k) => [k, WALK[OID[k]] ?? new Map()])) as any;
  const rows = portRows(c, portNumbers(new Map(), WALK[OID.descr]!));
  expect(rows.map((r) => [r.port, r.up, r.speed, r.errors, r.wrap])).toEqual([[1, true, 1e9, 1, 2 ** 32], [2, true, 1e8, 2, 2 ** 64], [3, false, 1e7, 3, 2 ** 32]]);
  expect(rows[0]!.bytesIn).toBe(3806379599);
});

test("interfaces whose numbers repeat are told apart by index", () => {
  const none = new Map(), c = { descr: col({ "2": "eth0", "3": "br0", "4": "wlan0" }), type: col({ "2": 6, "3": 6, "4": 6 }), speed: col({ "2": 1e9 }), up: none, in: none, out: none, inErrors: none, outErrors: none, mega: none, in64: none, out64: none };
  expect(portRows(c, portNumbers(new Map(), c.descr)).map((r) => [r.port, r.name])).toEqual([[2, "eth0"], [3, "br0"], [4, "wlan0"]]);
});

test("what is behind each port, without port 0 and group addresses, also from the VLAN table", () => {
  expect([...behind(WALK[OID.behind]!)]).toEqual([[1, ["00:00:5e:00:53:0a", "00:00:5e:00:53:0b"]], [2, ["00:00:5e:00:53:0c"]]]);
  expect([...behind(new Map(), col({ "2.0.0.94.0.83.10": 4 }))]).toEqual([[4, ["00:00:5e:00:53:0a"]]]);
});

const fake: Connect = (s) => {
  const wrong = s.community !== "public" ? new Error("switch doesn't answer to SNMP. Is it turned on there, and the community right?") : undefined;
  return {
    column: async (oid) => { if (wrong) throw wrong; const all: Column = (s.host === "127.0.0.2" ? undefined : WALK[oid]) ?? new Map(); return s.host === "127.0.0.3" ? new Map([...all].slice(0, 1)) : all; },
    value: async (oid) => { if (wrong) throw wrong; return oid === OID.name ? "SWITCH" : "Made-up Switch 8G"; },
    close: () => {},
  };
};
const input = makeSnmp(fake);
testContract(input, () => ({
  good: { host: "127.0.0.1", community: "public", seconds: 1 },
  bad: [{ settings: { host: "" }, field: "host" }, { settings: { host: "x", seconds: 60 }, field: "seconds" }],
  broken: { refuses: { host: "127.0.0.1", community: "hush-hush", seconds: 1 }, nonsense: { host: "127.0.0.2", community: "public", seconds: 1 }, stalls: { host: "no.such.invalid", community: "public", seconds: 1 } },
  secrets: ["hush-hush"],
}));

test("setup finds a switch by itself", async () => {
  const found = await input.setup.find!({ hosts: [{ address: "127.0.0.1", name: "sw" }, { address: "127.0.0.2" }, { address: "127.0.0.3", name: "printer" }], open: async () => true, turn: async () => {} });
  expect(found).toEqual([{ text: 'Made-up Switch 8G at sw, 3 ports, answers to "public"', settings: { host: "127.0.0.1", community: "public", seconds: 10 } }]);
});

test("a device that never answers is reported within seconds", async () => {
  const silent = createSocket("udp4").bind(0, "127.0.0.1");
  const r = connect({ host: "127.0.0.1", community: "public", seconds: 10 }, "127.0.0.1");
  await expect(r.value(OID.name)).rejects.toThrow(/doesn't answer to SNMP/);
  r.close(); silent.close();
}, 8000);

test("texts from strangers are cleaned", async () => {
  const evil: Connect = (s, a) => ({ ...fake(s, a), value: async () => "Bad\u001b[2J switch" });
  const found = await makeSnmp(evil).setup.find!({ hosts: [{ address: "127.0.0.1" }], open: async () => true, turn: async () => {} });
  expect(found[0]!.text).toMatch(/^Bad\[2J switch at/);
  expect((await makeSnmp(evil).setup.test({ host: "127.0.0.1", community: "public", seconds: 10 })).text).toMatch(/^Bad\[2J switch:/);
});

test("while looking, every packet takes a turn, and nothing is sent twice", async () => {
  // A small agent with a table of 45 rows, which takes several answers.
  const base = [1, 3, 6, 1, 2, 1, 2, 2, 1, 2], tlv = (t: number, ...b: number[]): number[] => [t, ...(b.length < 128 ? [b.length] : [0x82, b.length >> 8, b.length & 255]), ...b];
  const oid = (o: number[]) => tlv(6, 43, ...o.slice(2)), int = (n: number) => tlv(2, (n >> 8) & 127, n & 255);
  let packets = 0, turns = 0, mute = false;
  const agent = createSocket("udp4").on("message", (q, r) => {
    packets++;
    if (mute) return;
    const start = q.indexOf(Buffer.from([43, ...base.slice(2)])), last = q[start - 1]! > 9 ? q[start + 9]! : 0, id = q.subarray(q.indexOf(0xa5) + 2), idLength = id[1]!;
    const rows = Array.from({ length: 20 }, (_, i) => last + 1 + i).map((n) => (n <= 45 ? tlv(48, ...oid([...base, n]), ...tlv(4, 101)) : tlv(48, ...oid([1, 3, 6, 1, 2, 1, 2, 2, 1, 3, n]), ...int(6))));
    agent.send(Buffer.from(tlv(48, ...int(1).slice(0, 0), 2, 1, 1, ...tlv(4, ...Buffer.from("public")), ...tlv(0xa2, ...id.subarray(0, 2 + idLength), 2, 1, 0, 2, 1, 0, ...tlv(48, ...rows.flat())))), r.port, r.address);
  });
  await new Promise<void>((d) => agent.bind(0, "127.0.0.1", d));
  const r = connect({ host: "127.0.0.1", community: "public", seconds: 10 }, "127.0.0.1", async () => { turns++; }, agent.address().port);
  expect((await r.column("1.3.6.1.2.1.2.2.1.2")).size).toBe(45);
  expect(packets).toBe(3);
  expect(turns).toBe(3);
  mute = true;
  await expect(r.value(OID.name)).rejects.toThrow(/doesn't answer/);
  expect([packets, turns]).toEqual([4, 4]);
  r.close(); agent.close();
}, 8000);
