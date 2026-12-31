/** Where packets come from: the network port of this computer, or tcpdump on another one, over SSH. Listening sends nothing. */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import type { ChildProcess } from "node:child_process";
import { z } from "zod";
import { how, packaged } from "./how.ts";
import { readPcap } from "./packets.ts";
import type { Raw } from "./packets.ts";

/** Devices announcing themselves, and nothing else. Conversations between others never get this far. */
export const ANNOUNCEMENTS = "arp or ether multicast or (udp and (port 67 or port 68 or port 137))";
export const portName = z.string().regex(/^[A-Za-z0-9._:-]+$/, "not a network port, such as eth0").refine((s) => !s.startsWith("-"), "can't start with -");
const word = z.string().regex(/^[A-Za-z0-9@._:%\/~-]+$/, "use only letters, digits and . _ - @ : / here").refine((s) => !s.startsWith("-"), "can't start with -");

export const earSettings = z.strictObject({
  /** network port to listen on, such as eth0 */
  interface: word.optional(),
  /** another computer to listen through, as user@host */
  ssh: word.optional(),
  /** the key that may only listen, made by `localnet3d ear` */
  key: z.string().regex(/^[^-\p{C}][^\p{C}]*$/u, "not a file name").optional(),
}).refine((s) => s.interface || s.ssh, { error: "needs interface, or ssh", path: ["interface"] });
export type EarSettings = z.infer<typeof earSettings>;

export const tcpdump = (port: string) => ["tcpdump", "-i", port, "-U", "-s", "0", "-w", "-", ANNOUNCEMENTS];
/** With a key that may only listen, the other side ignores the command and runs its own. */
export function command(s: EarSettings): string[] {
  if (!s.ssh) return tcpdump(s.interface!);
  const remote = tcpdump(s.interface ?? "any").map((w) => (/^[\w./-]+$/.test(w) ? w : `'${w}'`)).join(" ");
  return ["ssh", "-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=2", ...(packaged() ? ["-o", "StrictHostKeyChecking=accept-new"] : []), ...(s.key ? ["-i", s.key, "-o", "IdentitiesOnly=yes", "-o", "ControlPath=none"] : []), s.ssh, remote];
}

/** The line for ~/.ssh/authorized_keys on the other computer. The key in it can only listen, and only to announcements. */
export const keyLine = (port: string, publicKey: string) => `restrict,command="${tcpdump(port).slice(0, -1).join(" ")} '${ANNOUNCEMENTS}'" ${publicKey.trim()}`;

export function explain(s: EarSettings, program: string, errors: string, code: number | null): Error {
  const last = errors.trim().split("\n").filter((l) => !/^(tcpdump: )?(verbose|listening|data link)/i.test(l)).at(-1) ?? "", where = s.ssh ?? "this computer";
  if (/not found|ENOENT/.test(errors) || code === 127) return new Error(`${program} isn't installed on ${program === "ssh" ? "this computer" : where}`);
  if (/Host key verification failed/i.test(errors)) return new Error(packaged() ? `${where} has another key than before. If that is right, because it was set up anew, remove its line from /var/lib/localnet3d/.ssh/known_hosts` : `${where} isn't known yet. Log in to it once with ssh, and accept its key`);
  if (s.ssh && /Permission denied \(/i.test(errors)) return new Error(`${where} refused the login. Run: ${how("ear")} for the line it needs`);
  if (/permission|not permitted|privilege/i.test(errors)) return new Error(s.ssh ? `tcpdump isn't allowed to listen on ${where}` : `tcpdump isn't allowed to listen. Allow it once with: ${packaged() ? "sudo dpkg-reconfigure localnet3d" : "sudo setcap cap_net_raw,cap_net_admin=eip $(which tcpdump)"}`);
  if (/no such device|SIOCGIF/i.test(errors)) return new Error(`${where} has no network port called ${s.interface}`);
  return new Error(`listening on ${where} ended${last ? `: ${last.slice(0, 200)}` : ""}`);
}

/** Packets as they arrive, until stopped. Rejects with a useful message when it ends by itself. */
export async function* openEar(s: EarSettings, stop: AbortSignal, run: (c: string[]) => ChildProcess = ([p, ...a]) => spawn(p!, a, { stdio: ["ignore", "pipe", "pipe"] })): AsyncGenerator<Raw> {
  const words = command(s), child = run(words);
  let errors = "", code: number | null = null;
  child.stderr!.on("data", (d) => { errors = (errors + String(d)).slice(-4000); });
  const ended = new Promise<void>((done) => { child.on("error", (e) => { errors += ` ${(e as NodeJS.ErrnoException).code ?? e.message}`; done(); }); child.on("close", (c) => { code = c; done(); }); });
  const end = () => { child.kill(); };
  if (stop.aborted) end(); else stop.addEventListener("abort", end);
  try {
    yield* readPcap(child.stdout! as AsyncIterable<Uint8Array>);
    await ended;
    if (!stop.aborted) throw explain(s, words[0]!, errors, code);
  } catch (e) {
    if (stop.aborted) return;
    throw e;
  } finally {
    stop.removeEventListener("abort", end);
    child.kill();
  }
}

/**
 * Whether the key of an ear can also run other commands, because the line on the other computer lacks its restriction. It asks for a
 * harmless word: a key that may only listen gives packets instead.
 */
export async function isFree(s: EarSettings, run: (c: string[]) => ChildProcess = ([p, ...a]) => spawn(p!, a, { stdio: ["ignore", "pipe", "ignore"] })): Promise<boolean> {
  if (!s.ssh || !s.key) return false;
  const child = run([...command(s).slice(0, -1), `echo ${WORD}`]);
  return new Promise((done) => {
    let got = "";
    const end = (free: boolean) => { clearTimeout(timer); child.kill(); done(free); }, timer = setTimeout(() => end(false), 12_000);
    child.stdout!.on("data", (d) => { got += String(d); if (got.includes(WORD)) end(true); else if (got.length > 4096 || !WORD.startsWith(got.slice(0, WORD.length))) end(false); });
    child.on("error", () => end(false));
    child.on("close", () => end(got.includes(WORD)));
  });
}
const WORD = "localnet3d-free";

/** Puts the line in place, also over an older one with the same key. Plain enough for any shell, and to read before running it as root. */
export const installCommand = (s: EarSettings, publicKey: string) => `${how(`ear ${s.ssh} ${s.interface ?? "any"}`, true)} | ssh ${s.ssh} "cd .ssh && cp authorized_keys authorized_keys.before && grep -vF ${(publicKey.trim().split(" ")[1] ?? "localnet3d-ear").slice(-16)} authorized_keys.before > authorized_keys; cat >> authorized_keys"`;
function publicKeyOf(s: EarSettings): string { try { return readFileSync(`${s.key}.pub`, "utf8"); } catch { return ""; } }
export const freeText = (s: EarSettings) => `the key for listening can do anything on ${s.ssh}, not only listen, because its line there lacks the part before "ssh-ed25519". This puts it right:\n\n${installCommand(s, publicKeyOf(s))}\n`;
