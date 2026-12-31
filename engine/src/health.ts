import type { HealthFact } from "./facts.ts";
import type { Check, Host, HostState } from "./picture.ts";

const RANK = ["ok", "unknown", "warning", "critical"] as const;
interface Entry extends Check { /** what the source calls the host */ host: string; check: string; address: string }

export class Health {
  /** host -> source, reported name and check -> state. Several names can share an address, and none may hide another. */
  private hosts = new Map<string, Map<string, Entry>>();

  set(host: string, f: HealthFact): void {
    let own = this.hosts.get(host);
    if (!own) this.hosts.set(host, (own = new Map()));
    const name = f.name ?? "", check = f.check ?? "";
    own.set(`${f.source}\n${name}\n${check}`, { name: check, check, host: name, state: f.state, text: f.text, since: f.since, source: f.source, address: f.host });
  }

  remove(host: string, source: string, name?: string, check?: string): void {
    this.drop(host, (c) => c.source === source && (name === undefined || c.host === name) && (check === undefined || c.check === check));
  }
  private drop(host: string, which: (c: Entry) => boolean): [string, Entry][] {
    const own = this.hosts.get(host), gone = [...(own ?? [])].filter(([, c]) => which(c));
    for (const [k] of gone) own!.delete(k);
    if (own && !own.size) this.hosts.delete(host);
    return gone;
  }
  private give(host: string, entries: [string, Entry][]): void {
    if (entries.length) this.hosts.set(host, new Map([...(this.hosts.get(host) ?? []), ...entries]));
  }
  join(from: string, to: string): void { this.give(to, this.drop(from, () => true)); }
  /** What was said about an address belongs to the host that has it now. */
  move(address: string, from: string, to: string): void { this.give(to, this.drop(from, (c) => c.address === address)); }

  has(host: string): boolean { return this.hosts.has(host); }

  of(host: string, stale: (source: string) => boolean): Pick<Host, "state" | "stateText" | "stateSince" | "own" | "ownSource" | "checks" | "stale"> {
    const all = [...(this.hosts.get(host)?.values() ?? [])];
    if (!all.length) return { state: "unwatched", checks: [], stale: false };
    const selves = all.filter((c) => !c.check), several = new Set(all.map((c) => c.host)).size > 1, [self] = selves;
    const show = ({ check, host: name, address: _, ...c }: Entry): Check => ({ ...c, name: several ? `${name} ${check}`.trim() : check });
    // With several names, each one's own state is listed like a check.
    const checks = all.filter((c) => c.check || several).map(show).sort((a, b) => a.name.localeCompare(b.name));
    const worst = Math.max(...all.map((c) => RANK.indexOf(c.state === "pending" ? "ok" : c.state)));
    const down = selves.length > 0 && selves.every((c) => c.state === "critical"), state: HostState = down ? "down" : RANK[worst]!;
    return { state, ...(self && (down || !several) && { stateText: self.text, stateSince: self.since }), ...(self && { ownSource: self.source }), ...(self && !several && { own: self.state }), checks, stale: all.every((c) => stale(c.source)) };
  }
}
