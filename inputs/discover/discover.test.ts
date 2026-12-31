import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join as path } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { A, frame, ip, join, u16, u32, udp } from "../testing/build-packets.ts";
import { testContract } from "../testing/contract.ts";
import { createServer } from "node:http";
import discover, { askRound } from "./index.ts";

/** Stand-ins for tcpdump and ssh, found first in the PATH. */
const before = process.env.PATH;
beforeAll(async () => {
  const dir = await mkdtemp(path(tmpdir(), "ear-")), packet = frame(0x0800, ip("10.0.0.5", "10.0.0.255", 17, udp(1, 2, "x")), A);
  const capture = Buffer.from(join(u32(0xa1b2c3d4), u16(2), u16(4), u32(0), u32(0), u32(65535), u32(1), u32(1), u32(0), u32(packet.length), u32(packet.length), packet)).toString("base64");
  await writeFile(path(dir, "tcpdump"), `#!/bin/sh\ncase "$2" in bad) echo '<html> this is no capture at all' ;; *) echo ${capture} | base64 -d; exec sleep 30 ;; esac\n`);
  await writeFile(path(dir, "ssh"), "#!/bin/sh\necho 'x: Permission denied (publickey).' >&2; exit 255\n");
  for (const f of ["tcpdump", "ssh"]) await chmod(path(dir, f), 0o755);
  process.env.PATH = `${dir}:${before}`;
});
afterAll(() => { process.env.PATH = before; });

const base = { ranges: ["10.0.0.0/24"], ask: false, again: 10 };
testContract(discover, () => ({
  good: { ...base, ear: { interface: "eth0" } },
  bad: [{ settings: base, field: "ear" }, { settings: { ...base, ranges: ["x"], ear: { interface: "eth0" } }, field: "ranges" }, { settings: { ...base, ear: { interface: "a;b" } }, field: "interface" }],
  broken: { refuses: { ...base, ear: { ssh: "me@router" } }, nonsense: { ...base, ear: { interface: "bad" } } },
}));

test("a quiet network is still alive", async () => {
  const calls: number[] = [];
  await discover.create({ ...base, ear: { interface: "eth0" } }, { id: "quiet", now: Date.now, log: () => {} }).run((f) => { calls.push(f.length); }, AbortSignal.timeout(4500));
  expect(calls).toEqual([1, 0]);
});

test("devices of an interrupted round are asked again", async () => {
  const web = createServer((_, r) => r.end("<title>Home Assistant</title>")), asked = new Set<string>(), ranges = ["127.0.9.0/30"];
  await new Promise<void>((d) => web.listen(0, "127.0.9.1", d));
  const port = (web.address() as { port: number }).port, at = { ping: ["true"], ports: [port] };
  const stop = new AbortController();
  await askRound({ stop: stop.signal, at, emit: () => stop.abort() }, ranges, asked).catch(() => {});
  expect(asked.size).toBe(0);
  const heard: unknown[] = [];
  await askRound({ stop: new AbortController().signal, at, emit: (h) => heard.push(...h) }, ranges, asked);
  expect(heard).toContainEqual(expect.objectContaining({ service: "runs Home Assistant" }));
  expect(asked.size).toBe(2);
  web.close();
}, 8000);
