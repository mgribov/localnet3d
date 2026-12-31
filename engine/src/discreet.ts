import type { Host } from "./picture.ts";

/** Replaces the names of private hosts in texts by their neutral label, such as in a DNS question or an old event. */
export class Discreet {
  private names: [RegExp, string][] = [];
  add(hosts: Iterable<Pick<Host, "private" | "names" | "label">>): void {
    for (const h of hosts) if (h.private) for (const n of new Set(h.names.map((x) => x.split(".")[0]!).filter((x) => x.length > 2))) {
      const r = new RegExp(`(?<![\\p{L}\\p{N}_-])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\.[a-z0-9_-]+)*(?![\\p{L}\\p{N}_-])`, "giu");
      if (!this.names.some(([x]) => x.source === r.source)) this.names.push([r, h.label]);
    }
  }
  text(t: string): string { for (const [r, label] of this.names) t = t.replace(r, label); return t; }
}
