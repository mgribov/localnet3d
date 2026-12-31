import { KINDS_WORDS } from "../../engine/src/shapes.ts";
import type { HostKind } from "../../engine/src/facts.ts";
import type { Trouble } from "../../engine/src/picture.ts";
import type { Scene } from "../../engine/src/scene.ts";
export { speedText } from "../../engine/src/trouble.ts";

export function bytesText(n: number): string {
  const [v, unit] = n >= 1e9 ? [n / 1e9, "GB"] : n >= 1e6 ? [n / 1e6, "MB"] : n >= 1e3 ? [n / 1e3, "kB"] : [n, "B"];
  return `${v >= 100 ? Math.round(v) : Number(v.toPrecision(3))} ${unit}`;
}

export function ago(ms: number): string {
  const s = Math.max(0, ms) / 1000;
  const [n, unit] = s < 90 ? [s, "second"] : s < 5400 ? [s / 60, "minute"] : s < 129_600 ? [s / 3600, "hour"] : [s / 86_400, "day"];
  return `${Math.round(n)} ${unit}${Math.round(n) === 1 ? "" : "s"}`;
}

/** What to say without any trouble. "All quiet" needs somebody who would notice. */
export function quiet(scene: Pick<Scene, "layers" | "hosts">): { text: string; calm: boolean } {
  if (!scene.layers.length) return { text: "No sources yet. Run setup to add some", calm: false };
  const waiting = scene.layers.filter((l) => l.state === "waiting").map((l) => l.title);
  if (waiting.length) return { text: `waiting for ${waiting.join(", ")}`, calm: false };
  return Object.values(scene.hosts).some((h) => h.state !== "unwatched") ? { text: "all quiet", calm: true } : { text: "no trouble seen, but no host is monitored", calm: false };
}

const NAMES: Record<Trouble["type"], [string, string]> = { critical: ["critical", "critical"], input: ["source down", "sources down"], warning: ["warning", "warnings"], spike: ["spike", "spikes"], new: ["new device", "new devices"], link: ["slow link", "slow links"], unknown: ["unknown", "unknown"] };
/** "1 critical, 2 warnings", in order of seriousness. */
export function countTroubles(troubles: Trouble[]): { type: Trouble["type"]; text: string }[] {
  const counts = new Map<Trouble["type"], number>();
  for (const t of troubles) counts.set(t.type, (counts.get(t.type) ?? 0) + 1);
  return [...counts].map(([type, n]) => ({ type, text: `${n} ${NAMES[type][n === 1 ? 0 : 1]}` }));
}
/** What stands on a disc, and how many: "Network, 2". */
export function crowdText(kinds: HostKind[]): string {
  const count = (k: HostKind) => kinds.filter((x) => x === k).length, words = [...new Set(kinds)].sort((a, b) => count(b) - count(a)).map((k, i) => (i ? KINDS_WORDS[k].toLowerCase() : KINDS_WORDS[k]));
  return `${words.length > 2 ? `${words[0]}, ${words[1]} and more` : words.join(" and ")}, ${kinds.length}`;
}
