/** Each network has a folder of its own: settings, known devices and places. Nothing is shared between them. */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { how, packaged } from "../../inputs/lib/how.ts";
import { FOLDER, NAME, SettingsError } from "./settings.ts";

export class Profiles {
  private folder: string;
  constructor(folder = FOLDER) {
    this.folder = folder;
    // Until step 3 there was only one network, and its files lay in the main folder.
    // The settings go last, so that a move that was interrupted is finished here.
    if (existsSync(join(folder, NAME)) && !existsSync(this.file("home"))) {
      const home = this.path("home");
      mkdirSync(home, { recursive: true, mode: 0o700 });
      for (const f of ["state.db", "state.db-wal", "state.db-shm", NAME]) if (existsSync(join(folder, f))) renameSync(join(folder, f), join(home, f));
    }
  }
  private get all(): string { return join(this.folder, "networks"); }
  path(name: string): string { return join(this.all, name); }
  file(name: string): string { return join(this.path(name), NAME); }
  state(name: string): string { return join(this.path(name), "state.db"); }
  names(): string[] { return existsSync(this.all) ? readdirSync(this.all).filter((n) => existsSync(this.file(n))).sort() : []; }

  private get last(): string | undefined { try { return readFileSync(join(this.folder, "last"), "utf8").trim(); } catch { return undefined; } }
  use(name: string): void { try { mkdirSync(this.folder, { recursive: true, mode: 0o700 }); writeFileSync(join(this.folder, "last"), `${name}\n`, { mode: 0o600 }); } catch { /* a full card is no reason not to start */ } }

  /** The network whose router this computer uses, or the one asked for. Settings hold passwords, so it never guesses. */
  choose(here: Here, wanted?: string): string {
    const names = this.names();
    if (wanted) { if (names.includes(wanted)) return wanted; throw new SettingsError(`There is no network called ${wanted}. There ${names.length ? `are: ${names.join(", ")}` : `are none yet. Run: ${how("setup")}`}`); }
    if (!names.length) throw new SettingsError(`There are no settings yet. Run: ${how("setup")}`);
    const anyway = packaged() ? "" : `To look at one anyway: npm start -- --network=${names[0]}`;
    if (here.mac) {
      const known = names.find((n) => this.routerOf(n) === here.mac);
      if (known) return known;
      throw new SettingsError(`This network is new, or its settings don't know its router yet. Run: ${how("setup")}\n${anyway}`);
    }
    // A virtual machine never sees the router, and usually stays where it is.
    if (!here.virtual) throw new SettingsError(`Without a connection to a router I can't tell which network this is.\n${anyway}`);
    const last = this.last;
    return last && names.includes(last) ? last : names[0]!;
  }
  routerOf(name: string): string | undefined { try { return (parse(readFileSync(this.file(name), "utf8")) as any)?.network?.router; } catch { return undefined; } }
}
/** `mac` is the hardware address of the router this computer uses. */
export interface Here { mac?: string; virtual?: boolean }

/**
 * The router, as soon as it is known. After a boot the network may not be up yet, or nobody has spoken to the router, so that its hardware address
 * is unknown. `ask` makes the computer find it out: a single ping to its own router.
 */
export async function whenThere<T extends Here & { address?: string }>(here: () => T, ask: (router: string) => Promise<void>, patience = 45_000, pause = 1500): Promise<T> {
  for (const end = performance.now() + patience; ;) {
    const h = here();
    if (h.mac || h.virtual || performance.now() > end) return h;
    if (h.address) await ask(h.address).catch(() => {});
    await new Promise((r) => setTimeout(r, pause));
  }
}

/** Calls `moved` once when the computer uses another router than at the start, such as a laptop that wakes up elsewhere. */
export function watchNetwork(here: () => Here, router: string, moved: () => void, stop: AbortSignal, ms = 2000): void {
  const timer = setInterval(() => { const { mac } = here(); if (mac && mac !== router) { clearInterval(timer); moved(); } }, ms);
  stop.addEventListener("abort", () => clearInterval(timer));
}
export const goodName = (t: string) => /^[a-z0-9][a-z0-9-]{0,30}$/.test(t);
