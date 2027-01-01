/** What travels to the page: a whole scene first, then only what changed. */
import type { Happening } from "./watch.ts";
import type { LineDetail } from "./lines.ts";
import type { Places } from "./layout.ts";
import type { Shapes } from "./shapes.ts";
import type { Picture } from "./picture.ts";

export interface Scene extends Picture { places: Places; groups: string[]; /** for the legend */ shapes: Shapes }

const TABLES = ["hosts", "tunnels", "ports", "places", "nearby"] as const;
type Table = (typeof TABLES)[number];

export interface Change {
  type: "change";
  at: number;
  set: Partial<Record<Table, Record<string, any>>>;
  remove: Partial<Record<Table, string[]>>;
  /** sent whole when anything in them changed */
  whole: Partial<Pick<Scene, "troubles" | "layers" | "groups" | "shapes" | "ears">>;
}
/** Without `detail`, that line is gone. */
export interface Detail { type: "detail"; line: string; detail?: LineDetail }
/** What happened, oldest first. `whole` replaces what came before. */
export interface Events { type: "events"; events: Happening[]; whole?: true }
export type Message = Events | { type: "scene"; scene: Scene } | Change | Detail;

/** Remembers what was sent as text, which makes comparing cheap. */
export class Differ {
  private sent = new Map<string, string>();

  /** The change since the last call. The first call contains everything. */
  next(scene: Scene): Change {
    const change: Change = { type: "change", at: scene.at, set: {}, remove: {}, whole: {} }, seen = new Set<string>();
    for (const t of TABLES) for (const [id, value] of Object.entries(scene[t] ?? {})) {
      const key = `${t} ${id}`, text = JSON.stringify(value);
      seen.add(key);
      if (this.sent.get(key) !== text) { this.sent.set(key, text); (change.set[t] ??= {})[id] = value; }
    }
    for (const w of ["troubles", "layers", "groups", "shapes", "ears"] as const) {
      const text = JSON.stringify(scene[w]);
      seen.add(w);
      if (this.sent.get(w) !== text) { this.sent.set(w, text); (change.whole as any)[w] = scene[w]; }
    }
    for (const key of this.sent.keys()) if (!seen.has(key)) {
      this.sent.delete(key);
      const space = key.indexOf(" "), t = key.slice(0, space) as Table;
      (change.remove[t] ??= []).push(key.slice(space + 1));
    }
    return change;
  }
}

export const isEmpty = (c: Change) => !Object.keys(c.set).length && !Object.keys(c.remove).length && !Object.keys(c.whole).length;

/** The scene after a change. Objects that didn't change stay the same objects. */
export function applyChange(scene: Scene, c: Change): Scene {
  const next: Scene = { ...scene, ...c.whole, at: c.at };
  for (const t of TABLES) {
    if (!c.set[t] && !c.remove[t]) continue;
    const table: Record<string, any> = { ...scene[t], ...c.set[t] };
    for (const id of c.remove[t] ?? []) delete table[id];
    (next as any)[t] = table;
  }
  return next;
}
