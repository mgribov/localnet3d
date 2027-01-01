import { expect, test } from "vitest";
import { Engine } from "./engine.ts";
import type { Fact } from "./facts.ts";

const T = 1_800_000_000_000, engine = (known: any[] = []) => new Engine({ inputs: [{ id: "x", title: "X", staleAfter: 1e9 }], groups: [{ name: "LAN", ranges: ["192.168.7.0/24"], direct: true }], hosts: [{ match: "10.9.9.9", name: "mine" }], known });
const ask = (to: string, back: number, port = 53, at = T): Fact => ({ fact: "traffic", source: "x", at, id: `${to} ${port}`, from: at - 1000, to: at, opener: "a", a: { address: "192.168.7.5", port: 4000, mac: "00:00:5e:00:53:05" }, b: { address: to, port }, protocol: "DNS", transport: "tcp", bytesAB: 74, bytesBA: back });

const of = (e: Engine, a: string) => Object.values(e.picture().hosts).find((h) => h.addresses.includes(a));
test("an address outside of the own networks that never answers stands apart, and says who asked for it", () => {
  const e = engine(); e.apply([ask("10.66.0.1", 0), ask("10.8.0.1", 0, 443), ask("10.66.0.1", 0, 53, T + 5000)], T + 5000); e.tick(T + 6000);
  const me = of(e, "192.168.7.5")!; expect(of(e, "10.66.0.1")).toMatchObject({ group: "Never answered", unanswered: true, askedBy: [me.id] }); expect(Object.keys(e.picture().tunnels)).toHaveLength(2); expect(me.unanswered).toBeUndefined();
  expect(me.vain).toEqual([{ address: "10.66.0.1", port: 53, transport: "tcp", first: T, last: T + 5000 }, { address: "10.8.0.1", port: 443, transport: "tcp", first: T, last: T }]);
  e.tick(T + 90_000_000); expect(of(e, "192.168.7.5")!.vain).toBeUndefined(); expect(of(e, "10.66.0.1")).toBeDefined(); e.tick(T + 8 * 86_400_000); expect(of(e, "10.66.0.1")).toBeUndefined();
});
test("who asked is remembered over a restart, also if that one turns out to have a hardware address", () => {
  const e = engine(), bare = ask("10.66.0.1", 0) as any; delete bare.a.mac; e.apply([bare], T); expect(of(e, "10.66.0.1")!.askedBy).toEqual(["192.168.7.5"]);
  e.apply([{ fact: "host", source: "x", at: T, address: "192.168.7.5", mac: "00:00:5e:00:53:05", name: "phone2", sure: true }], T + 1); expect(of(e, "10.66.0.1")!.askedBy).toEqual([of(e, "192.168.7.5")!.id]);
  const again = engine(JSON.parse(JSON.stringify(e.known()))); expect(of(again, "10.66.0.1")).toMatchObject({ unanswered: true, askedBy: [of(again, "192.168.7.5")!.id] });
});
test("once it answers it is a host like others, also after a restart", () => {
  const e = engine(); e.apply([ask("10.66.0.1", 0)], T); e.apply([ask("10.66.0.1", 60, 53, T + 5000)], T + 5000); e.tick(T + 6000);
  expect(of(e, "10.66.0.1")).toMatchObject({ group: "Other local" }); expect(of(e, "10.66.0.1")!.unanswered).toBeUndefined(); expect(of(e, "192.168.7.5")!.vain).toBeUndefined();
  expect(of(engine(JSON.parse(JSON.stringify(e.known()))), "10.66.0.1")!.unanswered).toBeUndefined();
});
test("those in the own networks, on the internet, in the settings, or that somebody checks, count as hosts all the same", () => {
  const e = engine(); e.apply([ask("192.168.7.9", 0), ask("203.0.113.9", 0), ask("10.9.9.9", 0), ask("10.1.1.1", 0), { fact: "health", source: "x", at: T, host: "10.1.1.1", state: "critical", text: "down", since: T }], T);
  expect(Object.values(e.picture().hosts).some((h) => h.unanswered)).toBe(false); expect(Object.keys(e.picture().hosts)).toHaveLength(5);
});
