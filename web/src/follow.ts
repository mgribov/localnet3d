/** Keeps panels with what they are about, when hosts turn out to be others or the connection is lost. */
import { GATE } from "../../engine/src/lines.ts";
import type { Host } from "../../engine/src/picture.ts";
import type { Scene } from "../../engine/src/scene.ts";

type Hosts = Record<string, Pick<Host, "id" | "macs" | "addresses">>;
/** The host that is now what `id` was before: the same one, or the one with its hardware address or address. */
export function successor(id: string, before: Hosts, after: Hosts): string | undefined {
  if (after[id]) return id;
  const old = before[id];
  if (!old) return undefined;
  const list = Object.values(after);
  return (list.find((h) => old.macs.some((m) => h.macs.includes(m))) ?? list.find((h) => old.addresses.some((a) => h.addresses.includes(a))))?.id;
}
/** The same for a line. Its ends are in the order of their ids, so they may have changed sides. */
export function successorLine(line: string, before: Hosts, after: Hosts, lines: Set<string>): string | undefined {
  if (lines.has(line)) return line;
  const cut = line.indexOf("|"), [a, b] = [line.slice(0, cut), line.slice(cut + 1)].map((id) => (id === GATE ? GATE : successor(id, before, after)));
  return a && b ? [`${a}|${b}`, `${b}|${a}`].find((x) => lines.has(x)) : undefined;
}

const old = <T extends object>(table: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(table).map(([k, v]) => [k, { ...v, stale: true }]));
/** The last picture before the connection was lost: all of it is old. */
export const aged = (s: Scene): Scene => ({ ...s, tunnels: old(s.tunnels), ports: old(s.ports), hosts: Object.fromEntries(Object.entries(s.hosts).map(([k, h]) => [k, { ...h, stale: true, serves: h.serves.map((x) => ({ ...x, stale: true })) }])) });
