/** Traffic, heard on this computer's own network port. On a mirror port or a tap that is everything, and elsewhere only what is its own. */
import { spawn } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { z } from "zod";
import type { Fact } from "../../engine/src/facts.ts";
import { defineInput, sleep } from "../../engine/src/input.ts";
import { explain, portName } from "../lib/ear.ts";
import { Meter } from "../lib/meter.ts";
import { readPcap } from "../lib/packets.ts";

const settings = z.strictObject({
  /** network port to listen on, such as eth0 */
  interface: portName,
  /** bytes of each packet that are looked at, for names. They are not kept. */
  look: z.number().int().min(64).max(65535).default(300),
});
type Settings = z.infer<typeof settings>;
const EVERY = 5000;
const read = (file: string) => { try { return readFileSync(file, "utf8").trim(); } catch { return ""; } };
/** Real network ports, also those without an address, as a port that only listens to a mirror has none. */
const ports = () => {
  try { const real = readdirSync("/sys/class/net").filter((n) => existsSync(`/sys/class/net/${n}/device`) && read(`/sys/class/net/${n}/operstate`) !== "down"); if (real.length) return real; } catch { /* not Linux */ }
  return Object.entries(networkInterfaces()).filter(([n, l]) => !/^(lo|docker|br-|veth|virbr|wg|tun|tap)/.test(n) && l?.some((i) => !i.internal)).map(([n]) => n);
};
/** How many packets tcpdump says it missed so far, in the kernel and in the network port. */
export function missedIn(text: string): number | undefined {
  const last = (what: string) => [...text.matchAll(new RegExp(`(\\d+) packets? dropped by ${what}`, "g"))].at(-1)?.[1], k = last("kernel"), i = last("interface");
  return k === undefined && i === undefined ? undefined : Number(k ?? 0) + Number(i ?? 0);
}
const virtual = () => { try { return /microsoft/i.test(readFileSync("/proc/version", "utf8")); } catch { return false; } };

/** Runs until stopped, or until tcpdump ends. `told` hears about packets that were missed. */
async function listen(s: Settings, meter: Meter, stop: AbortSignal, told: (missed: number) => void): Promise<void> {
  const child = spawn("tcpdump", ["-i", s.interface, "-U", "-B", "8192", "-s", String(s.look), "-w", "-"], { stdio: ["ignore", "pipe", "pipe"] });
  let errors = "", code: number | null = null;
  child.stderr.on("data", (d) => {
    errors = (errors + String(d)).slice(-4000);
    const missed = missedIn(errors);
    if (missed !== undefined) told(missed);
  });
  const ended = new Promise<void>((done) => { child.on("error", (e) => { errors += ` ${(e as NodeJS.ErrnoException).code ?? e.message}`; done(); }); child.on("close", (c) => { code = c; done(); }); });
  // Asked with this signal, tcpdump says how many packets it couldn't keep up with.
  const asking = setInterval(() => { child.kill("SIGUSR1"); }, 60_000), end = () => { child.kill(); };
  if (stop.aborted) end(); else stop.addEventListener("abort", end);
  try {
    for await (const r of readPcap(child.stdout)) meter.add(r);
    await ended;
    if (!stop.aborted) throw explain({ interface: s.interface }, "tcpdump", errors, code);
  } catch (e) { if (!stop.aborted) throw e; } finally { clearInterval(asking); stop.removeEventListener("abort", end); child.kill(); }
}
const macsOf = (port: string) => [...new Set([read(`/sys/class/net/${port}/address`), ...(networkInterfaces()[port] ?? []).map((i) => i.mac)])].filter((m) => /^[0-9a-f:]{17}$/.test(m));
const LITTLE = "It listens on a port that only shows its own traffic, and what is sent to everybody. Connected to a mirror port of the switch, it would see the others, too.";

export default defineInput<Settings>({
  type: "listen",
  title: "Own network port",
  provides: ["host", "traffic"],
  mode: "live",
  staleAfter: 30_000,
  settings: settings as unknown as z.ZodType<Settings>,
  secrets: [],

  setup: {
    find: async () => (virtual() ? [] : ports().map((p) => ({ text: `the traffic on this computer's own network port ${p}`, settings: { interface: p } }))),
    ask: async (prompt, start) => settings.parse({ ...start, interface: (await prompt.text("Which network port, such as eth0?", start.interface ?? ports()[0] ?? "eth0")).trim() }),
    async test(s) {
      const meter = new Meter("test", macsOf(s.interface)), stop = AbortSignal.timeout(8000);
      await listen(s, meter, stop, () => {});
      return meter.packets ? { ok: true, text: `${meter.packets} packets in 8 seconds, ${meter.foreign ? "also between others, as on a mirror port" : "only its own and those to everybody. A mirror port on the switch would show the rest"}` } : { ok: false, text: "no packets in 8 seconds. Is this the right network port?" };
    },
  },

  create(s, { id, now, log }) {
    const meter = new Meter(id, macsOf(s.interface));
    let missed = 0, before = { packets: 0, foreign: 0, missed: 0, refused: 0 }, sees: string | undefined;
    return {
      sees: () => sees,
      async run(emit, stop) {
        const over = new AbortController(), all = AbortSignal.any([stop, over.signal]);
        const telling = (async () => {
          for (let from = now(), n = 1; !all.aborted; n++) {
            await sleep(n === 1 ? 1000 : EVERY, all);
            if (all.aborted) return;
            const to = Math.max(from, now()), facts: Fact[] = meter.flush(from, to);
            from = to;
            emit(facts);
            if (n % 12) continue;
            const lost = missed - before.missed, heard = meter.packets - before.packets, others = meter.foreign - before.foreign;
            if (lost > 0) log(`missed ${lost} of ${heard + lost} packets in the last minute`);
            sees = [lost > heard * 0.01 ? `It can't keep up: ${Math.round((lost / Math.max(1, heard + lost)) * 100)}% of the packets were missed.` : "", meter.refused > before.refused + 100 ? "More new hosts or conversations came than can be shown, as in a port scan. Some are left out." : "", others > 5 || !heard ? "" : LITTLE].filter(Boolean).join(" ") || undefined;
            before = { packets: meter.packets, foreign: meter.foreign, missed, refused: meter.refused };
          }
        })();
        try { await listen(s, meter, stop, (n) => { missed = Math.max(missed, n); }); } finally { over.abort(); await telling; }
      },
    };
  },
});
