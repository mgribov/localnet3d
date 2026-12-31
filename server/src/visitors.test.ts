import { expect, test } from "vitest";
import type { Fact } from "../../engine/src/facts.ts";
import { ends, follow, up, wait } from "./testing.ts";
import { Visitors, realAddress } from "./visitors.ts";

const flow = (a: string, b: string, portB = 443): Fact => ({ fact: "traffic", source: "demo-traffic", at: Date.now(), id: `${a} ${b} ${portB}`, from: Date.now() - 1000, to: Date.now(), a: { address: a, port: 50000 }, b: { address: b, port: portB }, protocol: "TLS", transport: "tcp", bytesAB: 1000, bytesBA: 1000 });

test("only a proxy on this computer may say who somebody is", () => {
  expect(realAddress("127.0.0.1", "203.0.113.5")).toBe("203.0.113.5"); expect(realAddress("::ffff:127.0.0.1", "2001:DB8::5")).toBe("2001:db8::5");
  expect(realAddress("198.51.100.7", "203.0.113.5")).toBe("198.51.100.7"); expect(realAddress("::ffff:198.51.100.7", undefined)).toBe("198.51.100.7");
  for (const odd of ["", "<b>", "1".repeat(99), ["203.0.113.5"]]) expect(realAddress("127.0.0.1", odd)).toBe("127.0.0.1");
});
test("a visitor from the internet leaves no trace, for an hour longer than they stay", () => {
  let now = 1e12; const v = new Visitors(["10.0.0.0/24", "2001:db8:1::/64"], 8420), one = v.join("203.0.113.5", () => now), two = v.join("203.0.113.5", () => now);
  const seen = (a: string, b: string, p?: number) => v.allows(flow(a, b, p), now);
  expect([seen("203.0.113.5", "10.0.0.1"), seen("10.0.0.1", "203.0.113.5"), seen("203.0.113.6", "10.0.0.1"), v.allows({ fact: "host", source: "x", at: 1, address: "203.0.113.5" }, now)]).toEqual([false, false, true, false]);
  one(); now += 9e6; expect(seen("203.0.113.5", "10.0.0.1")).toBe(false);
  two(); now += 3e6; expect(seen("203.0.113.5", "10.0.0.1")).toBe(false); now += 1e6; expect(seen("203.0.113.5", "10.0.0.1")).toBe(true);
});
test("a device of the own network stays, without its way to the page", () => {
  const v = new Visitors(["10.0.0.0/24", "2001:db8:1::/64"], 8420); v.join("10.0.0.5"); v.join("2001:db8:1::5"); v.join("127.0.0.1");
  expect([v.allows(flow("10.0.0.5", "10.0.0.9", 8420)), v.allows(flow("10.0.0.5", "203.0.113.9")), v.allows(flow("2001:db8:1::5", "203.0.113.9")), v.hides("10.0.0.5")]).toEqual([false, true, true, false]);
});
test("nothing that a page gets holds the address of another visitor, also if it was known before", async () => {
  const s = await up(), friend = "203.0.113.77", other = "203.0.113.78";
  s.runner.take("demo-traffic", [flow(friend, "10.0.0.1"), flow(other, "10.0.0.1")]);
  await wait(200);
  const early = follow(s.live); await wait(300); expect(Object.keys(early.scene!.hosts)).toEqual(expect.arrayContaining([friend, other])); early.ws.terminate();
  s.runner.events.push({ n: 1e6, event: { at: Date.now(), key: "k", type: "spike", text: `${friend} was busy`, host: friend, line: `${friend}|10.0.0.1` } });
  const f = follow(s.live, { "x-real-ip": friend }), a = follow(s.live);
  await wait(300);
  s.runner.take("demo-traffic", [flow(friend, "10.0.0.1"), flow(other, "10.0.0.1")]);
  a.ws.send(JSON.stringify({ type: "profile" })); a.ws.send(JSON.stringify({ type: "me", room: "", name: "anna", state: "here", at: [0, 0, 0], yaw: 0, pitch: 0, far: false }));
  await wait(900);
  expect(a.got.some((m: any) => m.type === "profile")).toBe(true);
  for (const p of [a, f]) expect(JSON.stringify(p.got)).not.toContain(friend);
  expect(JSON.stringify(a.got)).toContain(other);
  ends.push(() => f.ws.terminate());
});
