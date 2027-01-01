/** The Bluetooth view: each ear in the middle of what it hears, and the stronger a device is heard, the closer it stands. Made from the scene, without drawing. */
import type { Place, Places } from "../../engine/src/layout.ts";
import { NEAR_KINDS } from "../../engine/src/nearby.ts";
import type { Near, NearKind } from "../../engine/src/nearby.ts";
import type { HostKind } from "../../engine/src/facts.ts";
import type { Host } from "../../engine/src/picture.ts";
import type { Scene } from "../../engine/src/scene.ts";
import type { ShapeName } from "../../engine/src/shapes.ts";

/** A sign on the ground, with a circle if it has a radius. */
export interface Note { key: string; text: string; n: number; at: Place; radius: number }
export type AirScene = Scene & { notes: Note[] };
export const WHAT: Record<NearKind, [one: string, more: string]> = { phone: ["phone", "Phones"], computer: ["computer", "Computers"], audio: ["headphones or speaker", "Headphones and speakers"], media: ["TV or player", "TVs and players"], wearable: ["watch or band", "Watches and bands"], input: ["keyboard, mouse or controller", "Keyboards and mice"], tracker: ["tracker", "Trackers"], sensor: ["sensor", "Sensors"], beacon: ["beacon", "Beacons"], home: ["smart home device", "Smart home"], unknown: ["unknown device", "Unknown"] };
const LOOK: Record<NearKind, [ShapeName, HostKind]> = { phone: ["tile", "phone"], computer: ["cube", "computer"], audio: ["screen", "media"], media: ["screen", "media"], wearable: ["tile", "phone"], input: ["box", "computer"], tracker: ["cone", "home"], sensor: ["cylinder", "home"], beacon: ["sphere", "home"], home: ["cylinder", "home"], unknown: ["pyramid", "unknown"] };
const BETWEEN = 92, SIGN = 47, RINGS: [number, string][] = [[-50, "strong"], [-70, "medium"], [-90, "weak"]], SECTOR = (2 * Math.PI) / NEAR_KINDS.length;
/** Signal strength says little about meters: walls and pockets count as much. */
export const radius = (rssi: number | undefined) => (rssi === undefined ? 28 : Math.max(7, Math.min(43, 7 + (-35 - rssi) * 0.6)));
/** From 0 to 1, always the same for one device. */
const chance = (id: string, salt: number) => { let h = salt; for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619); return ((h ^ (h >>> 15)) >>> 0) / 4294967296; };
export const nameOf = (n: Near, hosts: Scene["hosts"]) => (n.host && hosts[n.host]?.label) || n.name || (n.maker ? `${n.maker} ${n.kind === "unknown" ? "device" : WHAT[n.kind][0]}` : WHAT[n.kind][0]);

export function airScene(live: Scene): AirScene {
  const hosts: Record<string, Host> = {}, places: Places = {}, notes: Note[] = [], round = (p: number[]) => p.map((v) => Math.round(v * 100) / 100 + 0) as Place;
  const make = (id: string, label: string, kind: HostKind, shape: ShapeName, group: string, stale: boolean, known: boolean, first = live.at): Host => ({ id, label, names: [], addresses: [], macs: [], madeUp: false, kind, shape, group, private: false, state: known ? "ok" : "unwatched", checks: [], serves: [], rate: { in: 0, out: 0 }, first, last: live.at, faded: false, stale, sources: {} });
  const at = new Map(live.ears.map((e, i) => [e.id, (i - (live.ears.length - 1) / 2) * BETWEEN]));
  for (const e of live.ears) {
    const x = at.get(e.id)!;
    hosts[e.id] = make(e.id, e.title, "network", "dome", e.title, e.stale, true); places[e.id] = [x, 0, 0];
    for (const [rssi, text] of RINGS) notes.push({ key: `${e.id} ${text}`, text, n: 0, at: [x, -4, 0], radius: radius(rssi) });
  }
  const many = new Map<string, { kind: NearKind; x: number; n: number }>();
  for (const n of Object.values(live.nearby)) {
    const best = n.heard.find((h) => at.has(h.ear));
    if (!best) continue;
    const ear = live.ears.find((e) => e.id === best.ear)!, x = at.get(best.ear)!, sector = NEAR_KINDS.indexOf(n.kind) * SECTOR, a = sector + (chance(n.id, 2166136261) - 0.5) * SECTOR * 0.8, r = radius(best.rssi);
    hosts[n.id] = make(n.id, nameOf(n, live.hosts), LOOK[n.kind][1], LOOK[n.kind][0], ear.title, ear.stale, !!(n.name || n.host), n.first);
    places[n.id] = round([x + Math.sin(a) * r, (chance(n.id, 99) - 0.3) * 7, -Math.cos(a) * r]);
    const key = `${best.ear} ${n.kind}`, c = many.get(key) ?? many.set(key, { kind: n.kind, x, n: 0 }).get(key)!;
    c.n++;
  }
  for (const [key, c] of many) if (c.n > 1) { const a = NEAR_KINDS.indexOf(c.kind) * SECTOR; notes.push({ key, text: `${WHAT[c.kind][1]}, ${c.n}`, n: c.n, at: round([c.x + Math.sin(a) * SIGN, -4, -Math.cos(a) * SIGN]), radius: 0 }); }
  return { ...live, hosts, places, notes, tunnels: {}, ports: {}, groups: live.ears.map((e) => e.title) };
}
