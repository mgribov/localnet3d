import { expect, test } from "vitest";
import { fact } from "../../engine/src/facts.ts";
import type { Input, InputModule } from "../../engine/src/input.ts";
import { checkContract, testContract } from "./contract.ts";
import { toy } from "./toy.ts";

type S = { bytes: number; password?: string; fail?: string };
const cases = { good: { bytes: 1000 }, bad: [{ settings: { bytes: -1 }, field: "bytes" }], broken: { refuses: { bytes: 1, fail: "nobody answers at 10.0.0.9" } } };

testContract(toy, () => cases);

/** The toy with a different `run`. */
const variant = (run: (real: Input["run"], s: S) => Input["run"]): InputModule<S> => ({
  ...toy, create: (s, c) => ({ run: run(toy.create(s, c).run, s) }),
});

test("notices a wrong source", async () => {
  const bad = variant((real) => (emit, stop) => real((f) => emit(f.map((x) => ({ ...x, source: "other" }))), stop));
  expect(await checkContract(bad, cases)).toContain("wrong source in a fact");
});

test("notices an input that ignores stop", async () => {
  const bad = variant((real, s) => (emit, stop) => (s.fail ? real(emit, stop) : (void real(emit, stop), new Promise(() => {}))));
  expect(await checkContract(bad, cases)).toContain("doesn't stop within 2 seconds");
});

test("notices a hang and silence", async () => {
  const hangs = variant((real, s) => (s.fail ? () => new Promise(() => {}) : real));
  expect(await checkContract(hangs, { ...cases, patience: 200 })).toContain("hangs when the source refuses");
  const silent = variant((real, s) => (s.fail ? async () => {} : real));
  expect(await checkContract(silent, cases)).toContain("says nothing when the source refuses");
});

test("notices a told secret and a programmer's message", async () => {
  const tells = variant((real, s) => (s.fail ? async () => { throw new Error("login as viewer:hunter2 failed"); } : real));
  expect(await checkContract(tells, { ...cases, secrets: ["hunter2"] })).toContain("tells a secret");
  const raw = variant((real, s) => (s.fail ? async () => { (undefined as any).x; } : real));
  expect((await checkContract(raw, cases)).join()).toMatch(/programmer's message/);
});

test("notices bad facts and accepted nonsense", async () => {
  const bad = variant((real) => (emit, stop) => real((f) => emit(f.map((x) => ({ ...x, bytesAB: NaN }) as any)), stop));
  expect((await checkContract(bad, cases)).join()).toMatch(/invalid traffic: bytesAB/);
  expect(await checkContract(toy, { ...cases, bad: [{ settings: { bytes: 5 }, field: "bytes" }] })).toContain("accepts wrong settings: bytes");
});

test("facts are checked closely", () => {
  const host = { fact: "host", source: "x", at: 1 };
  expect(fact.safeParse(host).success).toBe(false);
  expect(fact.safeParse({ ...host, address: "192.168.1.1" }).success).toBe(true);
  expect(fact.safeParse({ ...host, address: "fe80::1" }).success).toBe(true);
  expect(fact.safeParse({ ...host, mac: "AA:BB:CC:DD:EE:FF" }).success).toBe(false);
  expect(fact.safeParse({ ...host, address: "192.168.1.1", surprise: 1 }).success).toBe(false);
});
