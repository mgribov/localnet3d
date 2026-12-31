import { GATE } from "../../../engine/src/lines.ts";
import type { Host } from "../../../engine/src/picture.ts";

/** The display filter that shows a line's packets in Wireshark. */
export function wiresharkFilter(a: Pick<Host, "addresses"> | undefined | typeof GATE, b: Pick<Host, "addresses"> | undefined | typeof GATE): string {
  const one = (h: Pick<Host, "addresses">) => { const l = h.addresses.slice(0, 8).map((x) => `${x.includes(":") ? "ipv6" : "ip"}.addr == ${x}`); return l.length > 1 ? `(${l.join(" || ")})` : l[0] ?? "ip"; };
  return [a, b].filter((h): h is Pick<Host, "addresses"> => !!h && h !== GATE).map(one).join(" && ");
}
