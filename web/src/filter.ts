/** Show me only this. A filter works on lines, and leaves trouble alone: that is always shown. */
import { KINDS } from "../../engine/src/kinds.ts";
import type { Kind } from "../../engine/src/kinds.ts";
import { summary } from "../../engine/src/lines.ts";
import type { Line } from "../../engine/src/lines.ts";
import type { Part } from "../../engine/src/picture.ts";
import type { Scene } from "../../engine/src/scene.ts";
import { speedText } from "./words.ts";

export interface Filter { kind?: Kind; protocol?: string; port?: number; group?: string; /** bits per second */ min?: number; /** only what this host talks to */ host?: string }
export const KIND_NAMES: Record<Kind, string> = { web: "web", names: "names", mail: "mail", files: "files and backup", remote: "remote access", media: "media", ai: "AI models", home: "smart home", monitoring: "monitoring", other: "other" };
export const isActive = (f: Filter) => Object.values(f).some((v) => v !== undefined);

/** Only the tunnels of the wanted host and group. To be used before lines are made of them, so that both sides of the gate mean the same. */
export function only<S extends Pick<Scene, "hosts" | "tunnels">>(scene: S, f: Filter): S {
  if (!f.host && !f.group) return scene;
  const { hosts } = scene, fits = (t: { a: string; b: string }) => (!f.host || t.a === f.host || t.b === f.host) && (!f.group || hosts[t.a]?.group === f.group || hosts[t.b]?.group === f.group);
  return { ...scene, tunnels: Object.fromEntries(Object.entries(scene.tunnels).filter(([, t]) => fits(t))) };
}

/** Only the wanted kind, protocol, port and speed. */
export function apply(lines: Line[], f: Filter): Line[] {
  if (!isActive(f)) return lines;
  const want = f.protocol?.toLowerCase(), inside = !!f.kind || !!want || f.port !== undefined;
  // All conditions have to hold for the same conversations, not each for some.
  const fits = (p: Part) => (!f.kind || p.kind === f.kind) && (!want || p.protocol.toLowerCase() === want || p.protocol.toLowerCase().split(".").includes(want)) && (f.port === undefined || p.port === f.port);
  return lines.flatMap((l) => {
    const parts = inside ? l.parts.filter(fits) : l.parts;
    if (inside && !parts.length) return [];
    const out = parts.length === l.parts.length ? l : { ...l, parts, ...summary(parts, parts[0]!.kind), rateAB: parts.reduce((n, p) => n + p.ab, 0), rateBA: parts.reduce((n, p) => n + p.ba, 0) };
    return out.rateAB + out.rateBA < (f.min ?? 0) ? [] : [out];
  });
}

/** The hosts at the ends of what is left, and the one asked for. */
export const involved = (lines: Line[], f: Filter) => new Set([...lines.flatMap((l) => [l.a, l.b]), ...(f.host ? [f.host] : [])]);

export function words(f: Filter, scene: Pick<Scene, "hosts">): string {
  const list = [f.kind && KIND_NAMES[f.kind], f.protocol, f.port !== undefined && `port ${f.port}`, f.group && `group ${f.group}`, f.host && (scene.hosts[f.host]?.label ?? "a host that has gone"), f.min && `above ${speedText(f.min)}`].filter(Boolean);
  return list.length ? `only ${list.join(", ")}` : "";
}

/** Filters that a text in the search could mean. */
export function suggest(text: string, lines: Line[]): { text: string; filter: Filter }[] {
  const q = text.trim().toLowerCase(), out: { text: string; filter: Filter }[] = [];
  if (!q) return out;
  if (/^\d+$/.test(q) && Number(q) > 0 && Number(q) < 65536) return [{ text: `Only port ${Number(q)}`, filter: { port: Number(q) } }];
  const present = new Set(lines.flatMap((l) => l.protocols.flatMap((p) => [p.protocol.split(".")[0]!, ...p.protocol.split(".").slice(1)])));
  for (const p of [...present].filter((p) => p.toLowerCase().startsWith(q)).sort((a, b) => a.length - b.length || a.localeCompare(b)).slice(0, 3)) out.push({ text: `Only ${p}`, filter: { protocol: p } });
  for (const k of KINDS) if (KIND_NAMES[k].toLowerCase().split(" ").some((w) => w.startsWith(q)) && k !== "other") out.push({ text: `Only ${KIND_NAMES[k]}`, filter: { kind: k } });
  return out.slice(0, 4);
}
