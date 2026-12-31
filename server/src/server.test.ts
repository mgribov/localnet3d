import { mkdtemp, readdir, stat, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test, vi } from "vitest";
import WebSocket from "ws";
import { doctor } from "./doctor.ts";
import { DEMO, parseSettings, saveSettings } from "./settings.ts";
import { Runner } from "./runner.ts";
import { place } from "../../engine/src/layout.ts";
import { Store, openStore } from "./store.ts";
import { ends, follow, up, wait } from "./testing.ts";

test("an input that fails is reported and tried again, and the others go on", async () => {
  const s = await up(DEMO.replace("part: health }", "part: health, fail: the login was refused }"));
  await wait(600);
  const layers = s.runner.scene().layers;
  expect(layers.map((l) => l.state)).toEqual(["live", "failed", "live"]);
  expect(layers[1]!.reason).toBe("the login was refused");
  expect(s.logs).toEqual(["demo-health: the login was refused. Trying again in 5 seconds."]);
  expect(s.runner.scene().troubles[0]).toMatchObject({ type: "input", text: "Demo monitoring: the login was refused" });
});

test("places and ids survive a restart", async () => {
  const file = join(await mkdtemp(join(tmpdir(), "l3d-")), "sub", "state.db"), one = await up(DEMO, undefined, new Store(file));
  await wait(400);
  const before = one.runner.scene();
  one.runner.end();
  const two = await up(DEMO, undefined, new Store(file)), after = two.runner.scene();
  for (const [id, p] of Object.entries(before.places)) if (before.hosts[id]?.group !== "Internet") expect(after.places[id]).toEqual(p);
  expect(Object.values(after.hosts).find((h) => h.private)!.label).toMatch(/^phone \d$/);
});

test("a host moved by hand stays there over a restart, for every page, until the usual arrangement is wanted again", async () => {
  const file = join(await mkdtemp(join(tmpdir(), "l3d-")), "state.db"), s = await up(DEMO, undefined, new Store(file)), one = follow(s.live), two = follow(s.live), say = (m: object) => one.ws.send(JSON.stringify(m));
  await wait(500);
  const usual = one.scene!.places, hosts = Object.values(one.scene!.hosts), here = hosts.find((h) => h.group !== "Internet" && h.kind === "server")!.id, far = hosts.find((h) => h.group === "Internet" && !h.gate && usual[h.id])!.id;
  say({ type: "move", host: here, place: [60, 5, -60] });
  say({ type: "move", host: far, place: [0, 0, 0] }); // it can't come to this side
  for (const place of [undefined, [1, 2], [1, null, 3], ["1", 2, 3], { 0: 1 }]) say({ type: "move", host: here, place });
  say({ type: "move", host: "__proto__", place: [1, 2, 3] });
  await wait(700);
  for (const p of [one, two]) expect([p.scene!.places[here], p.scene!.places[`@moved ${here}`], p.scene!.places[far]![2] > 80]).toEqual([[60, 5, -60], [60, 5, -60], true]);
  expect(Object.keys(one.scene!.places).filter((id) => id.startsWith("@moved")).length).toBe(2);
  s.runner.regroup();
  expect(s.runner.scene().places[far]).toEqual(one.scene!.places[far]);
  s.runner.engine.onJoin(here, "another id"); // it turned out to have a hardware address
  expect((s.runner as any).places["@moved another id"]).toEqual([60, 5, -60]);
  s.runner.engine.onJoin("another id", here);
  s.runner.end();
  const again = await up(DEMO, undefined, new Store(file));
  await wait(300);
  expect(again.runner.scene().places[here]).toEqual([60, 5, -60]);
  again.runner.arrange();
  const back = again.runner.scene();
  expect(Object.keys(back.places).filter((id) => id.startsWith("@moved"))).toEqual([]);
  expect(back.places[here]).toEqual(usual[here]);
}, 9000);

test("a new network is put in order while it is being found, and afterwards only when asked", () => {
  const settings = parseSettings("groups:\n  - { name: LAN, ranges: [10.0.0.0/24], direct: true }\ninputs:\n  - { id: x, type: demo, title: X, part: traffic }"), store = new Store(":memory:"), t0 = Date.now(), at = { t: t0 }, clock = vi.spyOn(Date, "now").mockImplementation(() => at.t);
  try {
    const r = new Runner(settings, store, () => {}, undefined, 60_000), id = settings.inputs[0]!.id;
    const find = (from: number, n: number, kind?: string) => r.engine.apply(Array.from({ length: n }, (_, i) => ({ fact: "host", source: id, at: at.t, address: `10.0.0.${from + i}`, ...(kind && { kind }) })) as any, at.t);
    const places = () => Object.fromEntries(Object.entries(r.scene().places).filter(([k]) => !k.startsWith("@")));
    find(10, 3); places();
    at.t += 11_000; find(20, 20, "server");
    const second = places();
    const fresh = place(Object.values(r.scene().hosts), {}, ["LAN"]);
    expect(second).toEqual(Object.fromEntries(Object.entries(fresh).filter(([k]) => !k.startsWith("@"))));
    at.t += 70_000; places(); find(50, 9, "phone"); at.t += 11_000;
    const third = places();
    for (const k of Object.keys(second)) expect(third[k]).toEqual(second[k]);
    expect(Object.keys(third).length).toBe(32);
  } finally { clock.mockRestore(); }
});

test("internet hosts keep their places over a restart, also when a page asks before the first traffic", async () => {
  const file = join(await mkdtemp(join(tmpdir(), "l3d-")), "state.db"), one = await up(DEMO, undefined, new Store(file));
  await wait(400);
  const before = one.runner.scene(), far = Object.values(before.hosts).filter((h) => h.group === "Internet").map((h) => h.id);
  expect(far.length).toBeGreaterThan(5);
  one.runner.end();
  const settings = parseSettings(DEMO), two = new Runner(settings, new Store(file), () => {});
  expect(Object.keys(two.scene().places).filter((id) => far.includes(id))).toEqual([]); // nobody is there yet
  two.scene();
  two.start();
  ends.push(() => two.end());
  await wait(400);
  const after = two.scene();
  for (const id of far) if (after.places[id]) expect(after.places[id]).toEqual(before.places[id]);
  expect(far.filter((id) => after.places[id]).length).toBeGreaterThan(5);
});

test("a new device is told, stays new until somebody knows it, and all of it survives a restart", async () => {
  const file = join(await mkdtemp(join(tmpdir(), "l3d-")), "state.db"), s = await up(DEMO.replace("learn: 0.001", "learn: 0"), undefined, new Store(file)), page = follow(s.live), events = () => page.got.filter((m: any) => m.type === "events").flatMap((m: any) => m.events) as any[];
  await wait(300);
  s.runner.watch(Date.now()); // the devices of the start are new, too, as nothing was learned
  for (const h of Object.keys(s.runner.scene().hosts)) s.runner.know(h);
  s.runner.control("new-device", true);
  await wait(2700);
  s.runner.watch(Date.now());
  await wait(700);
  const id = Object.values(page.scene!.hosts).find((h) => h.addresses.includes("10.0.0.199"))!.id;
  expect(page.scene!.troubles).toMatchObject([{ type: "new", host: id }]);
  expect(events().at(-1)).toMatchObject({ type: "new", host: id, text: "10.0.0.199 is new here" });
  page.ws.send(JSON.stringify({ type: "know", host: id }));
  page.ws.send(JSON.stringify({ type: "know", host: { a: 1 } }));
  await wait(700);
  expect(page.scene!.troubles).toEqual([]);
  s.runner.end();
  const store = new Store(file), again = new Runner(parseSettings(DEMO), store, () => {});
  expect(again.events.at(-1)!.event).toMatchObject({ type: "new", host: id });
  expect(again.watcher.strange().macs).toContain("02:00:5e:00:53:c7");
}, 9000);

test("a damaged row costs only itself, and old problems stay in the log until they are over", async () => {
  const file = join(await mkdtemp(join(tmpdir(), "l3d-")), "state.db"), store = new Store(file), now = Date.now(), old = { at: now - 9 * 86_400_000, key: "check a disk", type: "critical" as const, text: "a, disk: full", host: "a" };
  store.save([], {}, { since: 5, macs: { "00:00:5e:00:53:01": 0 } }, [{ id: "1", event: old }, { id: "2", event: { ...old, key: "gone b", type: "gone" } }]);
  store.close();
  const raw = new DatabaseSync(file);
  raw.exec("INSERT INTO learned VALUES ('macs bad', '{'); INSERT INTO events VALUES ('0', 'x')");
  raw.close();
  const runner = new Runner(parseSettings("inputs: []"), new Store(file), () => {});
  expect(runner.watcher.strange().macs).toEqual(["00:00:5e:00:53:01"]);
  runner.watch(now);
  expect(runner.events.map((e) => e.event.key)).toEqual(["check a disk"]);
});
test("a device that became private loses its name in old events, too", async () => {
  const file = join(await mkdtemp(join(tmpdir(), "l3d-")), "state.db"), store = new Store(file), mac = "00:00:5e:00:53:01";
  store.save([{ id: mac, macs: [mac], addresses: [["10.0.0.5", 1]], names: [["x", "annas-iphone.home"]], kinds: [["x", "phone"]], first: 1, last: Date.now() }], {}, {}, [{ id: "1", event: { at: Date.now(), key: "new x", type: "new", text: "annas-iphone is new here" } }]);
  store.close();
  const runner = new Runner(parseSettings("hosts:\n  - { match: annas-iphone, private: true }\ninputs: []"), new Store(file), () => {});
  expect(runner.events[0]!.event.text).toBe("phone 1 is new here");
});

describe("a card that is full, read-only or damaged", () => {
  test("a damaged file is put aside, and it starts with an empty one", async () => {
    const dir = await mkdtemp(join(tmpdir(), "l3d-")), file = join(dir, "state.db"), logs: string[] = [];
    await writeFile(file, "this is no database, but it has some length to it".repeat(100));
    const s = openStore(file, (t) => logs.push(t));
    expect([s.hosts(), s.trouble, (await readdir(dir)).filter((f) => f.startsWith("state.db.damaged")).length]).toEqual([[], undefined, 1]);
    expect(logs.join()).toMatch(/damaged.*state\.db\.damaged/);
  });
  test("without a place to write, it runs and says so", () => {
    const logs: string[] = [], s = openStore("/dev/null/state.db", (t) => logs.push(t)), runner = new Runner(parseSettings(DEMO), s, () => {});
    expect(runner.scene().troubles).toMatchObject([{ type: "warning", text: expect.stringMatching(/can't save.*forgotten/) }]);
    runner.save();
    expect(logs).toHaveLength(1);
  });
  test("a save that fails while running shows, until one works again", async () => {
    const runner = new Runner(parseSettings(DEMO), new Store(":memory:"), () => {}), store = (runner as any).store as Store, save = store.save.bind(store);
    store.save = () => { throw new Error("database or disk is full"); };
    runner.save();
    expect(runner.scene().troubles[0]).toMatchObject({ type: "warning", text: expect.stringMatching(/disk is full/) });
    store.save = save; runner.save();
    expect(runner.scene().troubles).toEqual([]);
  });
});

describe("hostile and broken connections", () => {
  const raw = (port: number, text: string, reset = false) => new Promise<string>((done) => {
    let got = "";
    const s = connect(port, "127.0.0.1", () => { s.write(text); if (reset) setTimeout(() => s.resetAndDestroy(), 5); });
    s.on("data", (d) => { got += d; }).on("close", () => done(got)).on("error", () => {});
    setTimeout(() => s.destroy(), 700);
  });
  const upgrade = (path: string, host: string, origin?: string) => `GET ${path} HTTP/1.1\r\nHost: ${host}\r\n${origin ? `Origin: ${origin}\r\n` : ""}Connection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`;

  test("odd messages from a page don't stop it either", async () => {
    const s = await up(), page = follow(s.live);
    await wait(200);
    for (const host of ["constructor", "__proto__", "toString", "", "|", "@internet|constructor"]) for (const type of ["know", "links", "watch", "again", "profile", "owners", "constructor"]) page.ws.send(JSON.stringify({ type, host, lines: [host, `${host}|${host}`], addresses: [host], n: host }));
    for (const x of ["null", "[]", "1", '"x"', "{}", '{"type":{}}']) page.ws.send(x);
    await wait(300);
    expect(await (await fetch(`${s.url}/health`)).json()).toEqual({ ok: true });
    expect(page.scene).toBeDefined();
  });
  test("nothing a stranger sends stops the server", async () => {
    const s = await up(DEMO, "open sesame");
    await Promise.all([raw(s.port, upgrade("//", "x")), raw(s.port, "GET // HTTP/1.1\r\nHost: x\r\n\r\n"), raw(s.port, upgrade("/live", "x"), true), raw(s.port, "nonsense\r\n\r\n")]);
    expect((await fetch(`${s.url}/health`)).status).toBe(200);
  });
  test("without a password, only this computer's own names are answered", async () => {
    const s = await up();
    expect(await raw(s.port, upgrade("/live", `evil.example:${s.port}`, `http://evil.example:${s.port}`))).toMatch(/^HTTP\/1.1 40[13]/);
    expect(await raw(s.port, `GET / HTTP/1.1\r\nHost: evil.example\r\n\r\n`)).toMatch(/^HTTP\/1.1 403/);
    expect(await raw(s.port, upgrade("/live", `localhost:${s.port}`, `http://localhost:${s.port}`))).toMatch(/^HTTP\/1.1 101/);
  });
  test("a quiet server still gives signs of life", async () => {
    const s = await up("inputs: []"), page = follow(s.live);
    await wait(5200);
    expect(page.got.length).toBeGreaterThanOrEqual(3);
  }, 9000);
});

test("a page can ask who is who, but not for the settings of sources", async () => {
  const s = await up(DEMO.replace("part: health }", "part: health, fail: hush-hush }")), page = follow(s.live);
  await wait(300);
  page.ws.send(JSON.stringify({ type: "profile" }));
  await wait(200);
  const { profile } = page.got.find((m: any) => m.type === "profile") as any;
  expect(profile.groups.map((g: any) => g.name)).toEqual(["Home", "Servers", "Gadgets"]);
  expect(profile.hosts[0]).toEqual({ match: "phone-1", private: true });
  expect(profile.known.length).toBeGreaterThan(30);
  expect(Object.keys(profile)).toEqual(expect.arrayContaining(["usual", "macs", "learning"]));
  expect(JSON.stringify(profile)).not.toMatch(/hush/);
});

test("secrets never leave with a message, and wrong facts are dropped", async () => {
  const s = await up(DEMO.replace("part: health }", "part: health, seed: hunter2, fail: no answer from hunter2 }"));
  const m = s.runner as any, demo = m.settings.inputs[1].module;
  await wait(200);
  expect(s.logs.join()).toMatch(/hunter2/); // the demo has no secrets ...
  demo.secrets.push("seed");
  try {
    const t = await up(DEMO.replace("part: health }", "part: health, seed: hunter2, fail: no answer from hunter2 }"));
    await wait(200);
    expect(JSON.stringify([t.logs, t.runner.scene().layers])).not.toMatch(/hunter2/); // ... but with one, it is blanked
  } finally { demo.secrets.pop(); }
  s.runner.take("demo-traffic", [{ fact: "host", source: "demo-traffic", at: NaN, address: "10.0.0.77" } as any, { fact: "host", source: "demo-traffic", at: Date.now(), address: "10.0.0.78" }]);
  const all = Object.values(s.runner.scene().hosts).flatMap((h) => h.addresses);
  expect([all.includes("10.0.0.77"), all.includes("10.0.0.78")]).toEqual([false, true]);
});

test("a save that fails is made up for later", () => {
  const store = new Store(":memory:"), db = (store as any).db, h = (id: string) => ({ id, macs: [], addresses: [], names: [], kinds: [], first: 1, last: 1 }) as any;
  db.exec("CREATE TRIGGER full BEFORE INSERT ON places BEGIN SELECT RAISE(ROLLBACK, 'disk full'); END");
  expect(() => store.save([h("a")], { a: [1, 2, 3] })).toThrow(/disk full/);
  db.exec("DROP TRIGGER full");
  store.save([h("a")], { a: [1, 2, 3] });
  expect([store.hosts().length, store.places()]).toEqual([1, { a: [1, 2, 3] }]);
});

describe("login", () => {
  const enter = (url: string, password: string, headers = {}) => fetch(`${url}/login`, { method: "POST", body: new URLSearchParams({ password }), redirect: "manual", headers });

  test("nothing without the password, everything with it", async () => {
    const s = await up(DEMO, "open sesame");
    expect(await (await fetch(s.url)).text()).toMatch(/type="password"/);
    expect((await fetch(`${s.url}/assets/x.js`)).status).toBe(401);
    expect((await fetch(`${s.url}/session`)).status).toBe(401);
    const stranger = follow(s.live);
    expect((await enter(s.url, "guess")).status).toBe(401);
    const r = await enter(s.url, "open sesame"), cookie = r.headers.get("set-cookie")!;
    expect(cookie).toMatch(/HttpOnly; SameSite=Strict/);
    const page = follow(s.live, { cookie: cookie.split(";")[0] }), other = follow(s.live, { cookie: cookie.split(";")[0], origin: "http://evil.example" });
    await wait(300);
    expect([stranger.failed, page.scene !== undefined, other.failed]).toEqual([true, true, true]);
    expect((await enter(s.url, "open sesame", { origin: "http://evil.example" })).status).toBe(403);
    // Browsers hide where a form comes from when the page asks them to, and say apart from that whether it is the same site.
    expect((await enter(s.url, "open sesame", { origin: "null", "sec-fetch-site": "same-origin" })).status).toBe(303);
    for (const site of [undefined, "cross-site", "same-site"]) expect((await enter(s.url, "open sesame", { origin: "null", ...(site && { "sec-fetch-site": site }) })).status).toBe(403);
  });

  test("five wrong guesses cost a minute, also for the right password", async () => {
    const s = await up(DEMO, "open sesame");
    for (let i = 0; i < 5; i++) expect((await enter(s.url, `guess ${i}`)).status).toBe(401);
    expect((await enter(s.url, "open sesame")).status).toBe(429);
  });

  test("files outside the page can't be fetched", async () => {
    const s = await up();
    for (const p of ["/../package.json", "/%2e%2e/package.json", "/..%2fpackage.json"]) expect((await fetch(s.url + p)).status).toBe(404);
  });
});

describe("settings", () => {
  const wrong = (yaml: string) => { try { parseSettings(yaml, "s.yaml"); return "accepted"; } catch (e) { return (e as Error).message; } };
  test("shapes for kinds and single hosts, and no others", () => {
    const s = parseSettings("shapes: { home: cylinder, web: diamond }\nhosts:\n  - { match: server1, kind: web, shape: tower }\n");
    expect([s.shapes, s.hosts[0]!.shape]).toEqual([{ home: "cylinder", web: "diamond" }, "tower"]);
    for (const bad of ["shapes: { home: banana }", "shapes: { bananas: cube }", "hosts:\n  - { match: x, shape: banana }"]) expect(() => parseSettings(bad)).toThrow(/shape|bananas/i);
  });
  test("a mistake is named with its line", () => {
    expect(wrong("page:\n  port: 99999\n")).toMatch(/^s\.yaml, line 2: page\.port: /);
    expect(wrong("groups:\n  - name: x\n    ranges: [banana]\n")).toMatch(/^s\.yaml, line 3: .*not a range/);
    expect(wrong("inputs:\n  - id: a\n    type: ntopgn\n")).toMatch(/^s\.yaml, line 3: no such input: ntopgn/);
    expect(wrong("inputs:\n  - { id: a, type: demo }\n  - { id: a, type: demo }\n")).toMatch(/line 3: there are two inputs called a/);
    expect(wrong("page:\n\tport: 1\n")).toMatch(/line 2/);
    expect(wrong("pages: {}\n")).toMatch(/pages/);
  });
  test("a password that looks like YAML isn't repeated either", () => {
    expect(wrong("inputs:\n  - { id: n, type: ntopng, password: *hunter2 }\n")).toMatch(/^s\.yaml(?!.*hunter2)/);
  });
  test("settings that could never work are refused", () => {
    expect(wrong("page: { password: plain }")).toMatch(/page\.password: .*setup/);
    expect(wrong("page: { certificate: /x }")).toMatch(/certificate/);
    expect(wrong("groups: [{ name: x, ranges: [192.168.1.0/] }]")).toMatch(/not a range/);
  });
  test("a wrong password setting isn't repeated", () => {
    expect(wrong("inputs:\n  - { id: n, type: ntopng, url: 'http://x', user: u, password: [hunter2], interface: 0 }\n")).toMatch(/^s\.yaml, line 2: inputs\.0\.password: (?!.*hunter2)/);
  });
  test("other computers need a password first", () => {
    expect(wrong("page: { address: 0.0.0.0 }\n")).toMatch(/needs a password/);
    expect(parseSettings("page: { address: 0.0.0.0, password: \"scrypt:aa:bb\" }").page.port).toBe(8420);
  });
  test("the file is private", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "l3d-")), "deep", "settings.yaml");
    await saveSettings({ inputs: [] }, file);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect((await stat(join(file, ".."))).mode & 0o777).toBe(0o700);
  });
});

describe("doctor", () => {
  test("judges each source, and never tells a password", async () => {
    const s = parseSettings("inputs:\n  - { id: s, type: snmp, host: no.such.invalid, community: hush-hush }\n  - { id: d, type: demo }\n");
    const l = await doctor(s, [{ id: "x", macs: ["00:00:5e:00:53:01"], addresses: [], names: [], kinds: [], first: 1, last: 1 }]);
    expect(l[0]).toEqual({ is: "bad", text: "Switch: can't find no.such.invalid" });
    expect(l[1]!.is).toBe("good");
    expect(l.map((x) => x.text).join()).toMatch(/1 device has no name/);
    expect(JSON.stringify(l)).not.toMatch(/hush/);
  });
  test("says when the password travels in the open", async () => {
    const page = (more: string) => doctor(parseSettings(`page: { address: 0.0.0.0, password: "scrypt:aa:bb"${more} }`), []).then((l) => l.filter((x) => x.is === "bad").map((x) => x.text).join());
    expect([await page(""), await page(", https: true"), await page(", certificate: a, key: b")]).toEqual([expect.stringMatching(/isn't encrypted/), "", ""]);
  });
  test("says when internet hosts can't be grouped", async () => {
    const text = async (yaml: string) => (await doctor(parseSettings(yaml), [])).map((l) => l.text).join();
    expect(await text("owners: false")).toMatch(/isn't allowed to fetch the list of who owns/);
    expect(await text("inputs: []")).not.toMatch(/who owns/);
  });
  test("says what is missing without any source", async () => {
    const l = await doctor(parseSettings("inputs: []"), []);
    expect(l.every((x) => x.is === "missing")).toBe(true);
    expect(l.length).toBeGreaterThan(3);
  });
});
