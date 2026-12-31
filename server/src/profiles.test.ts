import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, test } from "vitest";
import { Profiles, watchNetwork, whenThere } from "./profiles.ts";
import { saveSettings } from "./settings.ts";

const folder = () => mkdtempSync(join(tmpdir(), "nets-")), A = "00:00:5e:00:53:01", B = "00:00:5e:00:53:02", C = "00:00:5e:00:53:03";
async function two() {
  const p = new Profiles(folder());
  await saveSettings({ network: { router: A }, hosts: [{ match: "a", name: "A" }] }, p.file("home"));
  await saveSettings({ network: { router: B } }, p.file("office"));
  return p;
}

test("a network is recognized by its router", async () => {
  const p = await two();
  expect([p.choose({ mac: A }), p.choose({ mac: B }), p.choose({ mac: A }, "office")]).toEqual(["home", "office", "office"]);
  expect(() => p.choose({ mac: C })).toThrow(/This network is new/);
  expect(() => p.choose({ mac: A }, "cafe")).toThrow(/no network called cafe.*home, office/);
});
test("where the router says nothing, the last one is shown", async () => {
  const p = await two();
  expect(p.choose({ virtual: true })).toBe("home");
  p.use("office");
  expect(p.choose({ virtual: true })).toBe("office");
});
test("two networks share no file", async () => {
  const p = await two();
  expect(new Set([p.file("home"), p.file("office"), p.state("home"), p.state("office")]).size).toBe(4);
  expect(readFileSync(p.file("office"), "utf8")).not.toMatch(/match/);
});
test("files from before are moved once, without loss", () => {
  const f = folder();
  for (const n of ["settings.yaml", "state.db", "state.db-wal"]) writeFileSync(join(f, n), `old ${n}`);
  const p = new Profiles(f);
  expect(p.names()).toEqual(["home"]);
  expect([readFileSync(p.file("home"), "utf8"), readFileSync(p.state("home"), "utf8"), readFileSync(`${p.state("home")}-wal`, "utf8")]).toEqual(["old settings.yaml", "old state.db", "old state.db-wal"]);
  expect(existsSync(join(f, "settings.yaml"))).toBe(false);
  expect(new Profiles(f).choose({ virtual: true })).toBe("home");
});
test("without any network, it says what to do", () => {
  expect(() => new Profiles(folder()).choose({ mac: A })).toThrow(/npm run setup/);
});

test("a move that was interrupted is finished later", () => {
  for (const moved of [[], ["state.db"], ["state.db", "state.db-wal"]]) {
    const f = folder();
    mkdirSync(join(f, "networks/home"), { recursive: true });
    for (const n of ["settings.yaml", "state.db", "state.db-wal"]) writeFileSync(join(moved.includes(n) ? join(f, "networks/home") : f, n), `old ${n}`);
    const p = new Profiles(f);
    expect(p.names()).toEqual(["home"]);
    expect([readFileSync(p.file("home"), "utf8"), readFileSync(p.state("home"), "utf8"), readFileSync(`${p.state("home")}-wal`, "utf8")]).toEqual(["old settings.yaml", "old state.db", "old state.db-wal"]);
  }
});
test("one network is never taken for another, even when it isn't known by its router", async () => {
  const p = await two();
  await saveSettings({}, p.file("lab"));
  p.use("home");
  expect(() => p.choose({ mac: C })).toThrow(/new[\s\S]*--network=/);
  p.use("lab");
  expect(() => p.choose({ mac: C })).toThrow(/new/);
  expect(() => p.choose({})).toThrow(/can't tell/); // no Wi-Fi yet
  expect(p.choose({}, "lab")).toBe("lab");
});
test("notices when the computer is carried to another network", async () => {
  let here: { mac?: string; virtual: boolean } = { mac: A, virtual: false }, moved = 0;
  const end = new AbortController();
  watchNetwork(() => here, A, () => { moved++; }, end.signal, 10);
  await new Promise((r) => setTimeout(r, 40));
  here = { virtual: false }; // asleep, or without Wi-Fi
  await new Promise((r) => setTimeout(r, 40));
  expect(moved).toBe(0);
  here = { mac: B, virtual: false };
  await new Promise((r) => setTimeout(r, 60));
  expect(moved).toBe(1);
  end.abort();
});
test("settings are replaced as a whole, and the old ones are kept beside them", async () => {
  const f = join(folder(), "x/settings.yaml");
  await saveSettings({ hosts: [{ match: "a" }] }, f);
  await saveSettings({ hosts: [{ match: "b" }] }, f);
  expect(readFileSync(f, "utf8")).toMatch(/match: b/);
  expect(readFileSync(`${f}.old`, "utf8")).toMatch(/match: a/);
  expect([f, `${f}.old`].map((x) => statSync(x).mode & 0o777)).toEqual([0o600, 0o600]);
  expect(readdirSync(dirname(f)).sort()).toEqual(["settings.yaml", "settings.yaml.old"]);
});
test("after a boot it waits for the network, and asks its own router once", async () => {
  let n = 0;
  const asked: string[] = [], here = () => (++n < 3 ? {} : n < 5 ? { address: "10.0.0.1" } : { address: "10.0.0.1", mac: A });
  expect(await whenThere(here, async (a) => { asked.push(a); }, 1000, 5)).toEqual({ address: "10.0.0.1", mac: A });
  expect(asked.length).toBeGreaterThan(0);
  expect(new Set(asked)).toEqual(new Set(["10.0.0.1"]));
  expect(await whenThere(() => ({ virtual: true }), async () => { throw new Error("nobody to ask"); }, 1000, 5)).toEqual({ virtual: true });
  const start = performance.now();
  expect(await whenThere(() => ({}), async () => {}, 100, 5)).toEqual({});
  expect(performance.now() - start).toBeLessThan(400);
});
