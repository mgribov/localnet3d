import type { Host } from "../../engine/src/picture.ts";

/** Hosts that match a text, best first. Private ones are found by their neutral label only. */
export function find(hosts: Host[], text: string, most = 8): Host[] {
  const q = text.trim().toLowerCase();
  if (!q) return [];
  const score = (h: Host) => {
    const words = h.private ? [h.label] : [h.label, ...h.names, ...h.addresses, ...h.macs, ...(h.owner ? [h.owner] : [])];
    return Math.max(...words.map((w) => { const l = w.toLowerCase(), i = l.indexOf(q); return i < 0 ? 0 : l === q ? 4 : i === 0 ? 3 : /[^a-z0-9]/.test(l[i - 1]!) ? 2 : 1; }));
  };
  return hosts.map((h) => [score(h), h] as const).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0] || a[1].label.localeCompare(b[1].label)).slice(0, most).map(([, h]) => h);
}
