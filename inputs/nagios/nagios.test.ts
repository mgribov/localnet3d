import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { testContract } from "../testing/contract.ts";
import { httpSource } from "../testing/http-source.ts";
import nagios from "./index.ts";
import { hostsFromFile, hostsFromJson, statesFromFile, statesFromJson } from "./parse.ts";

const file = (name: string) => readFile(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const json = async (name: string) => JSON.parse(await file(name));
/** The sample status file, as if Nagios had just written it. */
const fresh = async (age = 0) => (await file("status.dat")).replace(/created=\d+/, `created=${Math.floor(Date.now() / 1000) - age}`);
const sorted = <T,>(l: T[]) => [...l].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

test("its pages and its files say the same", async () => {
  const web = statesFromJson(await json("hosts.json"), await json("services.json")), disk = statesFromFile(await file("status.dat"));
  expect(sorted(disk)).toEqual(sorted(web));
  expect(web).toContainEqual({ host: "box", check: "disk", state: "critical", text: "/ is 95 percent full", since: 1798687181000 });
  expect(web).toContainEqual({ host: "old", state: "critical", text: "/ is 95 percent full", since: 1798687183000 });
  expect(web.find((s) => s.check === "updates")!.state).toBe("warning");
  const hosts = hostsFromJson(await json("objects.json"));
  expect(sorted(hostsFromFile(await file("objects.cache")))).toEqual(sorted(hosts));
  expect(hosts).toContainEqual({ name: "box", address: "10.0.1.5", parents: ["hub"] });
});

test("acknowledged problems and downtime are said, and what was never checked is pending", async () => {
  const text = (await file("status.dat")).replace("problem_has_been_acknowledged=0", "problem_has_been_acknowledged=1").replace("scheduled_downtime_depth=0", "scheduled_downtime_depth=1");
  expect(statesFromFile(text)[0]!.text).toMatch(/\(acknowledged\) \(planned downtime\)$/);
  expect(statesFromFile((await file("status.dat")).replaceAll("has_been_checked=1", "has_been_checked=0")).every((s) => s.state === "pending")).toBe(true);
});

/** Nagios with the sample data. After two rounds, one check has been removed. */
const fake = async (how: "good" | "html" = "good") => {
  const [objects, hosts, services] = [await file("objects.json"), await file("hosts.json"), await json("services.json")];
  let round = 0;
  return httpSource((path, login) => {
    if (how === "html") return "<html>It works!</html>";
    if (login !== "viewer:s3cret") return { status: 401 };
    if (path.includes("objectjson")) return objects;
    if (path.includes("query=hostlist")) return hosts;
    if (++round > 1) delete services.data.servicelist.box.updates;
    return JSON.stringify(services);
  });
};

testContract(nagios, async () => {
  const good = await fake(), html = await fake("html"), at = (url: string, password = "s3cret") => ({ url, user: "viewer", password, seconds: 1 });
  return {
    good: at(good.url),
    bad: [{ settings: {}, field: "url" }, { settings: { status: "/x" }, field: "url" }, { settings: { url: "nagios" }, field: "url" }, { settings: { url: good.url, seconds: 0 }, field: "seconds" }],
    broken: { refuses: at(good.url, "wrong-s3cret"), nonsense: at(html.url), stalls: { status: "/nope/status.dat", objects: "/nope/objects.cache", seconds: 1 } },
    secrets: ["s3cret"],
  };
});

test("links lead to the page of a host or check", async () => {
  const s = await fake(), stop = new AbortController();
  const input = nagios.create({ url: s.url, user: "viewer", password: "s3cret", seconds: 1 }, { id: "n", now: Date.now, log: () => {} });
  await input.run(() => stop.abort(), stop.signal);
  await new Promise((r) => setTimeout(r, 10));
  expect(input.link!({ host: "10.0.1.5", check: "disk" })).toBe(`${s.url}/cgi-bin/extinfo.cgi?type=2&host=box&service=disk`);
  expect(input.link!({ host: "10.9.9.9" })).toBeUndefined();
});

test("a host with a name for an address is looked up, or left out", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nagios-")), logs: string[] = [], facts: any[] = [], stop = new AbortController();
  await writeFile(join(dir, "o"), (await file("objects.cache")).replace("10.0.1.5", "localhost").replace("10.0.0.9", "no.such.invalid"));
  await writeFile(join(dir, "s"), await fresh());
  await nagios.create({ status: join(dir, "s"), objects: join(dir, "o"), seconds: 1 }, { id: "n", now: Date.now, log: (t) => logs.push(t) }).run((f) => { facts.push(...f); stop.abort(); }, stop.signal);
  expect(facts.find((f) => f.name === "box")!.host).toMatch(/^(127\.0\.0\.1|::1)$/);
  expect(facts.some((f) => f.name === "old")).toBe(false);
  expect(logs).toEqual(["leaving out old: no address for no.such.invalid"]);
});

async function files(status: string, objects: string) {
  const dir = await mkdtemp(join(tmpdir(), "nagios-"));
  await writeFile(join(dir, "s"), status);
  await writeFile(join(dir, "o"), objects);
  return { dir, settings: { status: join(dir, "s"), objects: join(dir, "o"), seconds: 1 } };
}

test("a Nagios that has died is not taken for alive", async () => {
  const { settings } = await files(await fresh(1800), await file("objects.cache"));
  await expect(nagios.create(settings, { id: "n", now: Date.now, log: () => {} }).run(() => {}, AbortSignal.timeout(1000))).rejects.toThrow(/last wrote its state 30 minutes ago/);
  const web = await httpSource(() => ""), d = await json("services.json");
  web.close();
  d.result.last_data_update = d.result.query_time - 1_800_000;
  const [o, h] = [await file("objects.json"), await file("hosts.json")], old = await httpSource((p) => (p.includes("objectjson") ? o : p.includes("=hostlist") ? h : JSON.stringify(d)));
  await expect(nagios.setup.test({ url: old.url, seconds: 10 })).rejects.toThrow(/last wrote its state 30 minutes ago/);
});

test("a host whose address changes, or can't be looked up for a while", async () => {
  const objects = await file("objects.cache"), { dir, settings } = await files(await fresh(), objects.replace("10.0.1.5", "localhost")), facts: any[] = [], stop = new AbortController();
  const run = nagios.create(settings, { id: "n", now: Date.now, log: () => {} }).run((f) => { facts.push(...f); }, stop.signal);
  await new Promise((r) => setTimeout(r, 500));
  await writeFile(join(dir, "o"), objects.replace("10.0.1.5", "no.such.invalid"));
  await new Promise((r) => setTimeout(r, 1200));
  expect(facts.filter((f) => f.fact === "gone")).toEqual([]);
  await writeFile(join(dir, "o"), objects);
  await new Promise((r) => setTimeout(r, 1200));
  stop.abort();
  await run;
  expect(facts.filter((f) => f.fact === "gone").map((f) => [f.name, f.check])).toEqual([["box", ""], ["box", "disk"], ["box", "updates"]].sort());
  expect(facts.at(-1)).toBeDefined();
}, 8000);
