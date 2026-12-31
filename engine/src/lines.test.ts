import { expect, test } from "vitest";
import { GATE, detailOf, farLinesOf, linesOf, membersOf } from "./lines.ts";
import { T, engine, flow, health, hostBy, say } from "./testing.ts";

const scene = () => {
  const e = engine();
  say(e, T, health({ host: "203.0.113.7" }),
    flow("192.168.7.5:40000", "203.0.113.1:443", { bytesAB: 1000, bytesBA: 5000 }), flow("203.0.113.2:443", "192.168.7.5:40001", { opener: "b", bytesAB: 2000, bytesBA: 100, protocol: "QUIC.YouTube" }),
    flow("192.168.7.5:40002", "203.0.113.7:22", { protocol: "SSH" }), flow("192.168.7.5:40003", "192.168.7.9:53", { protocol: "DNS" }), flow("203.0.113.1:1", "203.0.113.2:2"));
  return { e, p: e.picture(), five: hostBy(e, "192.168.7.5")!.id };
};
test("one line per pair, and one per host for the internet behind the gate", () => {
  const { p, five } = scene(), lines = linesOf(p), gate = lines.find((l) => l.b === GATE)!;
  expect(lines).toHaveLength(2); // the gate and the local one
  expect(gate).toMatchObject({ id: `${five}|${GATE}`, a: five, count: 3, rateAB: (2100 * 8000) / 5000, rateBA: (8000 * 8000) / 5000, stale: false });
  expect(gate.protocols.map((x) => x.protocol)).toEqual(["TLS", "QUIC.YouTube", "SSH"]);
  expect(gate.parts.map((x) => [x.side, x.port, x.ab, x.ba])).toEqual([["b", 443, 1600, 8000], ["b", 443, 160, 3200], ["b", 22, 1600, 1600]]);
  expect(lines.filter((l) => l.b !== GATE).every((l) => p.tunnels[l.id])).toBe(true);
  expect(gate.tunnels).toHaveLength(3);
});
test("the members of a line are found by its id, also on the server", () => {
  const { p } = scene();
  for (const l of linesOf(p)) expect(membersOf(l.id, p).sort()).toEqual([...l.tunnels].sort());
  expect(membersOf("nobody|@internet", p)).toEqual([]);
  expect(membersOf("", p)).toEqual([]);
});
test("the details of a line are those of its members, seen from the same side", () => {
  const { e, p, five } = scene(), d = detailOf(`${five}|${GATE}`, p, (id) => e.detail(id))!;
  expect([d.total, d.partners]).toEqual([3, 3]);
  expect(d.conversations.map((c) => [p.hosts[c.with]!.addresses[0], c.rateAB, c.rateBA])).toEqual([["203.0.113.1", 1600, 8000], ["203.0.113.2", 160, 3200], ["203.0.113.7", 1600, 1600]].sort((a, b) => Number(b[1]) + Number(b[2]) - Number(a[1]) - Number(a[2])));
  const sum = d.history.reduce((n, [x, y]) => [n[0] + x * 5 / 8, n[1] + y * 5 / 8], [0, 0]);
  expect(sum.map(Math.round)).toEqual([2100, 8000]);
  expect(detailOf("gone|x", p, (id) => e.detail(id))).toBeUndefined();
});

test("a partner that has gone quiet still counts in the last 10 minutes of the gate", () => {
  const { e, five } = scene();
  for (let t = 5; t <= 90; t += 5) say(e, T + t * 1000, flow("192.168.7.5:40002", "203.0.113.9:53", { at: T + t * 1000, from: T + t * 1000 - 5000, to: T + t * 1000, bytesAB: 10, bytesBA: 10 }));
  e.tick(T + 90_000);
  const p = e.picture(), d = detailOf(`${five}|${GATE}`, p, (id) => e.detail(id), e.past())!;
  expect(Object.values(p.tunnels)).toHaveLength(1);
  expect(Math.max(...d.history.map(([, back]) => back))).toBeGreaterThanOrEqual(11_200);
  expect(d.total).toBe(1);
});

test("behind the gate, one line for each internet host, and both sides add up", () => {
  const { e, p } = scene();
  say(e, T, flow("192.168.7.9:40009", "203.0.113.1:443", { bytesAB: 50, bytesBA: 70 }));
  const q = e.picture(), far = farLinesOf(q), near = linesOf(q).filter((l) => l.b === GATE), sum = (l: typeof far) => [l.reduce((n, x) => n + x.rateAB, 0), l.reduce((n, x) => n + x.rateBA, 0)];
  expect(far.map((l) => [l.a, q.hosts[l.b]!.addresses[0], l.tunnels.length])).toEqual([[GATE, "203.0.113.1", 2], [GATE, "203.0.113.2", 1], [GATE, "203.0.113.7", 1]]);
  expect(sum(far)).toEqual(sum(near));
  const one = far[0]!, d = detailOf(one.id, q, (id) => e.detail(id))!;
  expect([one.rateAB, one.rateBA]).toEqual([(1050 * 8000) / 5000, (5070 * 8000) / 5000]);
  expect(membersOf(one.id, q)).toEqual(one.tunnels);
  expect(d.conversations.map((c) => [q.hosts[c.with]!.addresses[0], c.rateAB, c.rateBA])).toEqual([["192.168.7.5", 1600, 8000], ["192.168.7.9", 80, 112]]);
  expect(farLinesOf(p).every((l) => l.parts.every((x) => x.side === "b"))).toBe(true);
});
