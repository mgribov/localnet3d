/** What must survive a restart: known hosts and their places. */
import { existsSync, mkdirSync, renameSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { KnownHost } from "../../engine/src/identity.ts";
import type { Happening, Learned } from "../../engine/src/watch.ts";
import type { Places } from "../../engine/src/layout.ts";

const read = (text: string): any => { try { return JSON.parse(text); } catch { return undefined; } };

export class Store {
  private db: DatabaseSync;
  private saved = new Map<string, string>();
  /** why nothing can be saved, if so */
  trouble: string | undefined;

  constructor(file: string) {
    if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(file);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; CREATE TABLE IF NOT EXISTS hosts (id TEXT PRIMARY KEY, data TEXT NOT NULL) STRICT; CREATE TABLE IF NOT EXISTS places (id TEXT PRIMARY KEY, place TEXT NOT NULL) STRICT; CREATE TABLE IF NOT EXISTS learned (id TEXT PRIMARY KEY, data TEXT NOT NULL) STRICT; CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, data TEXT NOT NULL) STRICT;");
  }

  hosts(): KnownHost[] { return this.db.prepare("SELECT data FROM hosts").all().map((r) => JSON.parse(r.data as string)); }
  places(): Places { return Object.fromEntries(this.db.prepare("SELECT id, place FROM places").all().map((r) => [r.id, JSON.parse(r.place as string)])); }

  /** What the watcher learned, in rows of its own, so that one change writes one row. */
  learned(): Learned { // a damaged row costs only itself
    const out: Record<string, any> = {};
    for (const { id, data } of this.db.prepare("SELECT id, data FROM learned").all() as { id: string; data: string }[]) { const cut = id.indexOf(" "), v = read(data); if (v === undefined) continue; if (cut < 0) out[id] = v; else (out[id.slice(0, cut)] ??= {})[id.slice(cut + 1)] = v; }
    return out as Learned;
  }
  events(): Happening[] { return (this.db.prepare("SELECT data FROM events ORDER BY id").all() as { data: string }[]).flatMap((r) => read(r.data) ?? []); }

  /** Writes only what has changed. */
  save(hosts: KnownHost[], places: Places, learned?: Learned, events?: { id: string; event: Happening }[]): void {
    const done: [string, string | undefined][] = [];
    const put = (table: "hosts" | "places" | "learned" | "events", column: string, rows: [string, string][]) => {
      const set = this.db.prepare(`INSERT INTO ${table} (id, ${column}) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET ${column} = excluded.${column}`), drop = this.db.prepare(`DELETE FROM ${table} WHERE id = ?`);
      const now = new Set(rows.map(([id]) => id));
      for (const [id, text] of rows) if (this.saved.get(`${table} ${id}`) !== text) { set.run(id, text); done.push([`${table} ${id}`, text]); }
      for (const { id } of this.db.prepare(`SELECT id FROM ${table}`).all() as { id: string }[]) if (!now.has(id)) { drop.run(id); done.push([`${table} ${id}`, undefined]); }
    };
    this.db.exec("BEGIN");
    try {
      put("hosts", "data", hosts.map((h) => [h.id, JSON.stringify(h)]));
      put("places", "place", Object.entries(places).map(([id, p]) => [id, JSON.stringify(p)]));
      if (learned) put("learned", "data", Object.entries(learned).flatMap(([k, v]): [string, string][] => (k === "since" || k === "minutes" ? [[k, JSON.stringify(v)]] : Object.entries(v as object).map(([id, x]) => [`${k} ${id}`, JSON.stringify(x)]))));
      if (events) put("events", "data", events.map((e) => [e.id, JSON.stringify(e.event)]));
      this.db.exec("COMMIT");
    } catch (e) {
      try { this.db.exec("ROLLBACK"); } catch { /* SQLite has done that itself, for example when the disk is full */ }
      throw e;
    }
    // Only now is it really on disk.
    for (const [key, text] of done) if (text === undefined) this.saved.delete(key); else this.saved.set(key, text);
  }
  close(): void { this.db.close(); }
}

/** The store of a network. If it is damaged, it starts anew, and if there is no place to write, it only remembers until the end. */
export function openStore(file: string, log: (text: string) => void): Store {
  const why = (e: unknown) => (e as Error).message;
  try { return new Store(file); } catch (e) {
    if (/not a database|malformed|corrupt/i.test(why(e))) {
      const aside = `${file}.damaged-${new Date().toISOString().slice(0, 10)}`;
      try {
        for (const end of ["", "-wal", "-shm"]) if (existsSync(file + end)) renameSync(file + end, aside + end);
        const fresh = new Store(file);
        log(`what was known of this network is damaged (${why(e)}), so it starts anew. The old file is ${aside}`);
        return fresh;
      } catch { /* no place to write either */ }
    }
    const memory = new Store(":memory:");
    memory.trouble = `localnet3d can't save anything: ${why(e)}. What it learns is forgotten when it stops`;
    log(memory.trouble);
    return memory;
  }
}
