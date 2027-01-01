import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { describe, expect, test } from "vitest";
import { stringify } from "yaml";
import { z } from "zod";
import { defineInput } from "../../engine/src/input.ts";
import type { Prompt } from "../../engine/src/input.ts";
import { parseSettings } from "../../server/src/settings.ts";
import type { Device, Look, Net } from "./net.ts";
import { printable } from "../../engine/src/text.ts";
import { readAnswers } from "./answers.ts";
import { addressesOf, change, setup } from "./setup.ts";
import { known } from "./known.ts";
import bluetooth from "../../inputs/bluetooth/index.ts";
import { Store } from "../../server/src/store.ts";
import type { Answers } from "./setup.ts";

/** Answers questions by a part of their text, in order. A question nobody expected takes its default, or fails. */
function script(steps: [RegExp, unknown][]) {
  const said: string[] = [], left = [...steps];
  const next = (question: string, initial?: unknown) => {
    if (/How may I listen/.test(question) && !left.some(([r]) => r.test(question))) return "Not at all";
    if (/What is it|Its shape/.test(question) && !left.some(([r]) => r.test(question))) return "";
    const i = left.findIndex(([r]) => r.test(question));
    if (i >= 0) return left.splice(i, 1)[0]![1];
    if (initial === undefined) throw new Error(`unexpected question: ${question}`);
    return initial;
  };
  const prompt: Prompt = {
    text: async (q, i) => String(next(q, i ?? "")), secret: async (q) => String(next(q)), yes: async (q, i) => Boolean(next(q, i ?? false)), say: (t) => void said.push(t),
    choose: async (q, choices) => { const want = next(q, "Done"); const c = choices.find((x) => x.name.includes(String(want))); if (!c) throw new Error(`no choice "${want}" in: ${choices.map((x) => x.name).join(" | ")}`); return c.value; },
  };
  return { prompt, said, left };
}
const DEVICES: Device[] = [{ address: "10.0.0.20", mac: "00:00:5e:00:53:0a", name: "epson", kind: "printer", why: "it offers printing" }, { address: "10.0.0.50", mac: "00:00:5e:00:53:0b", kind: "computer" }];
const looked: Look[] = [];
const quiet: Net = { router: () => ({ address: "10.0.0.1", mac: "00:00:5e:00:53:01", virtual: false }), ports: () => ["eth0"], look: async (o) => { looked.push(o); return DEVICES; }, hear: async () => ({ ok: true, text: "heard 9 devices" }), key: async () => ({ key: "/k", line: "restrict LINE" }), names: async () => new Map([["10.0.0.2", "switch.example.com"]]), find: async (n) => (n === "switch.example.com" ? "10.0.0.2" : undefined), open: async () => true, turn: async () => {} };
const silent: Net = { ...quiet, look: async (o) => { if (o.ask) throw new Error("sent something"); return DEVICES; }, names: () => { throw new Error("sent something"); }, find: () => { throw new Error("sent something"); }, open: () => { throw new Error("sent something"); }, turn: () => { throw new Error("sent something"); } };

const shape = z.strictObject({ host: z.string(), password: z.string() });
const source = defineInput<z.infer<typeof shape>>({
  type: "ntopng", title: "Source", provides: [], mode: "live", staleAfter: 1, settings: shape, secrets: ["password"],
  setup: {
    find: async (n) => ((await n.open("10.0.0.2", 1)) ? n.hosts.filter((h) => h.name?.startsWith("switch")).map((h) => ({ text: `a source at ${h.name}`, settings: { host: h.address } })) : []),
    ask: async (p, s) => ({ host: await p.text("Host", s.host), password: await p.secret("Secret") }),
    test: async (s) => { if (s.password !== "right") throw new Error("login refused"); return { ok: true, text: "sees 3 things" }; },
  },
  create: () => ({ run: async () => {} }),
});

describe("setup", () => {
  test("everything found, and the defaults are fine", async () => {
    const s = script([[/No sources/, "Add a source at switch"], [/Secret/, "right"]]);
    const a = await setup(s.prompt, quiet, [source]);
    expect(a).toEqual({ groups: [{ name: "LAN", ranges: ["10.0.0.0/24"], direct: true }], hosts: [{ match: "10.0.0.1", kind: "router" }], page: {}, network: { router: "00:00:5e:00:53:01" }, inputs: [{ id: "discover", type: "discover", ranges: ["10.0.0.0/24"], ask: true }, { id: "ntopng", type: "ntopng", host: "10.0.0.2", password: "right" }] });
    expect(s.said.join("\n")).toMatch(/found a source at switch.*[\s\S]*Source works: sees 3 things/);
  });

  test("after a no, nothing is sent", async () => {
    const s = script([[/May I look/, false], [/No sources/, "Add another source: Source"], [/Host/, "10.0.0.9"], [/Secret/, "right"]]);
    expect((await setup(s.prompt, silent, [source])).inputs).toHaveLength(1);
  });

  test("a wrong password, then the right one, and the address is kept", async () => {
    const s = script([[/No sources/, "Add a source"], [/Secret/, "wrong"], [/What now/, "Try again"], [/Secret/, "right"]]);
    const a = await setup(s.prompt, quiet, [source]);
    expect(a.inputs!.slice(1)).toEqual([{ id: "ntopng", type: "ntopng", host: "10.0.0.2", password: "right" }]);
    expect(s.said.join("\n")).toMatch(/doesn't work yet: login refused/);
    expect(s.said.join("\n")).not.toMatch(/wrong|right/);
  });

  test("a source can be left out, or kept while it is off", async () => {
    const out = script([[/No sources/, "Add a source"], [/Secret/, "wrong"], [/What now/, "Leave it out"]]);
    expect((await setup(out.prompt, quiet, [source])).inputs!.map((i) => i.id)).toEqual(["discover"]);
    const keep = script([[/No sources/, "Add a source"], [/Secret/, "wrong"], [/What now/, "Keep it"]]);
    expect((await setup(keep.prompt, quiet, [source])).inputs).toHaveLength(2);
  });

  test("nothing found is no dead end", async () => {
    const s = script([]);
    expect((await setup(s.prompt, { ...quiet, names: async () => new Map(), open: async () => false }, [source])).inputs!.map((i) => i.id)).toEqual(["discover"]);
    expect(s.said.join("\n")).toMatch(/Nothing found/);
  });

  test("a second run keeps every old answer", async () => {
    const old: Answers = {
      network: { router: "00:00:5e:00:53:01" }, page: { address: "0.0.0.0", port: 9000, password: "scrypt:aa:bb" }, groups: [{ name: "Home", ranges: ["10.0.0.0/24", "10.0.1.0/24"], direct: true }, { name: "Servers", ranges: ["10.0.5.0/24", "10.0.6.0/24"] }, { name: "Wifi", ranges: ["10.0.8.0/24"], direct: true }],
      hosts: [{ match: "10.0.0.1", kind: "router" }, { match: "anna-phone", private: true }, { match: "tv", sleeper: true } as any], inputs: [{ id: "discover", type: "discover", ranges: ["10.0.0.0/24", "10.0.1.0/24", "10.0.8.0/24"], ear: { interface: "eth0" }, ask: true, again: 30 }, { id: "ntopng", type: "ntopng", url: "http://10.0.0.1:3000", user: "u", password: "p", interface: 1 }],
    };
    expect(await setup(script([[/How may I listen/, "As before, on eth0"], [/password, or nothing/i, ""]]).prompt, quiet, [source], old)).toEqual({ ...old, page: { ...old.page, https: true } }); // only encryption is offered anew
  });

  test("a second source of the same kind gets its own name", async () => {
    const s = script([[/No sources/, "Add a source"], [/Secret/, "right"], [/so far/, "Add another source: Source"], [/Host/, "10.0.0.9"], [/Secret/, "right"]]);
    expect((await setup(s.prompt, quiet, [source])).inputs!.map((i) => i.id)).toEqual(["discover", "ntopng", "ntopng-2"]);
  });

  test("listening through the router, with a key that can do nothing else", async () => {
    const s = script([[/How may I listen/, "Through another"], [/Its login/, "root@router; reboot"], [/Its network port/, "lan0"], [/How may I listen/, "Through another"], [/Its login/, "root@router"], [/Its network port/, "lan0"], [/Is it there/, true]]);
    const a = await setup(s.prompt, quiet, [source]);
    expect(a.inputs![0]).toMatchObject({ type: "discover", ear: { ssh: "root@router", interface: "lan0", key: "/k" }, ask: true });
    expect(s.said.join("\n")).toMatch(/use only letters[\s\S]*restrict LINE[\s\S]*heard 9 devices/);
    expect(parseSettings(stringify(a)).inputs[0]!.id).toBe("discover");
  });

  test("an ear that doesn't work can be tried again or left out", async () => {
    const s = script([[/How may I listen/, "eth0"], [/What now/, "Go on without"], [/May I look/, false]]);
    expect((await setup(s.prompt, { ...silent, hear: async () => { throw new Error("tcpdump isn't allowed to listen"); } }, [source])).inputs).toEqual([]);
    expect(s.said.join("\n")).toMatch(/isn't allowed to listen/);
  });

  test("after a no it still listens, and only that", async () => {
    looked.length = 0;
    const s = script([[/How may I listen/, "eth0"], [/May I look/, false]]), a = await setup(s.prompt, { ...quiet, names: silent.names, find: silent.find, open: silent.open }, [source]);
    expect(looked.map((l) => l.ask)).toEqual([false]);
    expect(a.inputs![0]).toMatchObject({ type: "discover", ask: false, ear: { interface: "eth0" } });
  });

  test("guesses can be corrected, and names hidden, by hardware address", async () => {
    const s = script([[/anything wrong/, "(no name)"], [/Its name/, "anna"], [/What is it/, "Phone"], [/Hide its name/, true], [/anything wrong/, "epson"], [/Its name/, "epson"], [/What is it/, "As guessed"]]);
    const a = await setup(s.prompt, quiet, [source]);
    expect(a.hosts).toEqual([{ match: "10.0.0.1", kind: "router" }, { match: "00:00:5e:00:53:0b", name: "anna", kind: "phone", private: true }]);
    expect(s.said.join("\n")).toMatch(/Taken for printer because it offers printing/);
  });

  test("the question names every range that will be asked, and nothing outside them is tried", async () => {
    const asked: string[] = [], tried: string[] = [];
    const s = script([[/Other local networks/, "Wifi=10.0.8.0/24, Servers=10.0.5.0/24"], [/Is Wifi on the same/, true], [/Is Servers on the same/, false]]);
    const yes = s.prompt.yes;
    s.prompt.yes = (q, i) => { asked.push(q); return yes(q, i); };
    const find = { ...source, setup: { ...source.setup, names: ["nagios", "monitor"], find: async (n: any) => { tried.push(...n.hosts.map((h: any) => h.address)); return []; } } };
    looked.length = 0;
    await setup(s.prompt, { ...quiet, find: async (n) => (n === "nagios" ? "203.0.113.9" : "10.0.8.7") }, [find]);
    expect(looked[0]!.ranges).toEqual(["10.0.0.0/24", "10.0.8.0/24"]);
    expect(asked.find((q) => /May I look/.test(q))).toMatch(/on 10\.0\.0\.0\/24 and 10\.0\.8\.0\/24\?/);
    expect(tried).toContain("10.0.8.7");
    expect(tried).not.toContain("203.0.113.9");
  });

  test("sources are found by their full name, and devices get the names DNS knows", async () => {
    const hosts: any[] = [], find = { ...source, setup: { ...source.setup, names: ["nagios"], find: async (n: any) => { hosts.push(...n.hosts); return []; } } }, shown: string[] = [];
    const s = script([]), choose = s.prompt.choose;
    s.prompt.choose = (q, c) => { if (/anything wrong/.test(q)) shown.push(...c.map((x) => x.name)); return choose(q, c); };
    let told: (n: number) => void = () => {};
    const look = async (o: Look) => { told = o.progress; for (const n of [3, 3, 3, 4]) told(n); return DEVICES; };
    await setup(s.prompt, { ...quiet, look, names: async () => new Map([["10.0.0.50", "desk.home.example.com"], ["10.0.0.2", "switch.home.example.com"]]), find: async (n) => (/^(nagios|switch)(\.home\.example\.com)?$/.test(n) ? "10.0.0.2" : n === "desk.home.example.com" ? "10.0.0.50" : undefined) }, [find]);
    expect(hosts).toContainEqual({ address: "10.0.0.2", name: "nagios.home.example.com" });
    expect(hosts.map((h) => h.name)).not.toContain("nagios");
    expect(shown.find((l) => l.startsWith("10.0.0.50"))).toMatch(/desk\.home/);
    expect(s.said.filter((l) => /Looking/.test(l))).toHaveLength(2);
  });

  test("a source that is there already is not offered again", async () => {
    const seen: string[] = [], s = script([[/May I look/, true]]), choose = s.prompt.choose;
    s.prompt.choose = (q, c) => { if (/Sources so far/.test(q)) seen.push(...c.map((x) => x.name)); return choose(q, c); };
    await setup(s.prompt, quiet, [source], { network: { router: "00:00:5e:00:53:01" }, inputs: [{ id: "mine", type: "ntopng", host: "10.0.0.2", password: "right" }] });
    expect(seen).toContain("Remove mine");
    expect(seen.filter((x) => /at switch/.test(x))).toEqual([]);
  });

  test("a name that a device gives itself is never used to reach it", async () => {
    const hosts: any[] = [], find = { ...source, setup: { ...source.setup, find: async (n: any) => { hosts.push(...n.hosts); return []; } } };
    const devices: Device[] = [{ address: "10.0.0.66", name: "monitor.evil.example" }, { address: "10.0.0.67" }];
    await setup(script([]).prompt, { ...quiet, look: async () => devices, names: async () => new Map([["10.0.0.67", "nagios.evil.example"], ["10.0.0.2", "switch.example.com"]]), find: async (n) => (n === "switch.example.com" ? "10.0.0.2" : n === "nagios.evil.example" ? "203.0.113.5" : undefined) }, [find]);
    expect(hosts).toEqual(expect.arrayContaining([{ address: "10.0.0.66" }, { address: "10.0.0.67" }, { address: "10.0.0.2", name: "switch.example.com" }]));
    expect(JSON.stringify(hosts)).not.toMatch(/evil/);
  });

  test("only Enter never widens what was allowed before", async () => {
    const inputs = [{ id: "discover", type: "discover", ranges: ["10.0.0.0/24"], ear: { interface: "eth0" }, ask: false }];
    const again = (old: Answers) => setup(script([[/How may I listen/, old.inputs![0] ? "As before" : "Not at all"], [/password, or nothing/i, ""]]).prompt, silent, [source], old);
    expect((await again({ inputs })).inputs![0]).toMatchObject({ ask: false });
    expect((await again({ inputs: [] })).inputs).toEqual([]); // no ear and a no leave no trace but the settings themselves
    expect((await again({ inputs, page: { address: "10.0.0.5", password: "scrypt:aa:bb" } })).page).toEqual({ address: "10.0.0.5", password: "scrypt:aa:bb", https: true });
  });

  test("settings of one network aren't given to another", async () => {
    const old: Answers = { network: { router: "00:00:5e:00:53:99" }, inputs: [] };
    await expect(setup(script([]).prompt, silent, [source], old)).rejects.toThrow(/another network/);
    expect((await setup(script([[/other router/, true]]).prompt, silent, [source], old)).network!.router).toBe("00:00:5e:00:53:01");
  });

  test("names with commas, a router with a name, and its saved address survive Enter", async () => {
    const old: Answers = { inputs: [], groups: [{ name: "LAN", ranges: ["10.0.0.0/24"], direct: true }, { name: "Kids, guests", ranges: ["10.0.7.0/24"] }], hosts: [{ match: "10.0.0.254", kind: "router" }, { match: "gw", name: "My gateway" }] };
    const a = await setup(script([]).prompt, silent, [source], old);
    expect([a.groups, a.hosts]).toEqual([old.groups, old.hosts]);
  });

  test("a correction can be taken back, and isn't lost by Enter", async () => {
    const old = () => ({ inputs: [], hosts: [{ match: "10.0.0.1", kind: "router" }, { match: "00:00:5e:00:53:0a", kind: "media", name: "x" }] }) as Answers;
    const keep = await setup(script([[/May I look/, true], [/anything wrong/, "10.0.0.20"]]).prompt, quiet, [source], old());
    expect(keep.hosts).toEqual(old().hosts);
    const back = await setup(script([[/May I look/, true], [/anything wrong/, "10.0.0.20"], [/Its name/, "epson"], [/What is it/, "As guessed"]]).prompt, quiet, [source], old());
    expect(back.hosts).toEqual([old().hosts![0]]);
  });

  test("a shape for one host, and for a whole kind", async () => {
    const s = script([[/anything wrong/, "10.0.0.20"], [/What is it/, "Storage"], [/Its shape/, "cone"], [/anything wrong/, "shape of a kind"], [/Which kind/, "Smart home"], [/Which shape/, "sphere"]]), a = await setup(s.prompt, quiet, [source]);
    expect(a.hosts).toContainEqual({ match: "00:00:5e:00:53:0a", kind: "storage", shape: "cone" });
    expect(a.shapes).toEqual({ home: "sphere" });
    const back = await setup(script([[/May I look/, true], [/anything wrong/, "shape of a kind"], [/Which kind/, "Smart home"], [/Which shape/, "as usual"]]).prompt, quiet, [source], a);
    expect(back.shapes).toBeUndefined();
    expect(back.hosts).toEqual(a.hosts);
  });

  test("the list of owners is asked for, and a no is kept", async () => {
    const no = await setup(script([[/list of who owns/, false]]).prompt, quiet, [source]);
    expect(no.owners).toBe(false);
    expect((await setup(script([]).prompt, silent, [source], { ...no, inputs: [] })).owners).toBe(false);
    expect(await setup(script([[/list of who owns/, true]]).prompt, silent, [source], { ...no, inputs: [] })).not.toHaveProperty("owners");
  });

  test("says so when a range is too big to ask all of it", async () => {
    const s = script([[/Address range/, "10.0.0.0/16"]]);
    await setup(s.prompt, quiet, [source]);
    expect(s.said.join("\n")).toMatch(/first 1024 addresses/);
  });

  test("in a virtual machine it says that it can't know the network", async () => {
    const s = script([[/Address range/, "nonsense"], [/Address range/, "192.168.7.0/24"]]);
    const a = await setup(s.prompt, { ...quiet, router: () => ({ address: "172.20.0.1", virtual: true }) }, [source]);
    expect(a.groups![0]!.ranges).toEqual(["192.168.7.0/24"]);
    expect(s.said.join("\n")).toMatch(/virtual machine[\s\S]*isn't a range/);
  });

  test("other computers need a password, which is stored only as a hash", async () => {
    const s = script([[/other computers/, true], [/Password for the page/, "short"], [/Password for the page/, "long enough"]]);
    const a = await setup(s.prompt, quiet, [source]), text = stringify(a);
    expect(text).not.toMatch(/long enough/);
    expect(parseSettings(text).page).toMatchObject({ address: "0.0.0.0", https: true, password: expect.stringMatching(/^scrypt:/) });
  });
});

test("a source with a key of its own gets one, and the command that puts it in place is shown", async () => {
  const said: string[] = [], got = await bluetooth.setup.ask({ text: async (q, i) => (/login/.test(q) ? "root@router" : i ?? ""), secret: async () => "", choose: async (_, c) => c[0]!.value, yes: async () => true, say: (t) => void said.push(t) }, {}, { key: async (name, line, login) => ({ key: `/k/${name}`, line: line("ssh-ed25519 AAAA x"), install: `put it on ${login}` }) });
  expect(got).toEqual({ ssh: "root@router", key: "/k/bluetooth", place: "router" }); expect(said.join("\n")).toMatch(/restrict,command=[\s\S]*put it on root@router/);
});

describe("a later run shows what can be changed", () => {
  const old = (): Answers => ({
    network: { router: "00:00:5e:00:53:01" }, page: {}, groups: [{ name: "LAN", ranges: ["10.0.0.0/24"], direct: true }], hosts: [{ match: "10.0.0.1", kind: "router" }, { match: "tv", sleeper: true } as any],
    inputs: [{ id: "discover", type: "discover", ranges: ["10.0.0.0/24"], ear: { interface: "eth0" }, ask: true, again: 30 }, { id: "mine", type: "ntopng", title: "Mine", host: "10.0.0.2", password: "right" }],
  });
  /** Whatever isn't in the script is unexpected here, and only the menu itself is answered. */
  const run = async (steps: [RegExp, unknown][], net: Net = silent, a = old(), seen: Device[] = []) => {
    const s = script(steps), menus: string[][] = [], asked: string[] = [], { choose, yes, text, secret } = s.prompt;
    s.prompt.choose = (q, c) => { asked.push(q); if (/What (would|else)/.test(q)) menus.push(c.map((x) => x.name)); return choose(q, c); };
    s.prompt.yes = (q, i) => { asked.push(q); return yes(q, i); }; s.prompt.text = (q, i) => { asked.push(q); return text(q, i); }; s.prompt.secret = (q) => { asked.push(q); return secret(q); };
    return { result: await change(s.prompt, net, [source], a, seen), menus, asked, said: s.said.join("\n"), left: s.left };
  };

  test("only the page is changed, with few questions and nothing sent", async () => {
    const r = await run([[/would you like/, "The page"], [/other computers/, true], [/Password for the page/, "long enough"]]);
    expect(r.result).toEqual({ ...old(), page: { address: "0.0.0.0", password: expect.stringMatching(/^scrypt:/), https: true } });
    expect(r.asked).toHaveLength(6); // the menu twice, others, password, encryption, port
    expect(r.menus[0]![0]).toBe("The page: only for this computer, port 8420");
    expect(r.menus[1]![0]).toBe("The page: open to other computers, encrypted, port 8420");
    expect(JSON.stringify([r.menus, r.asked, r.said])).not.toMatch(/long enough|scrypt|right/);
  });
  test("people can see each other, if somebody wants that", async () => {
    const on = await run([[/would you like/, "don't see each other"], [/see each other in it/, true]]);
    expect(on.result!.page).toEqual({ together: true }); expect(on.menus[1]).toContain("People at the same time: see each other");
    expect((await run([[/would you like/, "People at"], [/see each other in it/, false]], silent, { ...old(), page: { together: true } })).result!.page).toEqual({});
    const first = await setup(script([[/other computers/, true], [/Password for the page/, "long enough"], [/see each other in it/, true]]).prompt, quiet, [source]); expect(first.page).toMatchObject({ together: true, https: true });
  });
  test("another port", async () => {
    const r = await run([[/would you like/, "The page"], [/^Port/, "99999"], [/^Port/, "9000"]]);
    expect(r.result!.page).toEqual({ port: 9000 });
    expect(r.said).toMatch(/1 to 65535/);
  });
  test("nothing changed, or left without saving, gives nothing to save", async () => {
    expect((await run([])).result).toBeUndefined();
    expect((await run([[/would you like/, "The page"], [/^Port/, "9000"], [/What else/, "Leave without"]])).result).toBeUndefined();
  });
  test("a source gets another password, and keeps its name and what was set by hand", async () => {
    const r = await run([[/would you like/, "Sources: mine"], [/so far/, "Change mine"], [/Host/, "10.0.0.7"], [/Secret/, "right"]]);
    expect(r.result!.inputs).toEqual([old().inputs![0], { id: "mine", type: "ntopng", title: "Mine", host: "10.0.0.7", password: "right" }]);
    const no = await run([[/would you like/, "Sources"], [/so far/, "Change mine"], [/Secret/, "wrong"], [/What now/, "Leave it as it was"]]);
    expect(no.result).toBeUndefined();
  });
  test("a source is added and removed", async () => {
    const r = await run([[/would you like/, "Sources"], [/so far/, "Add another source: Source"], [/Host/, "10.0.0.9"], [/Secret/, "right"], [/so far/, "Remove mine"]]);
    expect(r.result!.inputs!.map((i) => i.id)).toEqual(["discover", "ntopng"]);
  });
  test("known devices can be corrected without looking for them", async () => {
    const r = await run([[/would you like/, "Devices"], [/anything wrong/, "10.0.0.20"], [/Its name/, "printer1"]], silent, old(), DEVICES);
    expect(r.result!.hosts).toContainEqual({ match: "00:00:5e:00:53:0a", name: "printer1" });
    expect(r.result!.hosts).toContainEqual({ match: "tv", sleeper: true });
  });
  test("looking needs its yes, and then offers what it found", async () => {
    looked.length = 0;
    const r = await run([[/would you like/, "Look for new"], [/May I look/, true], [/No sources/, "Add a source at switch"], [/Secret/, "right"]], quiet, { ...old(), inputs: [old().inputs![0]!] });
    expect(looked.map((l) => l.ask)).toEqual([true]);
    expect(r.result!.inputs!.map((i) => i.id)).toEqual(["discover", "ntopng"]);
    const no = await run([[/would you like/, "Look for new"], [/May I look/, false]], { ...silent, look: async (o) => { if (o.ask) throw new Error("sent something"); return []; } });
    expect(no.result).toBeUndefined(); // what it may do while it runs stays
  });
  test("another range needs a yes of its own", async () => {
    const steps: [RegExp, unknown][] = [[/would you like/, "Networks"], [/Address range/, "10.0.3.0/24"], [/Address of its router/, "10.0.3.1"]];
    expect((await run(steps)).result!.inputs![0]).toMatchObject({ ranges: ["10.0.3.0/24"], ask: false, ear: { interface: "eth0" }, again: 30 });
    const r = await run([...steps, [/10\.0\.3\.0\/24 what they are, too/, true]]);
    expect(r.result!.inputs![0]).toMatchObject({ ranges: ["10.0.3.0/24"], ask: true });
    expect(r.result!.groups![0]!.ranges).toEqual(["10.0.3.0/24"]);
  });
  test("asking devices can be turned off, and with listening off nothing is left of it", async () => {
    const r = await run([[/would you like/, "Finding devices"], [/How may I listen/, "As before"], [/also ask the devices/, false]], { ...silent, hear: async () => ({ ok: true, text: "" }) });
    expect(r.result!.inputs![0]).toMatchObject({ ask: false, ear: { interface: "eth0" } });
    const off = await run([[/would you like/, "Finding devices"], [/How may I listen/, "Not at all"], [/also ask the devices/, false]]);
    expect(off.result!.inputs!.map((i) => i.id)).toEqual(["mine"]);
  });
  test("everything can still be gone through, and another network is refused", async () => {
    const r = await run([[/would you like/, "Everything"], [/How may I listen/, "As before"], [/other computers/, false], [/list of who owns/, false]], quiet);
    expect(r.result).toEqual({ ...old(), owners: false });
    await expect(run([], silent, { ...old(), network: { router: "00:00:5e:00:53:99" } })).rejects.toThrow(/another network/);
  });
  test("settings that name no network are asked for it first", async () => {
    const r = await run([[/would you like|What else/, "Done"]], silent, { inputs: [] });
    expect(r.result!.groups![0]!.ranges).toEqual(["10.0.0.0/24"]);
  });
  test("the devices come from what localnet3d has seen", () => {
    const file = join(mkdtempSync(join(tmpdir(), "known-")), "state.db"), store = new Store(file);
    store.save([{ id: "a", macs: ["00:00:5e:00:53:0a"], addresses: [["fe80::1", 9], ["10.0.0.20", 5], ["10.0.0.9", 8]], names: [["x", "printer1"]], kinds: [["x", "printer"]], maker: "Maker", first: 1, last: 9 }, { id: "b", macs: [], addresses: ["10.0.0.7"], names: [], kinds: [], first: 1, last: 1 }, { id: "c", macs: [], addresses: ["203.0.113.5"], names: [], kinds: [], first: 1, last: 1 }], {});
    store.close();
    expect(known(file, old())).toEqual([{ address: "10.0.0.7" }, { address: "10.0.0.9", mac: "00:00:5e:00:53:0a", name: "printer1", kind: "printer", maker: "Maker" }]);
    expect(known("/nonexistent/state.db", old())).toEqual([]);
  });
});

test("addresses of a range", () => {
  expect(addressesOf("10.0.0.0/30")).toEqual(["10.0.0.1", "10.0.0.2"]);
  expect(addressesOf("10.0.0.0/24")).toHaveLength(254);
});

describe("reading old answers", () => {
  const file = (text: string) => { const f = join(mkdtempSync(join(tmpdir(), "old-")), "settings.yaml"); writeFileSync(f, text); return f; };
  test("a mistake is told without the line it is in", async () => {
    for (const text of ["inputs:\n  - { id: a, type: snmp, host: x, community: @hunter2 }", "page:\n  password: *hunter2"]) {
      const e = await readAnswers(file(text)).catch((x: Error) => x);
      expect((e as Error).message).toMatch(/line 2|quotes/);
      expect((e as Error).message).not.toMatch(/hunter2/);
    }
  });
  test("no file is a fresh start, but one that can't be read is not", async () => {
    expect(await readAnswers("/nonexistent/settings.yaml")).toEqual({});
    await expect(readAnswers(mkdtempSync(join(tmpdir(), "old-")))).rejects.toThrow(/can't read/);
    expect(await readAnswers(file("groups:\n  - { name: LAN, ranges: [10.0.0.0/24] }"))).toEqual({ groups: [{ name: "LAN", ranges: ["10.0.0.0/24"] }] });
  });
  test("answers can come through a pipe", async () => { expect(await readAnswers("-", true, Readable.from(["groups:\n", "  - { name: LAN, ranges: [10.0.0.0/24] }"]))).toEqual({ groups: [{ name: "LAN", ranges: ["10.0.0.0/24"] }] }); });
  test("nothing printed can move the cursor", () => { expect(printable("a\u001b[2Jb\u009bc\r\nd\u202ee")).toBe("a[2Jbc\nde"); });
});
