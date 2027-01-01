/**
 * What is heard over Bluetooth. Most of it belongs to neighbors and people who walk by, so it is only kept as long as it is heard, never stored, and
 * the address of a device never leaves this file.
 */
import type { NearbyFact } from "./facts.ts";

export const NEAR_KINDS = ["phone", "computer", "audio", "media", "wearable", "input", "tracker", "sensor", "beacon", "home", "unknown"] as const;
export type NearKind = (typeof NEAR_KINDS)[number];
export interface Near {
  id: string; name?: string; maker?: string; kind: NearKind;
  /** it changes its address, so that nobody can recognize it */
  changing: boolean;
  /** how strongly each ear hears it, in dBm, strongest first. Without a number, it is only known to be there. */
  heard: { ear: string; rssi?: number }[];
  /** the number of its beacon, by which its owner can name it */
  beacon?: string;
  model?: string; room?: string; values: { name: string; value: string }[];
  /** the host it certainly is */
  host?: string;
  first: number;
}
export interface Ear { id: string; title: string; stale: boolean }

const SILENT = 180_000, MOST = 1000;
interface Device { id: string; address: string; first: number; changing: boolean; by: Map<string, { ear: string; source: string; at: number; rssi?: number }>; said: Map<string, NearbyFact> }
/** Words that are no name of their own. */
const common = (n: string) => n.length < 4 || /^(unknown|device|bluetooth|ble|phone|iphone|ipad|android|tv|speaker|headphones|printer|keyboard|mouse)$/i.test(n);
const plain = (n: string) => n.toLowerCase().split(".")[0]!.trim();

export class Nearby {
  private devices = new Map<string, Device>();
  private ears = new Map<string, { title: string; source: string }>();
  private n = 0;

  add(f: NearbyFact): void {
    const ear = `${f.source} ${f.ear}`;
    this.ears.set(ear, { title: f.ear, source: f.source });
    if (!f.address) return; // only the ear itself
    let d = this.devices.get(f.address);
    if (!d) { if (this.devices.size >= MOST) return; this.devices.set(f.address, (d = { id: `bt ${++this.n}`, address: f.address, first: f.at, changing: !!f.changing, by: new Map(), said: new Map() })); }
    const before = d.by.get(ear)?.rssi;
    // Signals jump around. This follows them within a few readings.
    d.by.set(ear, { ear, source: f.source, at: f.at, ...(f.rssi !== undefined ? { rssi: before === undefined ? f.rssi : before * 0.6 + f.rssi * 0.4 } : before !== undefined && { rssi: before }) });
    const old = d.said.get(f.source);
    d.said.set(f.source, { ...f, ...(!f.name && old?.name && { name: old.name }), ...(!f.beacon && old?.beacon && { beacon: old.beacon }), ...((!f.kind || f.kind === "unknown") && old?.kind && { kind: old.kind }) });
  }
  tick(now: number): void {
    for (const [a, d] of this.devices) { for (const [e, b] of d.by) if (now - b.at > SILENT) { d.by.delete(e); if (![...d.by.values()].some((x) => x.source === b.source)) d.said.delete(b.source); } if (!d.by.size) this.devices.delete(a); }
  }

  /** `hosts` are those on the network, and `own` says which device belongs to one by the settings. */
  picture(stale: (source: string) => boolean, hosts: { id: string; macs: string[]; names: string[] }[], own: (device: string[]) => string | undefined): { ears: Ear[]; nearby: Record<string, Near> } {
    const byMac = new Map(hosts.flatMap((h) => h.macs.map((m) => [m, h.id] as const))), byName = new Map<string, string | undefined>(), nearby: Record<string, Near> = {};
    for (const h of hosts) for (const n of new Set(h.names.map(plain))) if (!common(n)) byName.set(n, byName.has(n) ? undefined : h.id); // a name that two have is none
    for (const d of this.devices.values()) {
      const said = [...d.said.values()], first = <K extends keyof NearbyFact>(k: K) => said.map((s) => s[k]).find((v) => v !== undefined), names = said.flatMap((s) => (s.name ? [s.name] : [])), beacon = first("beacon");
      const host = own([d.address, ...(beacon ? [beacon] : [])]) ?? byMac.get(d.address) ?? names.map((n) => (common(plain(n)) ? undefined : byName.get(plain(n)))).find((h) => h), name = said.find((s) => s.name && (s.room || s.model || s.values?.length))?.name ?? names[0], /* whoever knows more about it also has the better name */ kind = said.map((s) => s.kind).find((k) => k && k !== "unknown") ?? "unknown";
      const maker = first("maker"), model = first("model"), room = first("room");
      nearby[d.id] = { id: d.id, ...(name && { name }), ...(maker && { maker }), kind, changing: d.changing, heard: [...d.by.values()].map(({ ear, rssi }) => ({ ear, ...(rssi !== undefined && { rssi: Math.round(rssi) }) })).sort((a, b) => (b.rssi ?? -999) - (a.rssi ?? -999)),
        ...(beacon && { beacon }), ...(model && { model }), ...(room && { room }), values: said.flatMap((s) => s.values ?? []).slice(0, 12), ...(host && { host }), first: d.first };
    }
    return { ears: [...this.ears].map(([id, e]) => ({ id, title: e.title, stale: stale(e.source) })), nearby };
  }
}
