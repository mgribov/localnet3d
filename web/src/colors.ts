import type { Kind } from "../../engine/src/kinds.ts";
import type { Host, HostState, Trouble } from "../../engine/src/picture.ts";

export type Rgb = [number, number, number];
export const INK = { text: "#c9f6ff", dim: "#6fa3b3", line: "#1d5d6e", back: "rgba(3, 12, 19, 0.93)", cyan: "#2ee6ff", amber: "#ffb020", red: "#ff4458", violet: "#b98aff", gray: "#7d8790" } as const;
const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Rgb;

const STATE: Record<HostState, string> = { ok: INK.cyan, warning: INK.amber, critical: INK.red, down: INK.red, unknown: INK.violet, unwatched: "#5a7a94" };
export const STALE = "#6b6f74";
export const stateInk = (h: Pick<Host, "state" | "stale">) => (h.stale ? STALE : STATE[h.state]);
export const stateColor = (h: Pick<Host, "state" | "stale">): Rgb => rgb(stateInk(h));
export const checkInk: Record<string, string> = { ok: INK.cyan, pending: INK.cyan, warning: INK.amber, critical: INK.red, unknown: INK.violet };
export const checkColor = Object.fromEntries(Object.entries(checkInk).map(([k, v]) => [k, rgb(v)])) as Record<string, Rgb>;
export const troubleInk: Record<Trouble["type"], string> = { critical: INK.red, input: INK.gray, warning: INK.amber, spike: "#ff7d3c", new: "#c9f24b", link: INK.amber, unknown: INK.violet };
export const spikeColor = rgb(troubleInk.spike), newColor = rgb(troubleInk.new);

/** Kinds of communication. None looks like a warning, and because ten colors can't all be told apart, an icon or a word goes with each. */
export const kindInk: Record<Kind, string> = { web: "#338ced", names: "#00a888", mail: "#e24d8b", files: "#0aac23", remote: "#9887ef", media: "#c77bd6", ai: "#9bbf2f", home: "#b08a62", monitoring: "#7f95ab", other: "#66737f" };
export const kindColor = Object.fromEntries(Object.entries(kindInk).map(([k, v]) => [k, rgb(v)])) as Record<Kind, Rgb>;
export const staleColor = rgb(STALE), cableColor = rgb("#4fb3c8"), badColor = rgb(INK.amber);
/** People, each in a color that says nothing about hosts or trouble. By their number, so that everybody sees the same. */
const PEOPLE = ["#ffffff", "#ff8ad8", "#7dffb2", "#fff59a", "#8ab4ff", "#ffc4a0", "#d9a8ff", "#8ffff2"];
export const personInk = (id: number) => PEOPLE[id % PEOPLE.length]!;
export const personColor = (id: number): Rgb => rgb(personInk(id));
