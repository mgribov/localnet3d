import { describe, expect, test } from "vitest";
import type { Hint } from "./hint.ts";
import { clean } from "../../engine/src/text.ts";
import { Findings, makerOf } from "./hints.ts";

const A = "00:00:5e:00:53:0a", EPSON = "dc:cd:2f:00:53:01", MADE_UP = "02:00:5e:00:53:01", T = 1_800_000_000_000, at = "10.0.0.5";
const facts = (hints: Partial<Hint>[], order = (l: Partial<Hint>[]) => l) => { const f = new Findings(["10.0.0.0/24"]); for (const h of order(hints)) f.add({ from: "Bonjour", weight: 5, mac: A, address: at, ...h }, T); return f.facts("d", T); };

describe("weighing", () => {
  test("a printer, and why", () => {
    const [f] = facts([{ mac: EPSON, kind: "printer", service: "offers printing", weight: 9 }, { mac: EPSON, name: "office", weight: 6 }]);
    expect(f).toMatchObject({ mac: EPSON, address: at, name: "office", kind: "printer", maker: "Seiko Epson" });
    expect(f!.why).toBe("it offers printing, over Bonjour; its maker is Seiko Epson");
  });
  test("reasons read like sentences", () => {
    expect(facts([{ service: "accepts SSH", from: "asking" }, { service: "runs Pi-hole", from: "its web page", kind: "server", weight: 6 }])[0]!.why).toMatch(/^it runs Pi-hole; it accepts SSH/);
  });
  test("the stronger hint decides, in any order", () => {
    const hints: Partial<Hint>[] = [{ kind: "computer", weight: 4, name: "x" }, { kind: "media", service: "plays media (Chromecast)", weight: 9 }, { name: "Kitchen speaker", weight: 8 }, { kind: "server", weight: 2 }];
    const one = facts(hints), two = facts(hints, (l) => [...l].reverse());
    expect(one).toEqual(two);
    expect(one[0]).toMatchObject({ kind: "media", name: "Kitchen speaker" });
  });
  test("an access point that also serves media is still network gear", () => {
    expect(facts([{ kind: "server", service: "serves media (UPnP)", weight: 5 }, { kind: "network", weight: 6 }])[0]!.kind).toBe("network");
  });
  test("an address first known alone joins its device", () => {
    const l = facts([{ mac: undefined, kind: "router", service: "is the way out of this network", from: "DHCP", weight: 9 }, { from: "ARP" }]);
    expect(l).toEqual([expect.objectContaining({ mac: A, address: at, kind: "router" })]);
  });
  test("an address that moves leaves the old device", () => {
    const l = facts([{}, { mac: EPSON }]);
    expect(l.filter((f) => f.address === at).map((f) => f.mac)).toEqual([EPSON]);
  });
  test("distant addresses, groups and nonsense are ignored", () => {
    expect(facts([{ mac: undefined, address: "192.0.2.9" }, { mac: undefined, address: "224.0.0.251" }, { mac: "ff:ff:ff:ff:ff:ff", address: undefined }, { mac: undefined, address: "10.0.0.255" }])).toEqual([]);
  });
  test("a telling name is the last resort", () => {
    const named = (name: string) => { const [f] = facts([{ name }]); return [f!.kind, f!.why]; };
    expect(named("anna-phone.home.example.com")).toEqual(["phone", "it is called anna-phone"]);
    for (const [n, k] of [["Bobs-iPad", "phone"], ["Annas-iMac", "computer"], ["living-room-tv", "media"], ["office-printer", "printer"], ["core-switch", "network"], ["megaphone", undefined], ["headphones-case", undefined], ["tvs", undefined]]) expect([n, named(n!)[0]]).toEqual([n, k]);
    expect(facts([{ name: "old-phone" }, { kind: "server", weight: 1 }])[0]!.kind).toBe("server");
  });
  test("a device is only as fresh as the last time it was heard", () => {
    const f = new Findings(["10.0.0.0/24"]), later = T + 3 * 86_400_000;
    f.add({ mac: A, address: at, from: "ARP", weight: 5 }, T);
    f.add({ mac: A, address: "10.0.0.6", from: "ARP", weight: 5 }, T + 1000);
    f.add({ mac: EPSON, from: "ARP", weight: 5 }, T + 2000);
    expect(f.facts("d", later).map((x) => [x.address ?? x.mac, x.at])).toEqual([[at, T], ["10.0.0.6", T + 1000], [EPSON, T + 2000]]);
  });
  test("a flood of made-up devices ends somewhere, and quickly, and known ones stay", () => {
    const f = new Findings(["10.0.0.0/24"]), start = performance.now(), mac = (i: number) => `02:00:${[i >> 24, i >> 16, i >> 8, i].map((x) => (x & 255).toString(16).padStart(2, "0")).join(":")}`;
    f.add({ mac: A, address: at, from: "ARP", weight: 5 }, T);
    for (let i = 0; i < 40_000; i++) f.add({ mac: mac(i), address: `10.0.0.${1 + (i % 200)}`, from: "ARP", weight: 5 }, T + i);
    expect(performance.now() - start).toBeLessThan(1500);
    expect(f.size).toBeLessThanOrEqual(2048);
    expect(f.facts("d", T).some((x) => x.mac === A)).toBe(true);
    f.add({ mac: EPSON, from: "ARP", weight: 5 }, T + 2 * 86_400_000); // room again, once others have been silent for a day
    expect(f.facts("d", T).some((x) => x.mac === EPSON)).toBe(true);
  });
  test("no control characters in reasons", () => {
    expect(facts([{ service: 'has a web page, "\u001b[2Jx"', from: "asking", kind: "server" }])[0]!.why).toMatch(/^it has a web page, "\[2Jx"/);
  });
  test("only changes are repeated, when asked", () => {
    const f = new Findings(["10.0.0.0/24"]);
    f.add({ mac: A, address: at, from: "ARP", weight: 5 }, T);
    expect([f.facts("d", T, false).length, f.facts("d", T, false).length, f.facts("d", T).length]).toEqual([1, 0, 1]);
  });
});

test("names from strangers", () => {
  expect(clean("evil\u202e\u0000\u001b[31m name\n")).toBe("evil[31m name");
  expect(clean("x".repeat(200))).toHaveLength(63);
  expect(clean(" \u0007 ")).toBeUndefined();
  expect(facts([{ name: "0123456789abcdef0123", weight: 9 }, { name: "0123456789ABCDEF-0000000000000001" }, { name: "AB1234CDEFGH", weight: 9 }, { name: "lamp", weight: 1 }])[0]!.name).toBe("lamp");
});
test("makers, but not of made-up addresses", () => {
  expect(makerOf(EPSON)).toMatch(/Epson/);
  expect(makerOf(MADE_UP)).toBeUndefined();
});
