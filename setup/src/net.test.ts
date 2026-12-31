import { expect, test, vi } from "vitest";
import { Asker } from "../../inputs/discover/ask/index.ts";
import { Permission } from "../../inputs/discover/ask/permission.ts";
import { PACE, net } from "./net.ts";

const lookups: number[] = [];
vi.mock("node:dns/promises", () => ({ reverse: async () => { lookups.push(performance.now()); return ["x.example.com"]; }, lookup: async () => ({ address: "127.0.0.1" }) }));

test("everything setup sends shares one limit of 50 a second", async () => {
  const sent: number[] = [], asker = new Asker({ permission: Permission.given(["127.0.7.0/27"]), stop: new AbortController().signal, same: false, pace: PACE, emit: () => {}, sent: () => sent.push(performance.now()), at: { ping: ["true"] } });
  const start = performance.now(), many = Array.from({ length: 30 }, (_, i) => `127.0.7.${i + 1}`);
  await Promise.all([asker.sweep(), net.names(many), ...many.slice(0, 20).map((a) => net.open(a, 1))]);
  expect(sent.length + lookups.length).toBe(60);
  expect(performance.now() - start).toBeGreaterThan(79 * 20 - 15);
  const all = [...sent, ...lookups].sort((a, b) => a - b);
  for (let i = 50; i < all.length; i++) expect(all[i]! - all[i - 50]!).toBeGreaterThan(985);
}, 8000);
