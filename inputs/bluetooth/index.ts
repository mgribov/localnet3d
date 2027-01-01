/** Bluetooth, heard by a Linux computer over SSH, with a key that can do nothing else. Passes on only what devices announce to everybody. */
import { spawn } from "node:child_process";
import { z } from "zod";
import type { NearbyFact } from "../../engine/src/facts.ts";
import { defineInput, sleep } from "../../engine/src/input.ts";
import { readPcap } from "../lib/packets.ts";
import { packaged } from "../lib/how.ts";
import { MONITOR, readMonitor } from "./hci.ts";
import type { Heard } from "./hci.ts";

const settings = z.strictObject({
  /** the computer with the adapter, as user@host. Its user has to be root. */
  ssh: z.string().regex(/^[A-Za-z0-9@._:-]+$/, "not a login like root@router").refine((s) => !s.startsWith("-"), "can't start with -"),
  /** the key that can only do this, made by setup */
  key: z.string().regex(/^[^-\p{C}][^\p{C}]*$/u, "not a file name").optional(),
  /** what to call the place, such as "hall" */
  place: z.string().min(1).max(40).optional(),
});
type Settings = z.infer<typeof settings>;
const EVERY = 3000;

/**
 * Runs there. It looks for low energy devices again and again, while tcpdump tells what the adapter hears. An adapter that was off is off again
 * afterwards, which also happens when the connection breaks: tcpdump then ends, and with it the loop. After a restart of localnet3d, the old one
 * may still be at it when the new one comes. So the last one that came notes its number, and only that one switches off. btmgmt wants a terminal, hence "script".
 */
export const COMMAND = [
  "b() { timeout 14 script -qec \"btmgmt $1\" /dev/null </dev/null 2>&1; }",
  "for p in btmgmt tcpdump script; do command -v $p >/dev/null || { echo \"missing: $p\" >&2; exit 127; }; done",
  "ls /sys/class/bluetooth 2>/dev/null | grep -q hci || { echo 'no adapter' >&2; exit 3; }",
  "f=/run/localnet3d-bluetooth; on() { b info | grep -q 'current.*powered'; }",
  "if [ -e $f ] || ! on; then echo $$ >$f; fi",
  "up() { on || { b 'le on'; b 'power on'; } >/dev/null; }; up",
  "tcpdump -i bluetooth-monitor -U -s 0 -w - 2>/dev/null & t=$!",
  "while kill -0 $t 2>/dev/null; do up; b 'find -l' >/dev/null; sleep 1; done",
  "if [ \"$(cat $f 2>/dev/null)\" = $$ ]; then rm -f $f; { b 'power off'; b 'le off'; } >/dev/null; fi",
].join("; ").replaceAll("&; ", "& ");
/** The line for authorized_keys there. Inside the quotes, quotes have a stroke before them. */
export const keyLine = (publicKey: string) => `restrict,command="${COMMAND.replaceAll('"', '\\"')}" ${publicKey.trim()}`;
const remote = (s: Settings) => ["-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=2", ...(packaged() ? ["-o", "StrictHostKeyChecking=accept-new"] : []), ...(s.key ? ["-i", s.key, "-o", "IdentitiesOnly=yes", "-o", "ControlPath=none"] : []), s.ssh, COMMAND];
const placeOf = (s: Settings) => s.place ?? s.ssh.split("@").at(-1)!.split(".")[0]!;

function explain(s: Settings, errors: string): Error {
  const missing = /missing: (\w+)/.exec(errors)?.[1];
  if (/ENOENT/.test(errors)) return new Error("ssh isn't installed on this computer");
  if (missing) return new Error(`${s.ssh} needs ${missing === "btmgmt" ? "the package bluez" : missing === "script" ? "the command script, from util-linux or bsdutils" : missing}`);
  if (/no adapter/.test(errors)) return new Error(`${s.ssh} has no Bluetooth adapter`);
  if (/Host key verification failed/i.test(errors)) return new Error(`${s.ssh} isn't known yet. Log in to it once with ssh, and accept its key`);
  if (/Permission denied/i.test(errors)) return new Error(`${s.ssh} refused the login. Its line in authorized_keys is missing`);
  const last = errors.trim().split("\n").at(-1) ?? "";
  return new Error(`listening for Bluetooth on ${s.ssh} ended${last ? `: ${last.slice(0, 160)}` : ""}`);
}

/** Whether its key can also run something else, because its line there lacks the part before "ssh-ed25519". */
function isFree(s: Settings): Promise<boolean> {
  if (!s.key) return Promise.resolve(false);
  const child = spawn("ssh", [...remote(s).slice(0, -1), "echo localnet3d-free"], { stdio: ["ignore", "pipe", "ignore"] });
  return new Promise((done) => {
    const end = (free: boolean) => { clearTimeout(timer); child.kill(); done(free); }, timer = setTimeout(() => end(false), 12_000);
    child.stdout.on("data", (d) => end(String(d).startsWith("localnet3d-free"))); child.on("error", () => end(false)); child.on("close", () => end(false));
  });
}

/** What is heard, until stopped. `told` also hears of records without an announcement, which show that the adapter is at work. */
async function listen(s: Settings, stop: AbortSignal, told: (h: Heard[]) => void): Promise<void> {
  const child = spawn("ssh", remote(s), { stdio: ["ignore", "pipe", "pipe"] });
  let errors = "";
  child.stderr.on("data", (d) => { errors = (errors + String(d)).slice(-3000); });
  const ended = new Promise<void>((done) => { child.on("error", (e) => { errors += ` ${(e as NodeJS.ErrnoException).code ?? e.message}`; done(); }); child.on("close", () => done()); }), end = () => { child.kill(); };
  if (stop.aborted) end(); else stop.addEventListener("abort", end);
  try {
    for await (const r of readPcap(child.stdout)) { if (r.link !== MONITOR) throw new Error(`${s.ssh} sends something else than Bluetooth`); told(readMonitor(r.bytes)); }
    await ended;
    if (!stop.aborted) throw explain(s, errors);
  } catch (e) { if (!stop.aborted) throw e; } finally { stop.removeEventListener("abort", end); child.kill(); }
}

export default defineInput<Settings>({
  type: "bluetooth",
  title: "Bluetooth",
  provides: ["nearby"],
  mode: "live",
  staleAfter: 45_000,
  settings: settings as unknown as z.ZodType<Settings>,
  secrets: [],

  setup: {
    async ask(prompt, start, tools) {
      prompt.say("  Another Linux computer with Bluetooth listens for it, over SSH as root. It needs the package bluez, and tcpdump. What is heard belongs mostly to others, so nothing of it is stored.\n  Take an adapter that isn't used for anything else: what such a use sends comes along, and is thrown away here.");
      const ssh = (await prompt.text("Its login, such as root@router", start.ssh ?? "")).trim(), first = settings.parse({ ssh });
      const place = (await prompt.text("What to call the place", start.place ?? placeOf(first))).trim();
      if (!tools) return settings.parse({ ssh, ...(place && { place }) });
      const { key, line, install } = await tools.key("bluetooth", keyLine, ssh);
      prompt.say(`\nThis key can only listen for Bluetooth there, as long as this whole line, from its first word on, is in ~/.ssh/authorized_keys of ${ssh}:\n\n${line}\n\nIn another window, this command puts it there:\n\n${install}\n`);
      await prompt.yes("Is it there?", true);
      return settings.parse({ ssh, key, ...(place && { place }) });
    },
    async test(s) {
      if (await isFree(s)) return { ok: false, text: `the key can do anything on ${s.ssh}, because its line there lacks the part before "ssh-ed25519". Put the whole line there` };
      const seen = new Set<string>(), stop = AbortSignal.timeout(25_000);
      let records = 0;
      await listen(s, stop, (l) => { records++; for (const h of l) seen.add(h.address); });
      return records ? { ok: true, text: `hears ${seen.size} devices in 25 seconds` } : { ok: false, text: `${s.ssh} says nothing. Does its adapter work?` };
    },
  },

  create: (s, { id, now }) => ({
    async run(emit, stop) {
      const ear = placeOf(s), heard = new Map<string, { best: Heard; sum: number; n: number }>(), over = new AbortController(), all = AbortSignal.any([stop, over.signal]);
      let alive = false;
      const telling = (async () => {
        for (;;) {
          await sleep(EVERY, all);
          if (all.aborted) return;
          if (!alive) continue;
          alive = false;
          const at = now(), facts: NearbyFact[] = [{ fact: "nearby", source: id, at, ear }];
          for (const { best: { address, changing, rssi: _, ...h }, sum, n } of heard.values()) facts.push({ fact: "nearby", source: id, at, ear, address, ...(changing && { changing }), rssi: Math.round(sum / n), ...h });
          heard.clear();
          emit(facts);
        }
      })();
      try {
        await listen(s, stop, (l) => {
          alive = true;
          for (const h of l) { const old = heard.get(h.address); if (!old) { if (heard.size < 500) heard.set(h.address, { best: h, sum: h.rssi, n: 1 }); continue; } old.sum += h.rssi; old.n++; old.best = { ...h, ...(!h.name && old.best.name && { name: old.best.name }), ...(!h.maker && old.best.maker && { maker: old.best.maker }), ...(!h.beacon && old.best.beacon && { beacon: old.best.beacon }), kind: h.kind === "unknown" || h.kind === "beacon" ? old.best.kind : h.kind }; }
        });
      } finally { over.abort(); await telling; }
    },
  }),
});
