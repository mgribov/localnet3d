import { describe, expect, test } from "vitest";
import { Capture } from "../../../inputs/capture/index.ts";
import { over4, tcp } from "../../../inputs/testing/build-captures.ts";
import { udp } from "../../../inputs/testing/build-packets.ts";
import { GATE, linesOf } from "../../../engine/src/lines.ts";
import { USUAL } from "../../../engine/src/shapes.ts";
import { NOBODY, Theater } from "./moment.ts";
import type { Profile } from "./moment.ts";

const T = 1_700_000_000_000, mac = (n: number) => `00:00:5e:00:53:0${n}`, R = "00:00:5e:00:53:01";
const profile: Profile = { inputs: ["x", "ntopng"], groups: [{ name: "LAN", ranges: ["10.0.0.0/24"], direct: true }], hosts: [{ match: mac(5), private: true, kind: "phone" }], shapes: USUAL, places: { [mac(6)]: [10, 1, 10], [mac(9)]: [20, 1, 20] },
  known: [{ id: mac(6), macs: [mac(6)], addresses: [["10.0.0.6", T + 9e9]], names: [["ntopng", "nas"]], kinds: [["x", "storage"]], first: T - 1e9, last: T + 9e9 }, { id: mac(9), macs: [mac(9)], addresses: [["10.0.0.9", T + 9e9]], names: [["x", "elsewhere"]], kinds: [], first: 1, last: T + 9e9 }, { id: mac(5), macs: [mac(5)], addresses: [["10.0.0.5", T + 9e9]], names: [["x", "anna"]], kinds: [], label: "phone 3", first: 1, last: 2 }] };
function recording(): Capture {
  const c = new Capture("test.pcap"), put = (at: number, bytes: Uint8Array, size: number) => c.add({ at: T + at, link: 1, size, bytes });
  for (let i = 0; i < 400; i++) { // 5 to 6 at a steady 80 kbit/s, 6 to the internet for the first minute, 7 appears late
    put(i * 100, over4("10.0.0.5", "10.0.0.6", 6, tcp(4000, 445, 24), mac(5)), 1000);
    if (i < 100) put(i * 100 + 3, over4("203.0.113.7", "10.0.0.6", 17, udp(443, 5000, "x"), R), 500);
  }
  for (let i = 0; i < 20; i++) put(30_000 + i * 500, over4("10.0.0.7", "10.0.0.5", 17, udp(4001, 9999, "x"), mac(7)), 100);
  for (let i = 0; i < 50; i++) put(900_000 + i * 100, over4("10.0.0.5", "10.0.0.6", 6, tcp(4000, 445, 24), mac(5)), 1000);
  c.settle();
  return c;
}
const theater = (...a: ConstructorParameters<typeof Theater>) => { const t = new Theater(...a); t.arrange(); return t; };
const plain = (x: unknown) => JSON.parse(JSON.stringify(x));

describe("a moment", () => {
  const c = recording(), th = theater(c, profile);
  test("is the same, however one got there", () => {
    const times = [0, 5000, 12_345, 30_001, 39_900, 200_000, 904_000].map((t) => T + t), once = times.map((t) => plain(theater(recording(), profile).at(t).scene));
    for (const i of [6, 0, 3, 1, 5, 2, 4, 3]) expect(plain(th.at(times[i]!).scene)).toEqual(once[i]);
  });
  test("shows the speeds of just then", () => {
    const at = (t: number): Record<string, number> => Object.fromEntries(linesOf(th.at(T + t).scene).map((l) => [l.b === GATE ? "gate" : "local", Math.round((l.rateAB + l.rateBA) / 1000)]));
    const now = at(9050);
    expect(Math.abs(now.local! - 80) + Math.abs(now.gate! - 40)).toBeLessThan(3);
    expect(at(20_000)).toEqual({ local: expect.closeTo(80, -1), gate: 0 });
    expect(at(903_000)).toEqual({ local: expect.any(Number) });
    expect(at(300_000)).toEqual({});
  });
  test("known hosts are who and where they always are, absent ones are absent, and private ones stay private", () => {
    const { scene } = th.at(T + 35_000), by = (a: string) => Object.values(scene.hosts).find((h) => h.addresses.includes(a))!;
    expect(by("10.0.0.6")).toMatchObject({ id: mac(6), label: "nas", kind: "storage", shape: "discs", state: "unwatched", faded: false });
    expect(scene.places[mac(6)]).toEqual([10, 1, 10]);
    expect(by("10.0.0.9")).toBeUndefined();
    expect(by("10.0.0.5").label).toBe("phone 3");
    expect(by("10.0.0.7").first).toBe(T + 30_000);
    expect(JSON.stringify(scene.troubles)).toBe("[]");
  });
  test("nobody moves when others appear", () => {
    const first = th.at(T + 1000).scene, later = th.at(T + 35_000).scene;
    for (const [id, p] of Object.entries(first.places)) expect(later.places[id]).toEqual(p);
    expect(Object.keys(later.places).length).toBe(Object.keys(first.places).length + 1);
    expect(Object.keys(later.places)).toContain("@owner Others");
  });
  test("a line has its details, and its packets have a host", () => {
    const l = linesOf(th.at(T + 300_000 - 270_000).scene).find((x) => x.b === GATE)!, m = th.at(T + 100_000, [l.id]);
    expect(plain(m.scene)).toEqual(plain(th.at(T + 100_000).scene)); // looking doesn't change it
    expect(Math.max(...m.detail(l.id)!.history.flat())).toBeCloseTo(40_000, -3); // a minute and a half after it ended
    expect(th.lineOf("10.0.0.6", "203.0.113.7")).toBe(l.id);
    expect(th.at(T + 9000, [l.id]).detail(l.id)!.conversations).toMatchObject([{ bytesAB: 0, bytesBA: 45_000, first: T + 3 }]);
    expect(m.hostOf("10.0.0.6")).toBe(mac(6));
  });
  test("behind the gate, hosts stand with their owner, and have lines of their own", () => {
    const t = new Theater(recording(), profile), strangers = t.strangers();
    expect(strangers).toEqual(["203.0.113.7"]);
    t.owners.set("203.0.113.7", "Amazon");
    t.arrange();
    expect(t.strangers()).toEqual([]);
    const id = `${GATE}|203.0.113.7`, m = t.at(T + 9000, [id]);
    expect(m.scene.hosts["203.0.113.7"]!.owner).toBe("Amazon");
    expect(m.scene.places["203.0.113.7"]![2]).toBeGreaterThan(80);
    expect([t.farLineOf("10.0.0.6", "203.0.113.7"), t.farLineOf("10.0.0.5", "10.0.0.6")]).toEqual([id, undefined]);
    expect(m.detail(id)!.conversations).toMatchObject([{ with: mac(6), bytesAB: 0, bytesBA: 45_000 }]);
  });
  test("works without knowing anything about the network", () => {
    const { scene } = theater(recording(), NOBODY).at(T + 9000);
    expect(Object.values(scene.hosts).map((h) => h.group).sort()).toEqual(["Internet", "Other local", "Other local"]);
    expect(linesOf(scene)).toHaveLength(2);
  });
  test("a hardware address that is learned late changes no place, and leaves nobody without one", () => {
    const c = new Capture("x"), add = (at: number, bytes: Uint8Array) => c.add({ at: T + at, link: 1, size: 100, bytes });
    add(0, over4("10.0.0.5", "10.0.0.20", 17, udp(1, 2, "x"), mac(5)));
    const th = theater(c, profile), before = th.at(T).scene, was = Object.values(before.hosts).find((h) => h.addresses.includes("10.0.0.20"))!.id;
    add(1000, over4("10.0.0.20", "10.0.0.5", 17, udp(2, 1, "x"), "00:00:5e:00:53:20"));
    th.arrange();
    const { scene } = th.at(T + 1000), h = Object.values(scene.hosts).find((x) => x.addresses.includes("10.0.0.20"))!;
    expect(scene.places[h.id]).toEqual(before.places[was]);
  });
  test("nobody takes the place of a known host, however the file is read", () => {
    const c = recording(), known = { ...profile, places: { ...theater(c, { ...profile, places: {}, known: [] }).at(c.end).scene.places } }, all = [mac(6), mac(5), mac(7)];
    const reserved = { ...profile, places: { [mac(9)]: known.places[all.find((id) => known.places[id])!]! } }, { scene } = theater(c, reserved).at(T + 35_000);
    for (const [id, p] of Object.entries(scene.places)) if (!id.startsWith("@")) expect(p).not.toEqual(reserved.places[mac(9)]);
  });
  test("known names and kinds count more than what the recording says, in the order of the live sources", () => {
    const c = new Capture("x");
    c.add({ at: T, link: 1, size: 100, bytes: over4("10.0.0.6", "10.0.0.5", 17, udp(1, 2, "x"), mac(6)) });
    const two = { ...profile, inputs: ["b", "a"], known: [{ ...profile.known[0]!, names: [["a", "atlas"], ["b", "atlas-nice"]] as [string, string][] }] }, { scene } = theater(c, two).at(T);
    expect(scene.hosts[mac(6)]!.label).toBe("atlas-nice");
    expect(scene.layers.map((l) => l.source)).toEqual(["capture"]);
    expect(scene.troubles).toEqual([]);
  });
  test("names of private hosts are replaced in texts", () => {
    const th = theater(recording(), profile);
    expect(th.discreet("DNS question: Anna.home.example.com A")).toBe("DNS question: phone 3 A");
    expect(th.discreet("DNS question: annapolis.example.com A, joanna")).toBe("DNS question: annapolis.example.com A, joanna");
  });
  test("20,000 hosts are arranged in reasonable time", () => {
    const c = new Capture("x");
    for (let i = 0; i < 20_000; i++) c.add({ at: T + i, link: 1, size: 60, bytes: over4("10.0.0.5", `10.1.${i >> 8}.${i & 255}`, 17, udp(1, 2, "x"), mac(5)) });
    const start = performance.now();
    theater(c, NOBODY);
    expect(performance.now() - start).toBeLessThan(2500);
  });
  test("one packet is a recording too", () => {
    const one = new Capture("x"); one.add({ at: T, link: 1, size: 60, bytes: over4("10.0.0.5", "10.0.0.6", 17, udp(1, 2, "x")) });
    expect(Object.keys(theater(one, NOBODY).at(T).scene.hosts)).toHaveLength(2);
    expect(one.histogram(10)[0]).toBe(60);
  });
});
