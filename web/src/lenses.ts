/** What each lens draws. Plain data in, plain data out: nothing here changes a place. */
import { isServicePort } from "../../engine/src/kinds.ts";
import type { Kind } from "../../engine/src/kinds.ts";
import type { Place } from "../../engine/src/layout.ts";
import type { Host, Serves } from "../../engine/src/picture.ts";
import type { Scene } from "../../engine/src/scene.ts";
import { speedText } from "./words.ts";

export const LENSES = ["traffic", "services", "wiring", "health"] as const;
export type Lens = (typeof LENSES)[number];
export const LENS_NAMES: Record<Lens, string> = { traffic: "Traffic", services: "Services", wiring: "Wiring", health: "Health" };

export interface Plug { key: string; at: Place; text: string; kind: Kind; stale: boolean }
export const plugKey = (transport: string, port: number) => `${transport} ${port}`;
/** A passing high port with one partner is a client that was called back, and not a service. */
export const isRealService = (s: Serves) => s.port < 32768 ? isServicePort(s.port) || s.clients > 1 || !/^(stun|unknown|rtp|rtcp)/i.test(s.protocol) : s.clients > 2;

/** What a host serves, as plugs around it. The most used ones first, as many as fit. */
export function plugsOf(h: Pick<Host, "serves">, at: Place, size: number, most = 8): Plug[] {
  const list = h.serves.filter(isRealService).sort((a, b) => b.clients - a.clients || a.port - b.port).slice(0, most).sort((a, b) => a.port - b.port), out = Math.atan2(at[2], at[0]);
  return list.map((s, i) => {
    const a = out + (i / list.length) * 2 * Math.PI, r = size + 1.6;
    return { key: plugKey(s.transport, s.port), kind: s.kind, stale: !!s.stale, text: `${s.protocol.split(".")[0] === "Unknown" ? s.transport : s.protocol.split(".")[0]} ${s.port}`, at: [at[0] + Math.cos(a) * r, at[1] + (i % 2 ? -0.9 : 0.7), at[2] + Math.sin(a) * r] };
  });
}

/** One cable. `through` is set for a host that shares its port with others, behind the network device it is reached by. */
export interface Cable { id: string; from: string; to: string; port: number; text?: string; bad: boolean; stale: boolean; speed: number; in: number; out: number; shared: boolean }
export function cablesOf(scene: Pick<Scene, "ports" | "hosts" | "troubles">): Cable[] {
  const out: Cable[] = [], slow = new Set(scene.troubles.flatMap((t) => (t.type === "link" && t.host ? [t.host] : [])));
  const devices = new Set(Object.values(scene.ports).map((p) => p.device));
  for (const p of Object.values(scene.ports)) {
    const hosts = p.hosts.filter((h) => scene.hosts[h]);
    if (!hosts.length || !scene.hosts[p.device]) continue;
    // Behind a port with many hosts there is something that spreads them: another switch, or Wi-Fi.
    const hub = hosts.length > 1 ? hosts.find((h) => devices.has(h)) ?? hosts.find((h) => scene.hosts[h]!.kind === "network") : hosts[0];
    const base = { port: p.port, stale: p.stale, speed: p.speed };
    const main = (to: string): Cable => ({ ...base, id: `cable ${p.id} ${to}`, from: p.device, to, shared: false, bad: p.errors > 0 || slow.has(to), in: p.rate?.in ?? 0, out: p.rate?.out ?? 0,
      text: `port ${p.port}, ${p.up ? speedText(p.speed) : "no link"}${p.errors ? `, ${p.errors} errors` : ""}` });
    if (hub) out.push(main(hub));
    for (const h of hosts) if (h !== hub) out.push({ ...base, id: `cable ${p.id} ${h}`, from: hub ?? p.device, to: h, shared: true, bad: false, in: 0, out: 0 });
  }
  return out;
}
