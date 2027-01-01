import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { Engine } from "../../engine/src/engine.ts";
import type { NearbyFact } from "../../engine/src/facts.ts";
import { testContract } from "../testing/contract.ts";
import { announcement, readMonitor } from "./hci.ts";
import bluetooth, { COMMAND, keyLine } from "./index.ts";

const T = 1_800_000_000_000, MAC = "00:00:5e:00:53:0a", le = (n: number) => [n & 255, n >> 8], ad = (type: number, ...d: number[]) => [d.length + 1, type, ...d], word = (s: string) => [...Buffer.from(s)];
const back = (mac: string) => mac.split(":").map((x) => parseInt(x, 16)).reverse();
/** One record as the adapter's log has it: an ordinary report, or one of the newer kind. */
const report = (mac: string, type: number, rssi: number, data: number[]) => { const b = [0x02, 1, 0, type, ...back(mac), data.length, ...data, rssi & 255]; return Uint8Array.from([0, 0, 0, 3, 0x3e, b.length, ...b]); };
const newer = (mac: string, type: number, rssi: number, data: number[]) => { const b = [0x0d, 1, ...le(0x13), type, ...back(mac), 1, 0, 0, 127, rssi & 255, 0, 0, 0, ...back("00:00:00:00:00:00"), data.length, ...data]; return Uint8Array.from([0, 0, 0, 3, 0x3e, b.length, ...b]); };
const sensor = [...ad(0x09, ...word("GVH5075_0001")), ...ad(0x03, ...le(0xec88))], findMy = ad(0xff, ...le(0x4c), 0x12, 2, 0, 0), beacon = ad(0xff, ...le(0x4c), 0x02, 0x15, ...Array.from({ length: 16 }, (_, i) => i), 0, 1, 0, 2, 0xc5);

describe("what devices announce", () => {
  test("names, makers and kinds", () => {
    expect(readMonitor(report(MAC, 0, -44, sensor))).toEqual([{ address: MAC, changing: false, rssi: -44, name: "GVH5075_0001", maker: "Govee", kind: "sensor" }]);
    expect(readMonitor(newer("fb:00:5e:00:53:01", 1, -60, findMy))).toEqual([{ address: "fb:00:5e:00:53:01", changing: false, rssi: -60, maker: "Apple", kind: "tracker" }]);
    expect(announcement("4a:00:5e:00:53:01", 1, -70, Uint8Array.from(ad(0xff, ...le(0x4c), 0x10, 1, 0)))).toMatchObject({ changing: true, maker: "Apple", kind: "unknown" });
    expect(announcement(MAC, 0, -70, Uint8Array.from(ad(0x19, ...le(0x03c1))))).toMatchObject({ kind: "input" });
  });
  test("a beacon has the number its owner gave it, and no maker", () => { expect(announcement(MAC, 1, -70, Uint8Array.from(beacon))).toEqual({ address: MAC, changing: true, rssi: -70, kind: "beacon", beacon: "00010203-0405-0607-0809-0a0b0c0d0e0f" }); });
  test("connections and anything else are left alone, and damage costs nothing", () => {
    expect(readMonitor(Uint8Array.from([0, 0, 0, 5, 1, 2, 3, 4, 5, 6]))).toEqual([]); // data of a connection
    const whole = report(MAC, 0, -44, sensor); for (let n = 0; n < whole.length; n++) expect(() => readMonitor(whole.subarray(0, n))).not.toThrow();
    expect(readMonitor(report(MAC, 0, 127, sensor))).toEqual([]);
    expect(announcement(MAC, 0, -50, Uint8Array.from([30, 9, 65, 66]))).toMatchObject({ kind: "unknown" });
    expect(announcement(MAC, 0, -50, Uint8Array.from(ad(9, 0x1b, 0x5b, 0x41, 0x42)))).toMatchObject({ name: "[AB" });
  });
});

test("the line for the other computer survives its quotes, and is valid shell", () => {
  const line = keyLine("ssh-ed25519 AAAAX localnet3d-bluetooth\n"), inside = /^restrict,command="((?:[^"\\]|\\.)*)" ssh-ed25519 AAAAX localnet3d-bluetooth$/.exec(line)![1]!;
  expect(inside.replaceAll('\\"', '"')).toBe(COMMAND); expect(line).not.toContain("\n");
  execFileSync("sh", ["-n", "-c", COMMAND]);
});

// A stand-in for ssh: what it does depends on whom it is asked to reach.
const dir = mkdtempSync(join(tmpdir(), "bt-")), before = process.env.PATH, pcap = (link: number, records: Uint8Array[]) => { const h = Buffer.alloc(24); h.writeUInt32LE(0xa1b2c3d4, 0); h.writeUInt16LE(2, 4); h.writeUInt16LE(4, 6); h.writeUInt32LE(65535, 16); h.writeUInt32LE(link, 20); return Buffer.concat([h, ...records.map((r) => { const p = Buffer.alloc(16); p.writeUInt32LE(T / 1000, 0); p.writeUInt32LE(r.length, 8); p.writeUInt32LE(r.length, 12); return Buffer.concat([p, r]); })]); };
writeFileSync(join(dir, "good.pcap"), pcap(254, [report(MAC, 0, -40, sensor), report(MAC, 0, -50, sensor), report("4a:00:5e:00:53:01", 1, -80, beacon)])); writeFileSync(join(dir, "wrong.pcap"), pcap(1, [Uint8Array.from([1, 2, 3])]));
writeFileSync(join(dir, "ssh"), `#!/bin/sh\ncase "$*" in\n*free*) case "$*" in *loose*) echo localnet3d-free;; esac; exit;;\n*good*) cat ${dir}/good.pcap; exec sleep 30;;\n*wrong*) cat ${dir}/wrong.pcap; exec sleep 30;;\n*refuses*) echo "root@refuses: Permission denied (publickey)." >&2; exit 255;;\n*bare*) echo "missing: btmgmt" >&2; exit 127;;\n*none*) echo "no adapter" >&2; exit 3;;\n*) exit 1;;\nesac\n`); chmodSync(join(dir, "ssh"), 0o755);
process.env.PATH = `${dir}:${before}`; afterAll(() => { process.env.PATH = before; });

testContract(bluetooth, () => ({ good: { ssh: "root@good", place: "hall" }, bad: [{ settings: { ssh: "-oProxyCommand=x" }, field: "ssh" }, { settings: { ssh: "root@a b" }, field: "ssh" }], broken: { refuses: { ssh: "root@refuses" }, nonsense: { ssh: "root@wrong" } }, delay: 6000 }) as any);
test("what is missing there is said", async () => {
  const why = (ssh: string) => bluetooth.create({ ssh }, { id: "x", now: Date.now, log() {} }).run(() => {}, AbortSignal.timeout(5000)).catch((e) => e.message);
  expect([await why("root@bare"), await why("root@none"), await why("root@refuses")]).toEqual(["root@bare needs the package bluez", "root@none has no Bluetooth adapter", "root@refuses refused the login. Its line in authorized_keys is missing"]);
  expect(await bluetooth.setup.test({ ssh: "root@loose", key: "/k" })).toMatchObject({ ok: false, text: expect.stringMatching(/can do anything/) });
});

describe("in the engine", () => {
  const near = (address: string, rssi: number, more: Partial<NearbyFact> = {}, at = T): NearbyFact => ({ fact: "nearby", source: "bt", at, ear: "hall", address, rssi, ...more });
  const engine = (hosts: any[] = []) => { const e = new Engine({ inputs: [{ id: "lan", title: "L", staleAfter: 1e9 }, { id: "bt", title: "Bluetooth", staleAfter: 1e9 }], groups: [{ name: "LAN", ranges: ["10.0.0.0/24"], direct: true }], hosts }); e.apply([{ fact: "host", source: "lan", at: T, address: "10.0.0.5", mac: MAC, name: "tv-box.home" }, { fact: "host", source: "lan", at: T, address: "10.0.0.6", mac: "00:00:5e:00:53:0b", name: "phone2" }] as any, T); return e; };
  test("devices come and go, without their address, and make no hosts", () => {
    const e = engine(); e.apply([near("4a:00:5e:00:53:01", -60), near("4a:00:5e:00:53:02", -70, { ear: "office", name: "x" }), { fact: "nearby", source: "bt", at: T, ear: "attic" }], T);
    const p = e.picture(); expect(Object.keys(p.hosts)).toHaveLength(2); expect(p.ears.map((x) => x.title)).toEqual(["hall", "office", "attic"]); expect(Object.keys(p.nearby)).toHaveLength(2);
    expect(JSON.stringify([p.nearby, e.known()])).not.toContain("4a:00:5e"); expect(p.troubles).toEqual([]);
    e.tick(T + 200_000); expect(e.picture().nearby).toEqual({});
  });
  test("a host is only recognized by what is certain", () => {
    const e = engine([{ match: "phone2", bluetooth: "00010203-0405-0607-0809-0a0b0c0d0e0f" }]), of = (name: string) => Object.values(e.picture().nearby).find((n) => n.name === name)!.host, id = (a: string) => Object.values(e.picture().hosts).find((h) => h.addresses.includes(a))!.id;
    e.apply([near(MAC, -50, { name: "A" }), near("4a:00:5e:00:53:03", -50, { name: "TV-Box" }), near("4a:00:5e:00:53:04", -50, { name: "B", beacon: "00010203-0405-0607-0809-0a0b0c0d0e0f" }), near("4a:00:5e:00:53:05", -50, { name: "phone" }), near("4a:00:5e:00:53:06", -50, { name: "other" })], T);
    expect([of("A"), of("TV-Box"), of("B"), of("phone"), of("other")]).toEqual([id("10.0.0.5"), id("10.0.0.5"), id("10.0.0.6"), undefined, undefined]);
    expect(Object.values(e.picture().hosts).find((h) => h.addresses.includes("10.0.0.6"))!.about).toMatchObject([{ air: true, values: [{ name: "Heard by", value: "hall, -50 dBm" }, { name: "Calls itself", value: "B" }] }]);
  });
  test("two sources know the same device, and the one that knows more names it", () => {
    const e = engine(); e.apply([near(MAC, -40, { name: "GVH5075_0001", kind: "sensor" }), near(MAC, 0, { source: "lan", ear: "Home Assistant", name: "Bedroom", values: [{ name: "Temperature", value: "21 °C" }] })].map(({ rssi, ...f }) => (rssi ? { ...f, rssi } : f)), T);
    expect(Object.values(e.picture().nearby)).toMatchObject([{ name: "Bedroom", kind: "sensor", heard: [{ rssi: -40 }, {}], values: [{ value: "21 °C" }] }]);
  });
  test("at most a thousand, and a signal doesn't jump", () => {
    const e = engine(); e.apply(Array.from({ length: 1500 }, (_, i) => near(`4a:00:5e:00:${(i >> 8).toString(16).padStart(2, "0")}:${(i & 255).toString(16).padStart(2, "0")}`, -60)), T); expect(Object.keys(e.picture().nearby)).toHaveLength(1000);
    const f = engine(); f.apply([near(MAC, -60), near(MAC, -90)], T); expect(Object.values(f.picture().nearby)[0]!.heard[0]!.rssi).toBe(-72);
  });
});
