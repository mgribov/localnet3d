/** The rules every input must keep. Call testContract() in the input's own test file. */
import { expect, test } from "vitest";
import { fact } from "../../engine/src/facts.ts";
import type { Fact } from "../../engine/src/facts.ts";
import type { InputModule } from "../../engine/src/input.ts";

export interface Cases<S> {
  /** settings for a source that works */
  good: S;
  /** settings that must be refused, and the name of the wrong field */
  bad: { settings: unknown; field: string }[];
  /** settings for sources that misbehave. Leave one out only if it can't happen. */
  broken: { refuses?: S; stalls?: S; nonsense?: S };
  /** texts that must never show up in a log line or message */
  secrets?: string[];
  /** how long a stalled source may take to be noticed */
  patience?: number;
  /** how long a source that works may take to deliver, if that is more than 4 seconds */
  delay?: number;
}

type Outcome = { facts: Fact[]; logs: string[]; error?: unknown; hung: boolean; took: number };

async function run<S>(module: InputModule<S>, settings: S, until: (facts: Fact[]) => boolean, limit: number): Promise<Outcome> {
  const facts: Fact[] = [], logs: string[] = [], stop = new AbortController();
  const input = module.create(settings, { id: "test-input", now: Date.now, log: (t) => logs.push(t) });
  let error: unknown, ended = false, stopped = 0;
  const running = (async () => input.run((f) => {
    facts.push(...f);
    if (until(facts) && !stop.signal.aborted) { stopped = performance.now(); stop.abort(); }
  }, stop.signal))().catch((e) => { error = e; }).finally(() => { ended = true; });
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  await Promise.race([running, wait(limit), new Promise((r) => (stop.signal.aborted ? r(0) : stop.signal.addEventListener("abort", r)))]);
  if (!ended && !stop.signal.aborted) { stopped = performance.now(); stop.abort(); }
  await Promise.race([running, wait(2000)]);
  return { facts, logs, error, hung: !ended, took: stopped ? performance.now() - stopped : 0 };
}

/** Everything wrong with an input, in words. Empty means it keeps the contract. */
export async function checkContract<S>(module: InputModule<S>, cases: Cases<S>): Promise<string[]> {
  const wrong: string[] = [], said: string[] = [];

  for (const { settings, field } of cases.bad) {
    const r = module.settings.safeParse(settings);
    if (r.success) wrong.push(`accepts wrong settings: ${field}`);
    else if (!r.error.issues.some((i) => i.path.join(".").includes(field))) wrong.push(`refuses wrong settings without naming ${field}`);
  }

  const wanted = new Set(module.provides);
  const good = await run(module, module.settings.parse(cases.good), (f) => [...wanted].every((w) => f.some((x) => x.fact === w)), cases.delay ?? 4000);
  if (good.error) wrong.push(`fails with a working source: ${message(good.error)}`);
  if (good.hung) wrong.push("doesn't stop within 2 seconds");
  for (const w of wanted) if (!good.facts.some((f) => f.fact === w)) wrong.push(`never delivers ${w}`);
  for (const f of good.facts) {
    const r = fact.safeParse(f);
    if (!r.success) { wrong.push(`invalid ${f.fact}: ${r.error.issues[0]?.path.join(".")} ${r.error.issues[0]?.message}`); break; }
  }
  if (good.facts.some((f) => f.source !== "test-input")) wrong.push("wrong source in a fact");
  if (good.facts.some((f) => !wanted.has(f.fact))) wrong.push("delivers a fact it doesn't declare");
  if (good.facts.some((f, i) => i > 0 && f.at < good.facts[i - 1]!.at)) wrong.push("`at` goes back in time");
  said.push(...good.logs);

  await Promise.all(Object.entries(cases.broken).map(async ([how, settings]) => {
    const r = await run(module, module.settings.parse(settings), () => false, cases.patience ?? 3000);
    if (r.hung) wrong.push(`hangs when the source ${how}`);
    else if (!r.error) wrong.push(`says nothing when the source ${how}`);
    else if (!(r.error instanceof Error) || message(r.error).length < 8) wrong.push(`no useful message when the source ${how}`);
    else if (/TypeError|undefined|is not a function|JSON at position|Unexpected token/.test(message(r.error)))
      wrong.push(`a programmer's message when the source ${how}: ${message(r.error)}`);
    said.push(...r.logs, message(r.error));
  }));
  for (const s of cases.secrets ?? []) if (said.some((t) => t.includes(s))) wrong.push("tells a secret");
  return wrong;
}

const message = (e: unknown) => (e instanceof Error ? `${e.name === "Error" ? "" : e.name + ": "}${e.message}` : String(e));

export function testContract<S>(module: InputModule<S>, cases: () => Cases<S> | Promise<Cases<S>>): void {
  test(`${module.type} keeps the input contract`, async () => expect(await checkContract(module, await cases())).toEqual([]), 15000);
}
