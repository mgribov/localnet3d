import { spawn } from "node:child_process";
import { expect, test } from "vitest";
import { A, frame, ip, join, u16, u32, udp } from "../testing/build-packets.ts";
import { ANNOUNCEMENTS, command, earSettings, installCommand, isFree, keyLine, openEar } from "./ear.ts";
import type { EarSettings } from "./ear.ts";

const packet = frame(0x0800, ip("10.0.0.5", "10.0.0.255", 17, udp(1, 2, "x")), A);
const capture = Buffer.from(join(u32(0xa1b2c3d4), u16(2), u16(4), u32(0), u32(0), u32(65535), u32(1), u32(1), u32(0), u32(packet.length), u32(packet.length), packet)).toString("base64");
/** A stand-in for tcpdump or ssh. */
const program = (script: string) => () => spawn("sh", ["-c", script], { stdio: ["ignore", "pipe", "pipe"] });
const listen = async (script: string, s: EarSettings = { ssh: "me@router" }, ms = 1500) => {
  const stop = AbortSignal.timeout(ms), got: number[] = [], start = performance.now();
  try { for await (const p of openEar(s, stop, program(script))) got.push(performance.now() - start, p.size); return { got, took: performance.now() - start }; } catch (e) { return { got, error: (e as Error).message }; }
};

test("packets arrive at once, and stopping ends it", async () => {
  const r = await listen(`echo ${capture} | base64 -d; exec sleep 30`);
  expect(r.got[0]).toBeLessThan(1000);
  expect(r.took).toBeLessThan(2000);
});

test.each([
  ["echo 'me@router: Permission denied (publickey).' >&2; exit 255", {}, /refused the login/], ["echo 'Host key verification failed.' >&2; exit 255", {}, /isn't known yet/], ["exit 127", {}, /isn't installed/],
  ["echo 'tcpdump: eth0: You do not have permission to capture' >&2; exit 1", { ssh: undefined, interface: "eth0" }, /setcap/], ["echo 'tcpdump: nope: No such device exists' >&2; exit 1", { interface: "nope" }, /no network port called nope/],
  [`echo ${capture} | base64 -d; exit 0`, {}, /ended/], ["echo '<html>'; sleep 0.1; head -c 100 /dev/zero", {}, /isn't a capture/],
])("says what is wrong: %s", async (script, s, message) => {
  expect((await listen(script, { ssh: "me@router", ...s } as EarSettings)).error).toMatch(message);
});

test("the key can only listen", () => {
  expect(keyLine("lan0", "ssh-ed25519 AAAA localnet3d\n")).toBe(`restrict,command="tcpdump -i lan0 -U -s 0 -w - '${ANNOUNCEMENTS}'" ssh-ed25519 AAAA localnet3d`);
});

test("the key may lie in a folder with spaces", () => {
  expect(earSettings.safeParse({ ssh: "me@router", key: "/home/Zoë B/.config/ear" }).success).toBe(true);
  for (const key of ["-oProxyCommand=x", "a\nb"]) expect(earSettings.safeParse({ ssh: "me@router", key }).success).toBe(false);
});

test("only announcements are asked for, and settings can't smuggle in commands", () => {
  expect(command({ interface: "eth0" })).toEqual(["tcpdump", "-i", "eth0", "-U", "-s", "0", "-w", "-", ANNOUNCEMENTS]);
  expect(command({ ssh: "me@router", interface: "lan0" }).at(-1)).toBe(`tcpdump -i lan0 -U -s 0 -w - '${ANNOUNCEMENTS}'`);
  for (const bad of ["eth0; reboot", "$(id)", "a b", "-w", "x'y"]) { expect(earSettings.safeParse({ interface: bad }).success).toBe(false); expect(earSettings.safeParse({ ssh: bad }).success).toBe(false); }
});

test("notices a key that can do more than listen", async () => {
  const words: string[][] = [], s: EarSettings = { ssh: "me@router", interface: "lan0", key: "/k" };
  const ask = (script: string) => isFree(s, (c) => { words.push(c); return program(script)(); });
  expect(await ask("echo localnet3d-free")).toBe(true);
  expect(await ask(`echo ${capture} | base64 -d; exec sleep 30`)).toBe(false);
  expect(await ask("exit 255")).toBe(false);
  expect(words[0]!.slice(-2)).toEqual(["me@router", "echo localnet3d-free"]);
  expect(await isFree({ interface: "eth0" }, () => { throw new Error("nothing to ask"); })).toBe(false);
});
test("the command that installs the key replaces its older line, and no other computer's", () => {
  expect(installCommand({ ssh: "me@router", interface: "lan0" }, "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIabcdefgh/ijklmn+opqrst localnet3d-ear")).toBe('npm run -s ear -- me@router lan0 | ssh me@router "cd .ssh && cp authorized_keys authorized_keys.before && grep -vF gh/ijklmn+opqrst authorized_keys.before > authorized_keys; cat >> authorized_keys"');
});

test("advice fits the way it was installed", async () => {
  process.env.LOCALNET3D_PACKAGE = "1";
  try {
    expect((await listen("echo 'tcpdump: eth0: You do not have permission to capture' >&2; exit 1", { interface: "eth0" })).error).toMatch(/sudo dpkg-reconfigure localnet3d/);
    expect((await listen("echo 'Host key verification failed.' >&2; exit 255", { ssh: "me@router" })).error).toMatch(/\/var\/lib\/localnet3d\/\.ssh\/known_hosts/);
  } finally { delete process.env.LOCALNET3D_PACKAGE; }
});
