/** Weighs hints about each device, and turns them into facts. */
import { readFileSync } from "node:fs";
import { inRange, isLinkLocal, isMadeUp, isOneHost, isOneMac, isV6, toRange } from "../../engine/src/addresses.ts";
import type { Range } from "../../engine/src/addresses.ts";
import type { HostFact, HostKind } from "../../engine/src/facts.ts";
import { clean } from "../../engine/src/text.ts";
import type { Hint } from "./hint.ts";

let makers: Map<string, string> | undefined;
/** The maker of a network card, by the first half of its address. Made-up addresses have none. */
export function makerOf(mac: string): string | undefined {
  if (!makers) {
    makers = new Map();
    try { for (const [name, list] of Object.entries(JSON.parse(readFileSync(new URL("./makers.json", import.meta.url), "utf8")) as Record<string, string>)) for (const p of list.split(" ")) makers.set(p, name); } catch { /* works without */ }
  }
  return isMadeUp(mac) ? undefined : makers.get(mac.replaceAll(":", "").slice(0, 6));
}

/** Names that only a machine could love. */
const dull = (n: string) => /^[0-9a-f]{12,}$/i.test(n) || /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(n) || /^(\d{1,3}\.){3}\d{1,3}$/.test(n) || /^localhost$/i.test(n) || /^(?=.*\d)[A-Z0-9]{10,}$/.test(n) || /^[0-9A-F]{16}(-[0-9A-F]{16})?$/i.test(n);

/** What a name gives away. The words have to stand alone, so that a megaphone is no phone. */
const NAMES: [RegExp, HostKind][] = [[/^(i?phone|android|pixel|galaxy|ipad|tablet)$/, "phone"], [/^(i?mac|macbook|laptop|desktop|pc|notebook|workstation)$/, "computer"], [/^(tv|roku|chromecast|appletv|speaker|playstation|xbox)$/, "media"], [/^(printer|scanner)$/, "printer"], [/^(switch|ap|procurve|unifi)$/, "network"], [/^(nas|truenas|diskstation)$/, "storage"], [/^(camera|cam|webcam|doorbell)$/, "camera"], [/^server$/, "server"]];
const kindOfName = (name: string): HostKind | undefined => { const words = name.split(".")[0]!.toLowerCase().split(/[^a-z]+/); return NAMES.find(([r]) => words.some((w) => r.test(w)))?.[1]; };

/** Enough for 1024 addresses twice over. More than that is somebody making them up. */
const MOST = 2048, DAY = 86_400_000;

interface Device { key: string; /** when it was last heard */ heard: number; mac?: string; addresses: Map<string, number>; names: Map<string, number>; kinds: Map<HostKind, number>; reasons: Map<string, number>; aliases: Set<string>; ports: Set<string>; model?: [string, number]; maker?: [string, number]; os?: string; sent?: string }

export class Findings {
  /** the ones silent for longest come first */
  private devices = new Map<string, Device>();
  private at = new Map<string, Device>();
  private ranges: Range[];
  constructor(ranges: string[]) { this.ranges = ranges.map((r) => toRange(r)).filter((r) => r !== undefined); }

  private local(address: string): boolean { return isOneHost(address, this.ranges) && (isLinkLocal(address) || (isV6(address) ? /^f[cd]|^[23]/.test(address) : this.ranges.some((r) => inRange(address, r)))); }

  add(h: Hint, at: number): void {
    const address = h.address && this.local(h.address) ? h.address : undefined, mac = h.mac && isOneMac(h.mac) ? h.mac : undefined;
    if (h.address && !address && !mac) return;
    if (!mac && !address) return;
    let d = mac ? this.devices.get(mac) : this.at.get(address!);
    if (!d) {
      if (this.devices.size >= MOST) {
        const oldest = this.devices.values().next().value!;
        if (at - oldest.heard < DAY) return;
        this.drop(oldest);
      }
      d = { key: mac ?? address!, heard: at, ...(mac && { mac }), addresses: new Map(), names: new Map(), kinds: new Map(), reasons: new Map(), aliases: new Set(), ports: new Set() };
    }
    this.devices.delete(d.key);
    this.devices.set(d.key, d);
    d.heard = Math.max(d.heard, at);
    if (address) {
      const other = this.at.get(address);
      if (mac && other && other !== d) {
        other.addresses.delete(address);
        if (!other.mac) { // first known by address only
          for (const k of ["names", "kinds", "reasons"] as const) for (const [n, w] of other[k] as Map<any, number>) (d[k] as Map<any, number>).set(n, Math.max(w, (d[k] as Map<any, number>).get(n) ?? 0));
          for (const a of other.aliases) d.aliases.add(a);
          this.drop(other);
        }
      }
      d.addresses.set(address, Math.max(at, d.addresses.get(address) ?? 0));
      this.at.set(address, d);
      if (d.addresses.size > 12) { const old = [...d.addresses].sort((a, b) => a[1] - b[1])[0]![0]; d.addresses.delete(old); if (this.at.get(old) === d) this.at.delete(old); }
    }
    const put = <K,>(m: Map<K, number>, k: K, most: number) => { if (m.has(k) || m.size < most) m.set(k, Math.max(h.weight, m.get(k) ?? 0)); };
    const name = clean(h.name), model = clean(h.model, 80), maker = clean(h.maker, 60), service = clean(h.service, 160), os = clean(h.os, 40);
    if (name && !dull(name)) put(d.names, name, 20);
    if (h.also && isOneMac(h.also) && d.ports.size < 16) d.ports.add(h.also);
    if (h.alias && d.aliases.size < 12) d.aliases.add(h.alias);
    if (h.kind) put(d.kinds, h.kind, 10);
    if (model && h.weight > (d.model?.[1] ?? 0)) d.model = [model, h.weight];
    if (maker && h.weight > (d.maker?.[1] ?? 0)) d.maker = [maker, h.weight];
    if (os) d.os = os;
    if (service) put(d.reasons, `it ${service}${/^(asking|its |a )/.test(h.from) ? "" : `, over ${h.from}`}`, 30);
    else if (h.kind && h.model) put(d.reasons, `its model is ${model}, over ${h.from}`, 30);
    else if (h.kind && os) put(d.reasons, `it runs ${os}, by its ${h.from} request`, 30);
  }

  private drop(d: Device): void {
    this.devices.delete(d.key);
    for (const a of d.addresses.keys()) if (this.at.get(a) === d) this.at.delete(a);
  }

  get size(): number { return this.devices.size; }

  /**
   * With the time each was last heard, so that a device that left can fade.
   *
   * Everything that changed since the last call, and everything else once in a while so that it stays fresh. */
  facts(source: string, _now: number, all = true): HostFact[] {
    const out: HostFact[] = [], best = <K,>(m: Map<K, number>) => [...m].sort((a, b) => b[1] - a[1] || String(a[0]).length - String(b[0]).length || String(a[0]).localeCompare(String(b[0])));
    for (const d of this.devices.values()) {
      const maker = (d.mac && makerOf(d.mac)) ?? d.maker?.[0], [name] = best(d.names), known = best(d.kinds)[0], byName = known || !name ? undefined : kindOfName(name[0]), kind = known ?? (byName && [byName, 1] as const);
      const why = byName ? `it is called ${name![0].split(".")[0]}` : [...best(d.reasons).slice(0, 3).map(([r]) => r), ...(d.model && !best(d.reasons).some(([r]) => r.includes(d.model![0])) ? [`its model is ${d.model[0]}`] : []), ...(maker && kind ? [`its maker is ${maker}`] : [])].slice(0, 3).join("; ");
      const about = { ...(name && { name: name[0] }), ...(maker && { maker }), ...(kind && { kind: kind[0] }), ...(why && { why }), ...(d.ports.size && { also: [...d.ports].sort() }), ...(d.aliases.size && { alias: [...d.aliases].sort() }) };
      const text = JSON.stringify([about, [...d.addresses.keys()]]);
      if (!all && d.sent === text) continue;
      d.sent = text;
      const base = { fact: "host" as const, source, at: d.heard, ...(d.mac && { mac: d.mac, sure: true }) };
      if (!d.addresses.size && d.mac) out.push({ ...base, ...about });
      for (const [address, at] of d.addresses) out.push({ ...base, at, address, ...about });
    }
    return out;
  }
}
