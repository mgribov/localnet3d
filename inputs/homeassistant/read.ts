/**
 * What Home Assistant knows of a device, in facts. Only from a list of things that are about the device itself: who is at home, doors, locks, movement,
 * places on a map and what somebody watches stay there, because several people may look at the same page.
 */
import { isOneMac, isV6, toNumber } from "../../engine/src/addresses.ts";
import type { AboutFact, HostKind, NearbyFact } from "../../engine/src/facts.ts";
import { clean } from "../../engine/src/text.ts";

export interface Device { id: string; name?: string | null; name_by_user?: string | null; manufacturer?: string | null; model?: string | null; sw_version?: string | null; area_id?: string | null; connections?: [string, string][]; identifiers?: string[][]; configuration_url?: string | null; disabled_by?: string | null; entry_type?: string | null }
export interface Entity { entity_id: string; device_id?: string | null; name?: string | null; original_name?: string | null; disabled_by?: string | null; hidden_by?: string | null; entity_category?: string | null; platform?: string }
export interface State { entity_id: string; state: string; last_changed?: string; attributes?: Record<string, unknown> }
export interface Area { area_id: string; name: string }
export interface Home { devices: Device[]; entities: Entity[]; areas: Area[]; states: State[] }

/** What is measured, most telling first. */
const MEASURES: Record<string, string> = { power: "Power", energy: "Energy", temperature: "Temperature", humidity: "Humidity", battery: "Battery", signal_strength: "Signal", carbon_dioxide: "CO2", pm25: "Fine dust", illuminance: "Brightness", atmospheric_pressure: "Air pressure" };
const ORDER = Object.keys(MEASURES);
const SUPPLIES = /\b(ink|toner|cartridge|drum)\b/i;
const SWITCHED: Record<string, string> = { switch: "Switch", light: "Light", fan: "Fan", humidifier: "Humidifier" };
const KINDS: [string, HostKind, string][] = [["camera", "camera", "camera"], ["media_player", "media", "media player"], ["light", "home", "light"], ["switch", "home", "switch"], ["climate", "home", "thermostat"], ["fan", "home", "fan"], ["vacuum", "home", "vacuum cleaner"]];
const list = <T,>(x: unknown): T[] => (Array.isArray(x) ? x.filter((v) => v && typeof v === "object") : []);
const text = (x: unknown, most = 60) => (typeof x === "string" || typeof x === "number" ? clean(String(x), most) : undefined);
const domain = (id: string) => id.slice(0, id.indexOf("."));
const number = (s: string) => { const v = Number(s); return s.trim() !== "" && Number.isFinite(v) ? String(Math.round(v * 10) / 10) : undefined; };

export function abouts(home: Home, source: string, at: number): (AboutFact | NearbyFact)[] {
  const rooms = new Map(list<Area>(home.areas).map((a) => [a.area_id, text(a.name)])), states = new Map(list<State>(home.states).map((s) => [s.entity_id, s])), owned = new Map<string, Entity[]>(), facts: (AboutFact | NearbyFact)[] = [];
  for (const e of list<Entity>(home.entities)) if (e.device_id && typeof e.entity_id === "string" && !e.disabled_by) owned.set(e.device_id, [...(owned.get(e.device_id) ?? []), e]);
  for (const d of list<Device>(home.devices)) {
    if (typeof d.id !== "string" || d.disabled_by || d.entry_type === "service") continue;
    const entities = owned.get(d.id) ?? [], alias = [...new Set(list<string[]>(d.identifiers).flatMap(([kind, id]) => { const m = kind === "matter" && /^deviceid_([0-9a-f]{16}-[0-9a-f]{16})/i.exec(String(id)); return m ? [`matter:${m[1]!.toLowerCase()}`] : []; }))].slice(0, 12);
    const macs = [...new Set(list<[string, string]>(d.connections).flatMap(([kind, v]) => { const m = String(v).toLowerCase().replaceAll("-", ":"); return kind === "mac" && /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/.test(m) && isOneMac(m) ? [m] : []; }))].slice(0, 4), address = addressOf(d, entities, states);
    // Its own adapters are devices, too, but nothing that is heard.
    const air = /^hci\d/.test(d.name ?? "") ? undefined : list<[string, string]>(d.connections).map(([kind, v]) => (kind === "bluetooth" ? String(v).toLowerCase() : "")).find((m) => /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/.test(m));
    if (!alias.length && !macs.length && !address && !air) continue; // behind a hub, or not on the network at all

    const values: { name: string; value: string; rank: number }[] = [], live: State[] = [];
    let version = text(d.sw_version, 40), update: string | undefined;
    for (const e of entities) {
      const s = states.get(e.entity_id), kind = domain(e.entity_id), a = s?.attributes ?? {}, measure = typeof a.device_class === "string" ? a.device_class : "", own = text(e.name ?? e.original_name, 30);
      if (!s || typeof s.state !== "string") continue;
      live.push(s);
      if (kind === "update") { if (s.state === "on") update = text(a.latest_version, 40) ?? "waiting"; version ??= text(a.installed_version, 40); continue; }
      if (e.hidden_by || e.entity_category === "config" || ["unavailable", "unknown"].includes(s.state)) continue;
      if (kind === "sensor" && (MEASURES[measure] || (a.unit_of_measurement === "%" && SUPPLIES.test(own ?? "")))) {
        const v = number(s.state);
        if (v !== undefined) values.push({ name: own ?? MEASURES[measure]!, value: `${v}${a.unit_of_measurement ? ` ${text(a.unit_of_measurement, 10) ?? ""}` : ""}`.trim(), rank: MEASURES[measure] ? 10 + ORDER.indexOf(measure) : 9 });
      } else if (SWITCHED[kind] && (s.state === "on" || s.state === "off")) {
        const bright = typeof a.brightness === "number" && s.state === "on" ? `, ${Math.round((a.brightness / 255) * 100)}%` : "";
        values.push({ name: own ?? SWITCHED[kind]!, value: s.state + bright, rank: 0 });
      } else if (kind === "media_player") values.push({ name: "Player", value: text(s.state, 20) ?? "", rank: 1 });
      else if (kind === "climate") { const t = typeof a.current_temperature === "number" ? `, ${a.current_temperature}°` : ""; values.push({ name: "Thermostat", value: `${text(s.state, 20)}${t}`, rank: 1 }); }
    }
    // Only when nothing of it answers. A single missing value is no reason.
    const away = live.length && live.every((s) => s.state === "unavailable") ? Math.max(...live.map((s) => Date.parse(s.last_changed ?? "") || at)) : undefined;
    const given = text(d.name_by_user), name = given ?? text(d.name), is = KINDS.find(([k]) => entities.some((e) => domain(e.entity_id) === k && !e.entity_category)), room = d.area_id ? rooms.get(d.area_id) : undefined, maker = text(d.manufacturer), model = text(d.model);
    const phone = list<string[]>(d.identifiers).some(([k]) => k === "mobile_app"), printer = entities.some((e) => e.platform === "ipp"), kind = phone ? "phone" : printer ? "printer" : is?.[1];
    const fact: AboutFact = { fact: "about", source, at, id: d.id.slice(0, 80), ...(alias.length && { alias }), ...(address && { address }), ...(name && { name }), ...(given && { given: true }), ...(kind && { kind, why: `Home Assistant has it as a ${phone ? "phone" : printer ? "printer" : is![2]}` }),
      ...(maker && { maker }), ...(model && { model }), ...(room && { room }), ...(version && { version }), ...(update && { update }), ...(away !== undefined && { away: Math.min(away, at) }), values: values.sort((a, b) => a.rank - b.rank).slice(0, 12).map(({ name, value }) => ({ name, value })) };
    if (air && away === undefined && live.length) {
      const signal = entities.map((e) => states.get(e.entity_id)).find((x) => x?.attributes?.device_class === "signal_strength" && Number(x.state) < 0), rssi = signal ? Number(signal.state) : undefined;
      facts.push({ fact: "nearby", source, at, ear: "Home Assistant", address: air, kind: "sensor", ...(rssi !== undefined && rssi >= -127 && { rssi }), ...(name && { name }), ...(maker && { maker }), ...(model && { model }), ...(room && { room }), values: fact.values });
    }
    if (!alias.length && !macs.length && !address) continue;
    if (macs.length) macs.forEach((mac, i) => facts.push({ ...fact, ...(i && { id: `${fact.id} ${i}` }), mac })); else facts.push(fact);
  }
  return facts;
}

/** Of a page of its own, or what a router told Home Assistant. */
function addressOf(d: Device, entities: Entity[], states: Map<string, State>): string | undefined {
  const good = (a: unknown) => (typeof a === "string" && !isV6(a) && toNumber(a) !== undefined && !/^(127|0|169\.254)\./.test(a) ? a : undefined);
  if (d.configuration_url && URL.canParse(d.configuration_url)) { const a = good(new URL(d.configuration_url).hostname); if (a) return a; }
  for (const e of entities) if (e.entity_id.startsWith("device_tracker.")) { const a = good(states.get(e.entity_id)?.attributes?.ip); if (a) return a; }
  return undefined;
}
