/** What was unusual in a recording: the rules of the live side, run over all of it once. */
import { INTERNET } from "../../../engine/src/identity.ts";
import type { Recording } from "../../../engine/src/input.ts";
import type { Host, Trouble } from "../../../engine/src/picture.ts";
import { LIMITS, Watcher } from "../../../engine/src/watch.ts";
import type { Happening } from "../../../engine/src/watch.ts";
import type { Profile } from "./moment.ts";

const STEP = 5000, MINUTE = 60_000, DAY = 86_400_000;

/** `hosts` are all there ever are, with the time each appears. */
export function happenings(r: Recording, lineOf: (a: string, b: string) => string | undefined, hosts: { host: Host; first: number }[], profile: Profile): Happening[] {
  const start = Math.floor(r.begin / STEP) * STEP, perLine = new Map<string, Map<number, number>>();
  for (const f of r.flows()) {
    const line = lineOf(f.a, f.b);
    if (!line) continue;
    let steps = perLine.get(line);
    if (!steps) perLine.set(line, (steps = new Map()));
    f.at.forEach((at, i) => { const k = Math.floor((at - start) / STEP); steps.set(k, (steps.get(k) ?? 0) + f.bytes[i]!); });
  }
  // Nothing can be a spike that never reaches the limit, and that is nearly everything.
  const limits = { ...LIMITS, ...profile.limits }, least = Math.min(limits.spike, limits.unknown) * 1e6;
  const lines = [...perLine].filter(([, steps]) => { const l = [...steps].sort((a, b) => a[0] - b[0]); let sum = 0, from = 0; return l.some(([k, b]) => { sum += b; while (l[from]![0] <= k - 12) sum -= l[from++]![1]; return (sum * 8000) / MINUTE >= least; }); });
  // Before the live side has learned who is known, nobody is called new.
  const strangers = profile.macs && !profile.learning, watch = new Watcher({ since: start - (strangers ? 400 * DAY : 0), macs: Object.fromEntries((profile.macs ?? []).map((m) => [m, 0])) }, [], strangers ? limits : { ...limits, learn: 1e9 }, [], profile.usual ?? {});
  const order = hosts.filter((h) => h.host.group !== INTERNET).sort((a, b) => a.first - b.first), here: Record<string, Host> = {}, out: Happening[] = [], sums = new Map<string, number>(), last = Math.ceil((r.end - start) / STEP);
  // Only moments at which something can change: around traffic of those lines, and when somebody appears.
  const moments = new Set<number>([last]);
  for (const [, steps] of lines) for (const k of steps.keys()) for (let i = 1; i <= 13; i++) moments.add(k + i);
  for (const [, steps] of lines) for (const k of steps.keys()) for (let i = 14; i <= 80; i += 6) moments.add(k + i); // the end of a spike comes later
  for (const h of order) moments.add(Math.floor((h.first - start) / STEP) + 1);
  let next = 0;
  for (const k of [...moments].filter((x) => x > 0 && x <= last).sort((a, b) => a - b)) {
    const now = Math.min(r.end, start + k * STEP);
    const before = next;
    for (; next < order.length && order[next]!.first <= now; next++) here[order[next]!.host.id] = order[next]!.host;
    sums.clear();
    for (const [id, steps] of lines) { let b = 0; for (let i = k - 12; i < k; i++) b += steps.get(i) ?? 0; if (b) sums.set(id, (b * 8000) / MINUTE); }
    for (const e of watch.step(now, { hosts: here, troubles: [], ports: {}, layers: [] }, sums, { still: next === before })) {
      const who = e.type === "new" && order.find((h) => h.host.id === e.host);
      out.push(who ? { ...e, at: Math.max(r.begin, who.first) } : e);
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/** What was going on at a moment. */
export function troublesAt(events: Happening[], t: number): Trouble[] {
  const on = new Map<string, Happening>();
  for (const e of events) { if (e.at > t) break; if (e.over) on.delete(e.key); else on.set(e.key, e); }
  return [...on.values()].flatMap((e) => (e.type === "gone" ? [] : [{ id: e.key, type: e.type, text: e.text, since: e.at, ...(e.host && { host: e.host }), ...(e.line && { line: e.line }) }]));
}
