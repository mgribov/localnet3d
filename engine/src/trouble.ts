import type { Host, Layer, Trouble } from "./picture.ts";

const ORDER: Trouble["type"][] = ["critical", "input", "warning", "spike", "new", "link", "unknown"];
/** Most serious first, then oldest first. */
export const sorted = (l: Trouble[]) => l.sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type) || a.since - b.since || a.id.localeCompare(b.id));

export function speedText(bits: number): string {
  const [n, unit] = bits >= 1e9 ? [bits / 1e9, "Gbit/s"] : bits >= 1e6 ? [bits / 1e6, "Mbit/s"] : bits >= 1e3 ? [bits / 1e3, "kbit/s"] : [bits, "bit/s"];
  return `${n >= 100 ? Math.round(n) : Number(n.toPrecision(3))} ${unit}`;
}

/** Everything that needs attention, most serious first, then oldest first. `began` remembers when each link became slow. */
export function findTrouble(hosts: Record<string, Host>, layers: Layer[], expected: (host: string) => number | undefined, at: number, began: Map<string, number>): Trouble[] {
  const found: Trouble[] = [], slow = new Set<string>();
  for (const h of Object.values(hosts)) {
    if (h.state === "down") found.push({ id: `down ${h.id}`, type: "critical", host: h.id, text: `${h.label} is down${h.stateText ? `: ${h.stateText}` : ""}`, since: h.stateSince ?? h.last, ...(h.ownSource && { source: h.ownSource }) });
    else {
      if (h.own === "unknown" || h.own === "warning") found.push({ id: `own ${h.id}`, type: h.own, host: h.id, text: `${h.label}: ${h.stateText || "its state is unknown"}`, since: h.stateSince ?? h.last, ...(h.ownSource && { source: h.ownSource }) });
      for (const c of h.checks) {
      if (c.state === "critical" || c.state === "warning" || c.state === "unknown")
        found.push({ id: `check ${h.id} ${c.name}`, type: c.state, host: h.id, text: `${h.label}, ${c.name}: ${c.text}`, since: c.since, source: c.source });
      }
    }
    const wanted = expected(h.id);
    if (h.port?.up && wanted && h.port.speed < wanted) {
      slow.add(h.id);
      if (!began.has(h.id)) began.set(h.id, at);
      found.push({ id: `link ${h.id}`, type: "link", host: h.id, text: `${h.label} runs at ${speedText(h.port.speed)} instead of ${speedText(wanted)}`, since: began.get(h.id)! });
    }
  }
  for (const id of began.keys()) if (!slow.has(id)) began.delete(id);
  for (const l of layers) {
    if (l.state === "failed" || l.state === "stale")
      found.push({ id: `input ${l.source}`, type: "input", text: l.reason ? `${l.title}: ${l.reason}` : `${l.title} has stopped answering`, since: l.since });
  }
  return sorted(found);
}
