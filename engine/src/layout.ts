/** Where hosts float. A place changes only when a host turns out to be of another kind, or when somebody moves it, so that people learn where things are. */
import { INTERNET } from "./identity.ts";
import { SHAPE_NAMES } from "./shapes.ts";

export type Place = [x: number, y: number, z: number];
export type Places = Record<string, Place>;
export interface Placeable { id: string; group: string; kind: string; /** what it looks like. Without it, its kind counts */ shape?: string; /** of an internet host */ owner?: string; /** somebody checks it, so it always has its place */ watched?: boolean }

/** Between two hosts, and between rows. */
export const GAP = 8;
/** The groups lie around the router like slices of a cake, in eighths. The first one is the main network and gets three. */
const EIGHTH = Math.PI / 4;
const slice = (index: number): { from: number; to: number } => {
  if (index === 0) return { from: -EIGHTH * 3.5, to: -EIGHTH * 0.5 }; // the near side, seen from the overview
  const n = (index - 1) % 4, start = [-0.5, 3.5, 0.5, 2.5][n]!;
  return { from: EIGHTH * start, to: EIGHTH * (start + 1) };
};

/** Local hosts stay in front of this, and the gate is behind it. */
export const FRONT = 40;
/**
 * Hosts of one shape stand together, in a disc around its middle, so that one sees at a glance how many there are of each.
 * The discs are kept among the places too, under "@type", with the shape, how many have room, a number and the group.
 */
export const TYPE = "@type ";
/** Whom somebody has moved by hand, under "@moved" and the id. That counts more than any arrangement, also after a restart. */
export const MOVED = "@moved ";
export interface Disc { shape: string; room: number; /** a shape gets another disc when the first is full */ n: number; group: string; at: Place }
const SPREAD = 5, STOREY = 9, LEVEL = 48;
/** How many stand on one floor. More go above it. */
const floorOf = (room: number) => (room <= 40 ? room : Math.max(40, Math.ceil(room / 4)));
/** With at most three floors in use, or as many as were planned. */
const seats = (d: Disc) => Math.max(d.room, 3 * floorOf(d.room));
const away = (k: number) => (k ? SPREAD * Math.sqrt(k + 0.6) : 0);
/** From the middle of a disc to its edge. */
export const reach = (room: number) => away(floorOf(room) - 1) + 3.5;
export const discKey = (d: Disc) => `${TYPE}${d.shape} ${d.room} ${d.n} ${d.group}`;
export const discsOf = (places: Places): Disc[] => Object.entries(places).flatMap(([id, at]) => { const m = /^@type (\S+) (\d+) (\d+) (.*)$/s.exec(id); return m ? [{ shape: m[1]!, room: Number(m[2]), n: Number(m[3]), group: m[4]!, at }] : []; });
export const inside = (p: Place, d: Disc) => Math.hypot(p[0] - d.at[0], p[2] - d.at[2]) < reach(d.room) - 3 && Math.abs(p[1] - d.at[1]) < 2 + (p[1] > d.at[1] ? LEVEL - 8 : 0);
const rounded = (p: Place) => p.map((v) => Math.round(v * 100) / 100 + 0) as Place; // + 0 turns -0 into 0
/** The n-th place of a disc, from its middle outward like the seeds of a sunflower. */
function seat(d: Disc, n: number): Place {
  const floor = floorOf(d.room), k = n % floor, a = k * 2.39996, r = away(k);
  return rounded([d.at[0] + Math.cos(a) * r, d.at[1] + Math.floor(n / floor) * STOREY + 1.2 * Math.sin(k * 1.3), d.at[2] + Math.sin(a) * r]);
}
/** The free place for a disc that is closest to the router: in the slice of its group, or anywhere around, or a level higher. */
function ground(room: number, index: number, /** there is only one group, which then gets all around */ alone: boolean, discs: Disc[]): Place {
  const own = reach(room), step = Math.max(1, own / 12), around = { from: -1.5 * Math.PI, to: 0.5 * Math.PI };
  for (let level = 0; ; level++) {
    const there = discs.filter((d) => d.at[1] === level * LEVEL);
    for (const { from, to } of alone ? [around] : [slice(index), around]) {
      const middle = (from + to) / 2, wide = (to - from) / 2;
      for (let r = own + 5; r < 300 + own; r += step) for (let turned = 0; turned <= wide; turned += (1.5 * step) / r) for (const a of turned ? [middle + turned, middle - turned] : [middle]) {
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        if (z + own <= FRONT + 3 && there.every((d) => Math.hypot(x - d.at[0], z - d.at[2]) >= own + reach(d.room))) return rounded([x, level * LEVEL, z]);
      }
    }
  }
}

/** Where a host may be put by hand: on its own side of the gate, above the floor, and not out of sight. */
export function bounded([x, y, z]: Place, far: boolean): Place {
  const within = (v: number, least: number, most: number) => Math.max(least, Math.min(most, v));
  return rounded(far ? [within(x, -400, 400), within(y, -7, 150), within(z, BEYOND + 5, 600)] : [within(x, -300, 300), within(y, -7, 150), within(z, -300, FRONT)]);
}

/**
 * Behind the gate, each owner has a cluster: a disc of hosts, and more discs above it when one is full. Clusters stand in rows that get further away.
 * Their centers are kept among the places, under "@owner" and the name.
 */
export const CLUSTER = 52, OWNER = "@owner ", WATCHED = "Watched", OTHERS = "Others";
/** Everything behind this belongs to the internet. */
export const BEYOND = 80;
const FULL = 32, FEW = 3;
function center(slot: number): Place {
  let row = 0, left = slot;
  for (;; row++) { const n = Math.min(3 + row, 6); if (left < n) return [((left % 2 ? Math.ceil(left / 2) : -left / 2) + (n % 2 ? 0 : -0.5)) * (CLUSTER + 6) + 0, 0, 112 + row * (CLUSTER + 4)]; left -= n; }
}
/** The n-th place of a cluster, from its middle outward like the seeds of a sunflower. */
function seed([x, , z]: Place, n: number): Place {
  const k = n % FULL, r = 4.4 * Math.sqrt(k + 0.3), a = k * 2.39996;
  return [x + Math.cos(a) * r, Math.floor(n / FULL) * 9 + 1.5 * Math.sin(k * 1.3), z + Math.sin(a) * r].map((v) => Math.round(v * 100) / 100 + 0) as Place;
}
const within = (p: Place, c: Place) => Math.hypot(p[0] - c[0], p[2] - c[2]) < CLUSTER / 2;

function placeBeyond(hosts: Placeable[], before: Places): Places {
  const out: Places = {}, used = new Set<string>(), key = (p: Place) => p.join(), clusters = new Map<string, Place>(), next = new Map<string, number>(), many = new Map<string, number>();
  for (const [id, p] of Object.entries(before)) if (id.startsWith(OWNER)) clusters.set(id.slice(OWNER.length), p); else used.add(key(p));
  for (const h of hosts) if (h.owner && !h.watched) many.set(h.owner, (many.get(h.owner) ?? 0) + 1);
  const open = (name: string): Place => {
    const known = clusters.get(name);
    if (known) return known;
    const there = new Set([...clusters.values()].map((c) => c.join()));
    let slot = name === WATCHED ? 0 : 1;
    while (there.has(center(slot).join())) slot++;
    if (slot > 45) { // so many have come and gone: take over the cluster of one that has nobody left
      const homes = Object.entries(before).filter(([id]) => !id.startsWith(OWNER)).map(([, p]) => p).concat(Object.values(out)), empty = [...clusters].find(([n, c]) => n !== WATCHED && n !== OTHERS && !homes.some((p) => within(p, c)));
      if (empty) { clusters.delete(empty[0]); clusters.set(name, empty[1]); return empty[1]; }
    }
    clusters.set(name, center(slot));
    return center(slot);
  };
  const fresh: Placeable[] = [];
  for (const h of hosts) {
    const p = before[h.id];
    if (p && p[2] > BEYOND && (!h.watched || (clusters.has(WATCHED) && within(p, clusters.get(WATCHED)!)))) out[h.id] = p; else fresh.push(h);
  }
  // The largest owners open first, and so stand nearest.
  for (const [name] of [...many].filter(([, n]) => n >= FEW).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) if (fresh.some((h) => h.owner === name)) open(name);
  for (const h of fresh) {
    const name = h.watched ? WATCHED : h.owner && (clusters.has(h.owner) || many.get(h.owner)! >= FEW) ? h.owner : OTHERS, c = open(name);
    for (let n = next.get(name) ?? 0; ; n++) { const p = seed(c, n); if (used.has(key(p))) continue; out[h.id] = p; used.add(key(p)); next.set(name, n + 1); break; }
  }
  for (const [name, c] of clusters) out[OWNER + name] = c;
  return out;
}

const NEAR = GAP * 0.75;
/** Places that are taken, by squares, so that asking stays quick with thousands of them. */
class Taken {
  private squares = new Map<string, Place[]>();
  add(p: Place): void { const k = `${Math.floor(p[0] / NEAR)} ${Math.floor(p[2] / NEAR)}`, l = this.squares.get(k); if (l) l.push(p); else this.squares.set(k, [p]); }
  near(p: Place): boolean {
    const x = Math.floor(p[0] / NEAR), z = Math.floor(p[2] / NEAR);
    for (let i = x - 1; i <= x + 1; i++) for (let j = z - 1; j <= z + 1; j++) if (this.squares.get(`${i} ${j}`)?.some((o) => Math.hypot(o[0] - p[0], o[1] - p[1], o[2] - p[2]) < NEAR)) return true;
    return false;
  }
}

export interface Wishes { /** new hosts choose in the order given, and not by their ids */ inOrder?: boolean; /** these keep their places, whatever they look like */ fixed?: Places }
const isHost = (id: string) => !id.startsWith("@");

/** Places for all hosts: known ones stay, also when others come. New ones, and those that look different now, go to those of their shape. */
export function place(hosts: Placeable[], before: Places, groups: string[], { inOrder = false, fixed = {} }: Wishes = {}): Places {
  const out: Places = {}, taken = new Taken(), discs = discsOf(before);
  if (!inOrder) hosts = [...hosts].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  // Moved by hand. One that has changed sides since belongs with the others there.
  const sides = new Map(hosts.map((h) => [h.id, h.group === INTERNET])), byHand = new Set<string>();
  for (const [key, p] of Object.entries(before)) if (key.startsWith(MOVED)) {
    const id = key.slice(MOVED.length), far = sides.get(id);
    if (far !== undefined && far !== p[2] > BEYOND) continue;
    out[key] = p;
    if (far === undefined) continue;
    out[id] = p; byHand.add(id);
    if (!far) taken.add(p);
  }
  hosts = hosts.filter((h) => !byHand.has(h.id));
  const far = hosts.filter((h) => h.group === INTERNET), keys = Object.keys(before);
  if (far.length || keys.some((id) => id.startsWith(OWNER))) Object.assign(out, placeBeyond(far, Object.fromEntries(Object.entries(before).filter(([id]) => (isHost(id) && !byHand.has(id)) || id.startsWith(OWNER)))));

  const local = hosts.filter((h) => h.group !== INTERNET), here = (p: Place | undefined): p is Place => !!p && p[2] < FRONT + 4; // or it was taken for an internet host
  // Without discs, the places are from a time before them, and everybody chooses anew.
  const counts = (id: string) => (discs.length > 0 && isHost(id)) || Object.hasOwn(fixed, id), absent: Place[] = [];
  for (const [id, p] of Object.entries(before)) if (counts(id) && !sides.has(id) && here(p)) { taken.add(p); absent.push(p); }
  const home = (p: Place) => p[0] === 0 && p[1] === 0 && p[2] === 0, rest: Placeable[] = [];
  let middle = absent.some(home);
  for (const h of local) {
    const p = before[h.id];
    if (here(p) && (Object.hasOwn(fixed, h.id) || (h.kind === "router" && home(p) && !middle))) { out[h.id] = p; taken.add(p); middle ||= home(p); } else rest.push(h);
  }
  const center = middle ? undefined : rest.find((h) => h.kind === "router" && h.group === groups[0]) ?? rest.find((h) => h.kind === "router");
  if (center) { out[center.id] = [0, 0, 0]; taken.add([0, 0, 0]); }

  const types = new Map<string, { group: string; index: number; shape: string; hosts: Placeable[] }>();
  for (const h of rest) if (h !== center) {
    const shape = h.shape ?? h.kind, key = `${shape} ${h.group}`, at = groups.indexOf(h.group);
    (types.get(key) ?? types.set(key, { group: h.group, index: at >= 0 ? at : groups.length, shape, hosts: [] }).get(key)!).hosts.push(h);
  }
  const rank = (shape: string) => { const i = (SHAPE_NAMES as readonly string[]).indexOf(shape); return i < 0 ? SHAPE_NAMES.length : i; };
  const order = [...types.values()].sort((a, b) => a.index - b.index || rank(a.shape) - rank(b.shape) || (a.group < b.group ? -1 : a.group > b.group ? 1 : a.shape < b.shape ? -1 : 1));
  // A disc nobody stands on any more makes room.
  const standing = discs.filter((d) => types.has(`${d.shape} ${d.group}`) || absent.some((p) => inside(p, d)));
  const newcomers: [typeof order[number], Placeable[]][] = [], roomFor = (n: number) => n + Math.floor(n / 4);
  const open = (t: typeof order[number], room: number): Disc => {
    const n = 1 + Math.max(0, ...standing.filter((d) => d.shape === t.shape && d.group === t.group).map((d) => d.n));
    const d: Disc = { shape: t.shape, group: t.group, n, room, at: ground(room, t.index, groups.length < 2 && t.index === 0, standing) };
    standing.push(d);
    return d;
  };
  const own = (t: typeof order[number]) => standing.filter((d) => d.shape === t.shape && d.group === t.group);
  for (const t of order) {
    if (!own(t).length) open(t, roomFor(t.hosts.length));
    const fresh: Placeable[] = [], mine = own(t);
    for (const h of t.hosts) { const p = before[h.id]; if (here(p) && mine.some((d) => inside(p, d))) { out[h.id] = p; taken.add(p); } else fresh.push(h); }
    const d = mine.at(-1)!;
    if (fresh.length && t.hosts.length > mine.reduce((n, x) => n + x.room, 0)) { // it widens as far as its neighbors let it
      const others = standing.filter((x) => x !== d && x.at[1] === d.at[1]);
      for (let room = roomFor(t.hosts.length); room > d.room; room--) if (d.at[2] + reach(room) <= FRONT + 3 && Math.hypot(d.at[0], d.at[2]) >= reach(room) + 5 && others.every((x) => Math.hypot(x.at[0] - d.at[0], x.at[2] - d.at[2]) >= reach(room) + reach(x.room))) { d.room = room; break; }
    }
    newcomers.push([t, fresh]);
  }
  for (const [t, fresh] of newcomers) {
    const mine = own(t);
    let n = 0, i = 0;
    fresh.forEach((h, k) => {
      for (; ; n++) {
        // What has no room goes on the floors above, and then to another disc.
        while (i < mine.length && n >= seats(mine[i]!)) { i++; n = 0; }
        if (i === mine.length) { mine.push(open(t, roomFor(Math.max(fresh.length - k, Math.ceil(t.hosts.length / 2))))); n = 0; }
        const p = seat(mine[i]!, n);
        if (taken.near(p)) continue;
        out[h.id] = p; taken.add(p); n++;
        return;
      }
    });
  }
  for (const d of standing) out[discKey(d)] = d.at;
  return out;
}
