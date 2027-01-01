import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, describe, expect, test } from "vitest";
import { WebSocketServer } from "ws";
import { Engine } from "../../engine/src/engine.ts";
import { fact } from "../../engine/src/facts.ts";
import { testContract } from "../testing/contract.ts";
import { Talk } from "./api.ts";
import ha from "./index.ts";
import { abouts } from "./read.ts";
import type { Entity, Home, State } from "./read.ts";

const T = 1_800_000_000_000, MAC = "00:00:5e:00:53:0a", HOMEID = "0123456789ABCDEF-00000000000000A1";
const entity = (entity_id: string, device_id: string, more: Partial<Entity> = {}): Entity => ({ entity_id, device_id, ...more }), state = (entity_id: string, s: string, attributes: Record<string, unknown> = {}): State => ({ entity_id, state: s, last_changed: new Date(T - 3_600_000).toISOString(), attributes });
const home = (): Home => ({
  areas: [{ area_id: "a1", name: "Office" }],
  devices: [
    { id: "plug", name: "P1", name_by_user: "Desk plug", manufacturer: "Maker", model: "P1", sw_version: "1.0.2", area_id: "a1", identifiers: [["matter", `deviceid_${HOMEID}-MatterNodeDevice`], ["matter", "serial_x"]], connections: [] },
    { id: "tv", name: "TV 1", connections: [["mac", "00-00-5E-00-53-0A"], ["bluetooth", MAC]], identifiers: [["x", "1"]] },
    { id: "printer", name: "printer1", configuration_url: "http://10.0.0.20/index.html", connections: [] },
    { id: "bulb behind a hub", name: "bulb" }, { id: "hygro", name: "Tag 1", manufacturer: "Maker", connections: [["bluetooth", "00:00:5E:00:53:0F"]] }, { id: "hci", name: "hci0 (00:00:5E:00:53:0E)", connections: [["bluetooth", "00:00:5E:00:53:0E"]] }, { id: "add-on", entry_type: "service", configuration_url: "http://10.0.0.9" }, { id: "off", disabled_by: "user", connections: [["mac", MAC]] },
  ],
  entities: [entity("switch.p", "plug"), entity("sensor.w", "plug"), entity("sensor.e", "plug", { original_name: "Today" }), entity("sensor.v", "plug"), entity("switch.led", "plug", { entity_category: "config" }), entity("update.p", "plug"), entity("binary_sensor.door", "plug"), entity("person.x", "plug"), entity("lock.l", "plug"), entity("device_tracker.t", "plug"),
    entity("media_player.tv", "tv"), entity("sensor.t", "hygro"), entity("sensor.r", "hygro"), entity("sensor.h", "hci"), entity("sensor.ink", "printer", { platform: "ipp", original_name: "Black ink" }), entity("sensor.hidden", "plug", { hidden_by: "user" }), entity("sensor.off", "plug", { disabled_by: "user" })],
  states: [state("switch.p", "on"), state("sensor.w", "45.27", { device_class: "power", unit_of_measurement: "W" }), state("sensor.e", "0.3", { device_class: "energy", unit_of_measurement: "kWh" }), state("sensor.v", "unknown", { device_class: "temperature" }), state("switch.led", "on"), state("update.p", "on", { installed_version: "1.0.2", latest_version: "1.1" }),
    state("binary_sensor.door", "on", { device_class: "door" }), state("person.x", "home", { latitude: 1 }), state("lock.l", "unlocked"), state("device_tracker.t", "not_home", { latitude: 1.5, longitude: 2 }), state("media_player.tv", "unavailable"), state("sensor.t", "21.44", { device_class: "temperature", unit_of_measurement: "°C" }), state("sensor.r", "-71", { device_class: "signal_strength", unit_of_measurement: "dBm" }), state("sensor.h", "1"), state("sensor.ink", "40", { unit_of_measurement: "%" }), state("sensor.hidden", "5", { device_class: "power" })],
});

/** A stand-in for Home Assistant. `asked` is everything it was told. */
const fake = async (how: "good" | "stalls" | "nonsense" | "web page" | "no list" = "good") => {
  const asked: any[] = [], h = home(), server = createServer((q, r) => void r.end(q.url === "/manifest.json" ? '{"name": "Home Assistant"}' : "hello")), sockets = new WebSocketServer({ noServer: true });
  if (how !== "web page") server.on("upgrade", (q, s, head) => sockets.handleUpgrade(q, s, head, (ws) => {
    ws.send(how === "nonsense" ? "<html>" : JSON.stringify({ type: "auth_required" }));
    ws.on("message", (d) => { const m = JSON.parse(String(d)); asked.push(m);
      if (m.type === "auth") return void ws.send(JSON.stringify({ type: m.access_token === "right-token" ? "auth_ok" : "auth_invalid", message: "secret-wrong" }));
      if (how === "stalls") return;
      ws.send(JSON.stringify({ id: m.id, type: "result", success: true, result: how === "no list" ? {} : ({ "config/device_registry/list": h.devices, "config/entity_registry/list": h.entities, "config/area_registry/list": h.areas, get_states: h.states } as any)[m.type] })); });
  }));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done)); server.unref();
  afterAll(() => { for (const c of sockets.clients) c.terminate(); server.closeAllConnections(); server.close(); });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked, home: h };
};

testContract(ha, async () => ({
  good: { url: (await fake()).url, token: "right-token", seconds: 5 },
  bad: [{ settings: { url: "nothing", token: "x" }, field: "url" }, { settings: { url: "http://10.0.0.9", token: "" }, field: "token" }],
  broken: { refuses: { url: (await fake()).url, token: "secret-wrong", seconds: 5 }, stalls: { url: (await fake("stalls")).url, token: "right-token", seconds: 5 }, nonsense: { url: (await fake("nonsense")).url, token: "right-token", seconds: 5 } },
  secrets: ["right-token", "secret-wrong"], patience: 9500,
}) as any);

test("it only reads, and nothing else can be asked", async () => {
  const f = await fake(), stop = new AbortController(), facts: unknown[] = [];
  await ha.create({ url: f.url, token: "right-token", seconds: 5 }, { id: "ha", now: Date.now, log() {} }).run((x) => { facts.push(...x); stop.abort(); }, stop.signal);
  expect(f.asked.map((m) => m.type).sort()).toEqual(["auth", "config/area_registry/list", "config/device_registry/list", "config/entity_registry/list", "get_states"]);
  const t = await Talk.open(f.url, "right-token"); await expect(t.ask("call_service" as any)).rejects.toThrow(); t.close();
  expect(f.asked.some((m) => m.type === "call_service")).toBe(false); expect(facts.length).toBeGreaterThan(2);
});
test("other answers are named", async () => {
  await expect(Talk.open((await fake("web page")).url, "x")).rejects.toThrow(/not like Home Assistant|no connection/);
  await expect(ha.setup.test({ url: (await fake("no list")).url, token: "right-token", seconds: 15 })).rejects.toThrow(/without a list/);
  await expect(Talk.open("http://127.0.0.1:1", "x")).rejects.toThrow(/nothing answers/);
  expect((await ha.setup.test({ url: (await fake()).url, token: "right-token", seconds: 15 })).text).toBe("knows 8 devices, and 3 of them can be recognized on a network");
});

describe("what it says of a device", () => {
  const facts = abouts(home(), "ha", T), all = facts.flatMap((f) => (f.fact === "about" ? [f] : [])), of = (id: string) => all.find((f) => f.id === id)!;
  test("a Bluetooth sensor is heard by Home Assistant, and its own adapter isn't", () => {
    expect(facts.filter((f) => f.fact === "nearby")).toEqual([{ fact: "nearby", source: "ha", at: T, ear: "Home Assistant", address: "00:00:5e:00:53:0f", kind: "sensor", rssi: -71, name: "Tag 1", maker: "Maker", values: [{ name: "Temperature", value: "21.4 °C" }, { name: "Signal", value: "-71 dBm" }] }]);
  });
  test("name, room, model, firmware and measurements", () => {
    for (const f of all) expect(fact.safeParse(f).success).toBe(true);
    expect(of("plug")).toEqual({ fact: "about", source: "ha", at: T, id: "plug", alias: [`matter:${HOMEID.toLowerCase()}`], name: "Desk plug", given: true, kind: "home", why: "Home Assistant has it as a switch", maker: "Maker", model: "P1", room: "Office", version: "1.0.2", update: "1.1", values: [{ name: "Switch", value: "on" }, { name: "Power", value: "45.3 W" }, { name: "Today", value: "0.3 kWh" }] });
    expect(of("printer")).toMatchObject({ address: "10.0.0.20", kind: "printer", values: [{ name: "Black ink", value: "40 %" }] });
    expect(of("tv")).toMatchObject({ mac: MAC, away: T - 3_600_000, values: [] });
    expect(all.map((f) => f.id).sort()).toEqual(["plug", "printer", "tv"]);
  });
  test("nothing about people, doors and places", () => { expect(JSON.stringify(all)).not.toMatch(/door|person|unlocked|not_home|latitude|1\.5/); });
  test("odd data costs nothing", () => { expect(abouts({ devices: [null, 5, { id: "x", connections: "no", identifiers: [[]] }] as any, entities: [null] as any, areas: undefined as any, states: {} as any }, "ha", T)).toEqual([]); });
});

describe("on the map", () => {
  const engine = () => new Engine({ inputs: [{ id: "discover", title: "D", staleAfter: 1e9 }, { id: "ha", title: "Home Assistant", staleAfter: 60_000 }], groups: [{ name: "LAN", ranges: ["10.0.0.0/24"], direct: true }], hosts: [] });
  const seen = (more: object) => ({ fact: "host" as const, source: "discover", at: T, sure: true, ...more });
  test("a Matter device is recognized by the name it announces, and others by address", () => {
    const e = engine(); e.apply([seen({ address: "10.0.0.5", mac: "00:00:5e:00:53:01", name: "p1", alias: ["matter:ffffffffffffffff-0000000000000001", `matter:${HOMEID.toLowerCase()}`] }), seen({ address: "10.0.0.6", mac: MAC }), seen({ address: "10.0.0.20", mac: "00:00:5e:00:53:02" })] as any, T);
    e.apply(abouts(home(), "ha", T), T);
    const { hosts } = e.picture(), by = (a: string) => Object.values(hosts).find((h) => h.addresses.includes(a))!;
    expect(Object.keys(hosts)).toHaveLength(3);
    expect(by("10.0.0.5")).toMatchObject({ label: "Desk plug", names: ["Desk plug", "p1"], kind: "home", state: "unwatched", about: [{ source: "ha", room: "Office", update: "1.1", stale: false }] });
    expect(by("10.0.0.6")).toMatchObject({ label: "TV 1", kind: "media", about: [{ away: T - 3_600_000 }] }); expect(by("10.0.0.20").about![0]!.values).toHaveLength(1);
    expect(JSON.stringify(hosts)).not.toMatch(/matter:/);
    // The source stops, and a device that is taken out there is forgotten.
    e.tick(T + 100_000); expect(Object.values(e.picture().hosts).find((h) => h.about)!.about![0]!.stale).toBe(true);
    e.apply(abouts({ ...home(), devices: home().devices.slice(1) }, "ha", T + 400_000), T + 400_000); expect(by("10.0.0.5").id in e.picture().hosts && e.picture().hosts[by("10.0.0.5").id]!.about).toBeUndefined();
  });
  test("devices nobody has seen on the network make no hosts, and an address that is another device's by now isn't trusted", () => {
    const e = engine(); e.apply(abouts(home(), "ha", T), T); expect(e.picture().hosts).toEqual({});
    e.apply([seen({ address: "10.0.0.6", mac: "00:00:5e:00:53:77" })] as any, T);
    e.apply([{ fact: "about", source: "ha", at: T, id: "x", mac: MAC, address: "10.0.0.6", name: "TV", values: [] }], T); expect(Object.values(e.picture().hosts)[0]!.about).toBeUndefined();
  });
  test("it is remembered over a restart which device announced what", () => {
    const e = engine(); e.apply([seen({ address: "10.0.0.5", mac: "00:00:5e:00:53:01", alias: [`matter:${HOMEID.toLowerCase()}`] })] as any, T);
    const again = new Engine({ inputs: [{ id: "ha", title: "H", staleAfter: 60_000 }], groups: [{ name: "LAN", ranges: ["10.0.0.0/24"], direct: true }], hosts: [], known: JSON.parse(JSON.stringify(e.known())) });
    again.apply(abouts(home(), "ha", T), T); expect(Object.values(again.picture().hosts)[0]!.label).toBe("Desk plug");
  });
});
