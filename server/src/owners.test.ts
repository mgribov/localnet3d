import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { expect, test } from "vitest";
import { Owners, shortName } from "./owners.ts";

const folder = () => mkdtempSync(join(tmpdir(), "owners-")), DEC = Date.UTC(2026, 11, 15), JAN = Date.UTC(2027, 0, 1);
const filler = Array.from({ length: 1200 }, (_, i) => `100.${i >> 8}.${i & 255}.0,100.${i >> 8}.${i & 255}.255,${i},"Filler ${i}"`).join("\n");
const list = (name = "Cloudflare, Inc.") => gzipSync(`1.0.0.0,1.0.0.255,13335,"${name}"\n1.0.4.0,1.0.7.255,38803,Plain\n${filler}\n203.0.113.0,203.0.113.127,1,"The ""Quoted"" Company LLC"\n2606:4700::,2606:4700:ffff:ffff:ffff:ffff:ffff:ffff,13335,"Cloudflare, Inc."\n`);
const make = (dir: string, answers: Record<string, Buffer | number>, now = DEC, on = true) => {
  const asked: string[] = [], logs: string[] = [], o = new Owners(dir, { on, now: () => now, log: (t) => logs.push(t), get: async (url, headers) => { asked.push(url.split("lite-")[1]!); expect(JSON.stringify(headers ?? {})).not.toMatch(/@|max/i); const a = Object.entries(answers).find(([m]) => url.includes(m))?.[1] ?? 404; return typeof a === "number" ? { ok: false, status: a, bytes: async () => Buffer.alloc(0) } : { ok: true, status: 200, bytes: async () => a }; } });
  return { o, asked, logs };
};

test("finds the owner of an address, by short names", async () => {
  const dir = folder(), { o, asked } = make(dir, { "2026-12": list() });
  expect(o.of("1.0.0.7")).toBeUndefined();
  await o.refresh();
  expect(["1.0.0.0", "1.0.0.255", "1.0.1.0", "1.0.5.1", "203.0.113.5", "203.0.113.200", "2606:4700:1::5", "2a00::1", "10.0.0.1", "x"].map((a) => o.of(a))).toEqual(["Cloudflare", "Cloudflare", undefined, "Plain", 'The "Quoted" Company', undefined, "Cloudflare", undefined, undefined, undefined]);
  expect(asked).toEqual(["2026-12.csv.gz"]);
  const again = make(dir, {});
  await again.o.refresh();
  expect([again.o.of("1.0.0.7"), again.asked]).toEqual(["Cloudflare", []]); // it is on disk
});
test("a new month replaces the old one, once it is out", async () => {
  const dir = folder();
  await make(dir, { "2026-12": list("Old") }).o.refresh();
  const early = make(dir, {}, JAN);
  await early.o.refresh();
  expect([early.o.of("1.0.0.7"), early.asked]).toEqual(["Old", ["2027-01.csv.gz"]]);
  const later = make(dir, { "2027-01": list("New") }, JAN);
  await later.o.refresh();
  expect([later.o.of("1.0.0.7"), readdirSync(dir)]).toEqual(["New", ["owners-2027-01.bin"]]);
});
test("without a list at all, the month before will do", async () => {
  const { o, asked } = make(folder(), { "2026-12": list() }, JAN);
  await o.refresh();
  expect([o.of("1.0.0.7"), asked]).toEqual(["Cloudflare", ["2027-01.csv.gz", "2026-12.csv.gz"]]);
});
test("no internet, nonsense, and a damaged file do no harm", async () => {
  const dir = folder(), bad = make(dir, { "2026-12": gzipSync("<html>sorry</html>"), "2026-11": Buffer.from("no gzip") });
  await bad.o.refresh();
  expect([bad.o.of("1.0.0.7"), readdirSync(dir)]).toEqual([undefined, []]);
  expect(bad.logs.join()).toMatch(/owners/);
  await make(dir, { "2026-12": list("Broken") }).o.refresh();
  writeFileSync(join(dir, "owners-2026-12.bin"), readFileSync(join(dir, "owners-2026-12.bin")).subarray(0, 900));
  const cut = make(dir, { "2026-12": list() });
  await cut.o.refresh();
  expect(cut.o.of("1.0.0.7")).toBe("Cloudflare");
  const thrown = new Owners(folder(), { on: true, now: () => DEC, log: () => {}, get: async () => { throw new Error("offline"); } });
  await thrown.refresh();
});
test("switched off, nothing is asked", async () => { const { o, asked } = make(folder(), { "2026-12": list() }, DEC, false); await o.refresh(); expect([asked, o.of("1.0.0.7")]).toEqual([[], undefined]); });
test("short names put a company together", () => {
  expect(["Amazon.com, Inc.", "Amazon Data Services Ireland Ltd", "Google LLC", "Google Fiber Inc.", "Akamai International B.V.", "Facebook, Inc.", "Microsoft Corporation", "Apple Bank for Savings", "Apple Inc.", "Deutsche Telekom AG", "Hetzner Online GmbH", "Comcast Cable Communications, LLC", "OVH SAS", "", "Inc."].map(shortName)).toEqual(
    ["Amazon", "Amazon", "Google", "Google Fiber", "Akamai", "Meta", "Microsoft", "Apple Bank for Savings", "Apple", "Deutsche Telekom", "Hetzner Online", "Comcast", "OVH", "Unknown", "Inc."]);
});

test("what is on disk is there at once, without asking anybody", async () => {
  const dir = folder();
  await make(dir, { "2026-12": list() }).o.refresh();
  const { o, asked } = make(dir, {}, JAN);
  expect(await o.load()).toBe(true);
  expect([o.of("1.0.0.7"), o.of("2606:4700::1"), asked]).toEqual(["Cloudflare", "Cloudflare", []]);
  expect(await make(folder(), {}).o.load()).toBe(false);
});
test("networks smaller than a /64 are nobody's, rather than somebody else's", async () => {
  const { o } = make(folder(), { "2026-12": gzipSync(`${filler}\n2001:db8:0:1::,2001:db8:0:1:7fff:ffff:ffff:ffff,1,First\n2001:db8:0:1:8000::,2001:db8:0:1:ffff:ffff:ffff:ffff,2,Second\n2001:db8:0:2::,2001:db8:0:2:ffff:ffff:ffff:ffff,3,Third\n`) });
  await o.refresh();
  expect([o.of("2001:db8:0:1::5"), o.of("2001:db8:0:2::5")]).toEqual([undefined, "Third"]);
});
test("a list as large as the real one doesn't hold up the others, nor fill the memory", async () => {
  const rows = Array.from({ length: 500_000 }, (_, i) => `${1 + (i >> 16)}.${(i >> 8) & 255}.${i & 255}.0,${1 + (i >> 16)}.${(i >> 8) & 255}.${i & 255}.255,${i % 60_000},"Company number ${i % 60_000}, Inc."`).join("\n"), z = gzipSync(rows, { level: 1 }), dir = folder(), { o } = make(dir, { "2026-12": z });
  let last = performance.now(), worst = 0;
  const watch = setInterval(() => { const now = performance.now(); worst = Math.max(worst, now - last); last = now; }, 5);
  await o.refresh();
  clearInterval(watch);
  expect(o.of("3.4.5.6")).toMatch(/^Company number \d+$/);
  expect(worst).toBeLessThan(150);
  const again = make(dir, {}), start = performance.now();
  await again.o.load();
  expect(performance.now() - start).toBeLessThan(150);
}, 20_000);
