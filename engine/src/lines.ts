/** The lines a view draws: one per pair of hosts, and one per local host for all it does on the internet. Page and server share it. */
import { INTERNET } from "./identity.ts";
import { fold } from "./traffic.ts";
import type { Conversation, Host, Part, Picture, Tunnel, TunnelDetail } from "./picture.ts";

/** Stands for the other side of the gate: in the local view for the internet, and behind it for the local network. It is no address, so it can't be mistaken for one. */
export const GATE = "@internet";
/** Hosts on the far side of the gate. */
export const beyond = (h: Pick<Host, "group"> | undefined) => !!h && h.group === INTERNET;

export interface Line extends Omit<Tunnel, "source"> { /** ids of the tunnels in it */ tunnels: string[] }
/** `with` is the host that the line itself doesn't name */
export interface LineDetail { history: TunnelDetail["history"]; conversations: (Conversation & { with: string })[]; /** how many there are, also when not all are listed */ total: number; /** how many different hosts that are */ partners: number }

const other = (s: "a" | "b") => (s === "a" ? "b" : "a");

/** The main kind and the protocols of some parts, by their present speed. */
export function summary(parts: Part[], otherwise: Tunnel["kind"]): Pick<Tunnel, "kind" | "protocols"> {
  const kinds = new Map<Tunnel["kind"], number>(), protocols = new Map<string, Tunnel["protocols"][number]>(), all = parts.reduce((n, p) => n + p.ab + p.ba, 0);
  for (const p of parts) {
    const rate = p.ab + p.ba, x = protocols.get(p.protocol);
    kinds.set(p.kind, (kinds.get(p.kind) ?? 0) + rate);
    if (x) x.share += rate; else protocols.set(p.protocol, { protocol: p.protocol, kind: p.kind, share: rate });
  }
  return { kind: all || kinds.size === 1 ? [...kinds].sort((x, y) => y[1] - x[1])[0]![0] : otherwise, protocols: [...protocols.values()].sort((x, y) => y.share - x.share).slice(0, 12).map((p) => ({ ...p, share: all ? Math.round((p.share / all) * 100) / 100 : 0 })) };
}

type Tables = Pick<Picture, "hosts" | "tunnels">;
/** Several tunnels as one line. `flip` are those written the other way round. */
function bundle(a: string, b: string, list: { t: Tunnel; flip: boolean }[]): Line {
  const parts = new Map<string, Part>();
  let ab = 0, ba = 0, count = 0, last = 0;
  for (const { t, flip } of list) {
    ab += flip ? t.rateBA : t.rateAB; ba += flip ? t.rateAB : t.rateBA;
    count += t.count; last = Math.max(last, t.last);
    for (const p of t.parts) {
      const side = p.side && (flip ? other(p.side) : p.side), k = `${side} ${p.transport} ${p.port} ${p.protocol}`, x = parts.get(k), [y, z] = flip ? [p.ba, p.ab] : [p.ab, p.ba];
      if (x) { x.ab += y; x.ba += z; } else parts.set(k, { ...p, ...(side && { side }), ab: y, ba: z });
    }
  }
  const all = fold([...parts.values()].sort((x, y) => y.ab + y.ba - x.ab - x.ba), 60);
  return { id: `${a}|${b}`, a, b, rateAB: ab, rateBA: ba, ...summary(all, list[0]!.t.kind), parts: all, count, last, stale: list.every((x) => x.t.stale), tunnels: list.map((x) => x.t.id) };
}
/** Tunnels through the gate, by the host on one of its sides. */
function through({ hosts, tunnels }: Tables, far: boolean): Map<string, { t: Tunnel; flip: boolean }[]> {
  const out = new Map<string, { t: Tunnel; flip: boolean }[]>();
  for (const t of Object.values(tunnels)) {
    const a = beyond(hosts[t.a]), b = beyond(hosts[t.b]);
    if (a === b) continue;
    const key = a === far ? t.a : t.b, list = out.get(key), x = { t, flip: a };
    if (list) list.push(x); else out.set(key, [x]);
  }
  return out;
}

/** The lines of the local view. */
export function linesOf(s: Tables): Line[] {
  const own = Object.values(s.tunnels).filter((t) => !beyond(s.hosts[t.a]) && !beyond(s.hosts[t.b])).map(({ source: _, ...t }): Line => ({ ...t, tunnels: [t.id] }));
  return [...own, ...[...through(s, false)].map(([host, list]) => bundle(host, GATE, list))];
}
/** The lines behind the gate: one for each internet host. */
export const farLinesOf = (s: Tables): Line[] => [...through(s, true)].map(([host, list]) => bundle(GATE, host, list));

/** The host whose tunnels through the gate a line holds, and whether it is an internet host. */
function pivot(line: string): { host: string; far: boolean } | undefined {
  if (line.endsWith(`|${GATE}`)) return { host: line.slice(0, -GATE.length - 1), far: false };
  return line.startsWith(`${GATE}|`) ? { host: line.slice(GATE.length + 1), far: true } : undefined;
}
const holds = (t: { a: string; b: string }, p: { host: string }, hosts: Picture["hosts"]) => (t.a === p.host || t.b === p.host) && beyond(hosts[t.a]) !== beyond(hosts[t.b]);

export function membersOf(line: string, { hosts, tunnels }: Tables): string[] {
  const p = pivot(line);
  if (!p) return Object.hasOwn(tunnels, line) ? [line] : [];
  return beyond(hosts[p.host]) === p.far ? Object.values(tunnels).filter((t) => holds(t, p, hosts)).map((t) => t.id) : [];
}

const flipped = (c: Conversation): Conversation => ({ ...c, portA: c.portB, portB: c.portA, ...(c.opener && { opener: other(c.opener) }), bytesAB: c.bytesBA, bytesBA: c.bytesAB, rateAB: c.rateBA, rateBA: c.rateAB });

export function detailOf(line: string, picture: Pick<Picture, "hosts" | "tunnels">, detail: (tunnel: string) => TunnelDetail | undefined, /** tunnels that ended a short while ago: their history still counts */ past: { id: string; a: string; b: string }[] = [], most = 200): LineDetail | undefined {
  const p = pivot(line), { hosts } = picture;
  const ended = past.filter((t) => (p ? beyond(hosts[p.host]) === p.far && holds(t, p, hosts) : t.id === line)), ends = new Map([...ended, ...Object.values(picture.tunnels)].map((t) => [t.id, t]));
  const members = [...membersOf(line, picture), ...ended.map((p) => p.id)].flatMap((id) => { const d = detail(id); return d ? [d] : []; });
  if (!members.length) return undefined;
  const history: [number, number][] = members[0]!.history.map(() => [0, 0]), all: LineDetail["conversations"] = [];
  for (const d of members) {
    const t = ends.get(d.id)!, flip = !!p && beyond(hosts[t.a]); // the local host first
    d.history.forEach(([x, y], i) => { history[i]![0] += flip ? y : x; history[i]![1] += flip ? x : y; });
    for (const c of d.conversations) all.push({ ...(flip ? flipped(c) : c), with: p?.far ? (flip ? t.b : t.a) : flip ? t.a : t.b });
  }
  all.sort((x, y) => y.rateAB + y.rateBA - x.rateAB - x.rateBA || y.last - x.last);
  return { history: history.map(([x, y]) => [Math.round(x), Math.round(y)]), conversations: all.slice(0, most).map((c) => ({ ...c, rateAB: Math.round(c.rateAB), rateBA: Math.round(c.rateBA) })), total: all.length, partners: new Set(all.map((c) => c.with)).size };
}
