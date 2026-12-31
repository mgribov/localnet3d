import { networkInterfaces } from "node:os";
import { z } from "zod";
import { inRange, toRange } from "../../engine/src/addresses.ts";
import { defineInput, sleep } from "../../engine/src/input.ts";
import { earSettings, freeText, isFree, openEar } from "../lib/ear.ts";
import { decode } from "../lib/packets.ts";
import { Asker } from "./ask/index.ts";
import type { AskOptions } from "./ask/index.ts";
import { Permission } from "./ask/permission.ts";
import { heard } from "./heard/index.ts";
import { Findings } from "./hints.ts";

const settings = z.strictObject({
  /** the networks whose devices announce themselves here */
  ranges: z.array(z.string().refine((r) => toRange(r) !== undefined, "not a range like 192.168.1.0/24")).min(1),
  /** where to listen */
  ear: earSettings.optional(),
  /** true only after a yes in setup: may it also send questions to these ranges? */
  ask: z.boolean().default(false),
  /** minutes between looking for new addresses, 0 for only once */
  again: z.number().min(0).max(1440).default(10),
}).refine((s) => s.ear || s.ask, { error: "needs an ear, or permission to ask", path: ["ear"] });
type Settings = z.infer<typeof settings>;

/** Whether this computer is on one of the networks itself. */
export const isOn = (ranges: string[]) => Object.values(networkInterfaces()).flat().some((i) => i && !i.internal && ranges.some((r) => inRange(i.address, toRange(r)!)));

/** What is known, and when it last asked. Kept over a restart after a failure, or every failure would start a new round of questions. */
const memory = new Map<string, { findings: Findings; asked: Set<string>; last: number; /** a whole round is behind it */ done: boolean; for: string }>();

/** One round: who is there, and for those not asked before, what they are. */
export async function askRound(o: Omit<AskOptions, "permission" | "same">, ranges: string[], asked: Set<string>, extra: string[] = []): Promise<void> {
  const asker = new Asker({ ...o, permission: Permission.given(ranges), same: isOn(ranges) });
  const there = [...new Set([...(await asker.sweep()), ...extra])].filter((a) => !asked.has(a));
  if (there.length) await Promise.all([asker.names(there), asker.search(there), asker.ports(there)]);
  if (o.stop.aborted) throw new Error("stopped"); // then they are asked again
  for (const a of there) asked.add(a);
}

export default defineInput<Settings>({
  type: "discover",
  title: "Discovery",
  provides: ["host"],
  mode: "live",
  staleAfter: 60_000,
  settings: settings as unknown as z.ZodType<Settings>,
  secrets: [],

  setup: {
    async ask(prompt, start) {
      const where = await prompt.text("Listen on which network port here, or through which computer (user@host:port)", start.ear?.ssh ? `${start.ear.ssh}:${start.ear.interface ?? ""}` : start.ear?.interface ?? "eth0");
      const [, ssh, port] = where.match(/^(\S+@[^:\s]+)(?::(\S*))?$/) ?? [], ear = ssh ? { ssh, ...(port && { interface: port }), ...(start.ear?.key && { key: start.ear.key }) } : { interface: where };
      return settings.parse({ ranges: start.ranges ?? [await prompt.text("Address range", "192.168.1.0/24")], ear, ask: start.ask ?? false });
    },
    async test(s) {
      if (!s.ear) return { ok: true, text: "asks, but doesn't listen" };
      if (await isFree(s.ear)) return { ok: false, text: freeText(s.ear) };
      const findings = new Findings(s.ranges), stop = AbortSignal.timeout(12_000);
      let packets = 0;
      for await (const r of openEar(s.ear, stop)) { packets++; const p = decode(r); if (p) for (const h of heard(p)) findings.add(h, r.at); }
      return packets ? { ok: true, text: `heard ${findings.size} devices in 12 seconds` } : { ok: false, text: "heard nothing in 12 seconds. Is this the right network port?" };
    },
  },

  create: (s, { id, now, log }) => ({
    async run(emit, stop) {
      const key = JSON.stringify([s.ranges, s.ask]), old = memory.get(id), m = old?.for === key ? old : { findings: new Findings(s.ranges), asked: new Set<string>(), last: 0, done: false, for: key };
      memory.set(id, m);
      const ended = new AbortController(), all = AbortSignal.any([stop, ended.signal]);

      const listening = (async () => {
        if (!s.ear) return sleep(2 ** 31 - 1, all);
        for await (const r of openEar(s.ear, all)) { const p = decode(r); if (p) for (const h of heard(p)) m.findings.add(h, now()); }
      })();
      const asking = (async () => {
        while (s.ask && !all.aborted && (s.again || !m.done)) {
          const wait = m.last ? m.last + s.again * 60_000 - now() : 0;
          if (wait > 0) await sleep(wait, all);
          if (all.aborted) return;
          m.last = now();
          await askRound({ stop: all, emit: (l) => { for (const h of l) m.findings.add(h, now()); } }, s.ranges, m.asked).then(() => { m.done = true; }).catch((e) => { if (!all.aborted) log(`asking ended early: ${(e as Error).message}`); });
          if (!s.again && !m.done) return;
        }
      })();
      const telling = (async () => {
        for (let n = 0; !all.aborted; n++) {
          await sleep(n ? 3000 : 700, all);
          // Changes at once, and everything once a minute. Nothing new is said too, so that silence means trouble.
          if (!all.aborted) emit(m.findings.facts(id, now(), n % 20 === 0));
        }
      })();
      try { await listening; } finally { ended.abort(); await Promise.allSettled([asking, telling]); }
    },
  }),
});
