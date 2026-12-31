/** Flights between two views, and aiming. Plain arithmetic, without anything from the 3D library. */
import type { Place } from "../../engine/src/layout.ts";

export interface Pose { at: Place; yaw: number; pitch: number }
const add = (a: Place, b: Place, k = 1): Place => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const length = (a: Place) => Math.hypot(...a);
const minus = (a: Place, b: Place): Place => add(a, b, -1);
/** Shortest turn from one angle to another. */
export const turn = (from: number, to: number) => { const d = (to - from) % (2 * Math.PI); return d > Math.PI ? d - 2 * Math.PI : d < -Math.PI ? d + 2 * Math.PI : d; };

export const forward = ({ yaw, pitch }: Pick<Pose, "yaw" | "pitch">): Place => [Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
/** Looking from one point at another. */
export function look(at: Place, target: Place): Pose {
  const d = minus(target, at);
  return { at, yaw: Math.atan2(d[0], d[2]), pitch: Math.atan2(-d[1], Math.hypot(d[0], d[2])) };
}

export const CLEAR = 3;

/** Where to stop in front of a thing: on the side one comes from, a little above it, and not inside a neighbor. */
export function approach(from: Place, target: Place, others: Place[] = [], distance = 9): Pose {
  const d = minus(from, target), start = Math.hypot(d[0], d[2]) > 0.5 ? Math.atan2(d[0], d[2]) : Math.PI;
  const near = others.filter((o) => o !== target && length(minus(o, target)) < distance + 8);
  let best: Place | undefined, room = -1;
  for (const rise of [0.35, 0.6, 0.85, 1.1]) for (const turned of [0, 0.3, -0.3, 0.6, -0.6, 0.9, -0.9, 1.3, -1.3]) {
    const a = start + turned, at = add(target, [Math.sin(a) * Math.cos(rise), Math.sin(rise), Math.cos(a) * Math.cos(rise)], distance);
    const free = Math.min(Infinity, ...near.map((o) => length(minus(o, at))));
    if (free >= CLEAR + 1.5) return look(at, target);
    if (free > room) { room = free; best = at; }
  }
  return look(best!, target);
}

export interface View { pose: Pose; /** vertical, in radians */ fov: number; width: number; height: number }
const dot = (a: Place, b: Place) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function axes(p: Pick<Pose, "yaw" | "pitch">): { f: Place; r: Place; u: Place } {
  const f = forward(p), r: Place = [Math.cos(p.yaw), 0, -Math.sin(p.yaw)];
  return { f, r, u: [f[1] * r[2] - f[2] * r[1], f[2] * r[0] - f[0] * r[2], f[0] * r[1] - f[1] * r[0]] };
}
/** The direction from the eye through a point on the screen. */
export function rayThrough({ pose, fov, width, height }: View, x: number, y: number): Place {
  const { f, r, u } = axes(pose), k = (2 * Math.tan(fov / 2)) / height, d = add(add(f, r, (x - width / 2) * k), u, (height / 2 - y) * k), l = length(d);
  return [d[0] / l, d[1] / l, d[2] / l];
}
/** Where a thing goes when the pointer drags it: over the ground when seen from above, else across the view. Upright, only up and down. */
export function carry(view: View, at: Place, from: { x: number; y: number }, to: { x: number; y: number }, upright = false): Place {
  const eye = view.pose.at, d = minus(at, eye), f = forward(view.pose), a = rayThrough(view, from.x, from.y), b = rayThrough(view, to.x, to.y);
  if (!upright && Math.abs(d[1]) / (length(d) || 1) > 0.25) {
    const s = d[1] / a[1], t = d[1] / b[1];
    // Towards the horizon, a small step would lead endlessly far.
    if (!(s > 0 && t > 0 && t * Math.hypot(b[0], b[2]) < 700)) return at;
    return [at[0] + b[0] * t - a[0] * s, at[1], at[2] + b[2] * t - a[2] * s];
  }
  const deep = dot(d, f), move = minus(add([0, 0, 0], b, deep / dot(b, f)), add([0, 0, 0], a, deep / dot(a, f)));
  return upright ? [at[0], at[1] + move[1], at[2]] : add(at, move);
}
/** Where a place appears on the screen. */
export function project({ pose, fov, width, height }: View, place: Place): { x: number; y: number; front: boolean } {
  const { f, r, u } = axes(pose), d = minus(place, pose.at), z = dot(d, f), k = height / (2 * Math.tan(fov / 2) * (Math.abs(z) || 1e-9));
  return { x: width / 2 + dot(d, r) * k, y: height / 2 - dot(d, u) * k, front: z > 0.2 };
}

/** As close as possible while all of the places are in view, from the front and above. */
export function overview(places: Place[], fov: number, aspect: number, /** part of the width that a board covers on the left */ left = 0, /** part of the height at the bottom */ low = 0, /** the camera stays behind this, looking more from above if it has to */ behind = -Infinity): Pose {
  for (const down of [0.5, 0.7, 0.85, 0.95]) { const p = above(places, fov, aspect, left, low, down); if (p.at[2] >= behind || down === 0.95) return p; }
  return above(places, fov, aspect, left, low, 0.5);
}
function above(places: Place[], fov: number, aspect: number, left: number, low: number, down: number): Pose {
  if (!places.length) return look([0, 30, -60], [0, 0, 0]);
  const middle = [0, 1, 2].map((i) => (Math.min(...places.map((p) => p[i]!)) + Math.max(...places.map((p) => p[i]!))) / 2) as Place;
  const from = (distance: number) => { const aside: Place = [-distance * Math.tan(fov / 2) * aspect * left, 0, 0]; return look(add(add(middle, aside), [0, distance * down, -distance * Math.sqrt(1 - down * down)]), add(middle, aside)); };
  const fits = (p: Pose) => {
    const { f, r, u } = axes(p), high = Math.tan(fov / 2);
    // Some room at the edges, and more at the top, where the strip is.
    return places.every((h) => { const d = minus(h, p.at), z = dot(d, f), y = dot(d, u) / z; return z > 4 && Math.abs(dot(d, r) / z - high * aspect * left) < high * aspect * (0.9 - left) && y < high * 0.74 && y > -high * (0.84 - 2 * low); });
  };
  let near = 10, far = 2000;
  for (let i = 0; i < 24; i++) { const mid = (near + far) / 2; if (fits(from(mid))) far = mid; else near = mid; }
  return from(Math.max(far, 34));
}

const near = (p: Place, a: Place, b: Place) => { // distance from a point to a line between two
  const ab = minus(b, a), l = length(ab) || 1, t = Math.max(0, Math.min(1, (minus(p, a)[0] * ab[0] + minus(p, a)[1] * ab[1] + minus(p, a)[2] * ab[2]) / (l * l)));
  return length(minus(p, add(a, ab, t)));
};

export interface Flight { seconds: number; pose(t: number): Pose }

/** A smooth flight that goes over or around hosts in the way. `pose` takes 0 to 1. */
export function fly(from: Pose, to: Pose, hosts: Place[]): Flight {
  const d = minus(to.at, from.at), way = length(d), seconds = Math.min(1.5, 0.6 + way / 120), flat = Math.hypot(d[0], d[2]) || 1, side: Place = [d[2] / flat, 0, -d[0] / flat];
  const obstacles = hosts.filter((h) => length(minus(h, from.at)) > CLEAR && length(minus(h, to.at)) > CLEAR);
  const path = (lift: number, shift: number) => (t: number): Place => add(add(add(from.at, d, t), [0, 1, 0], lift * 4 * t * (1 - t)), side, shift * 4 * t * (1 - t));
  let at = path(0, 0), room = -1;
  search: for (let lift = 0; lift <= 60; lift += lift < 12 ? 3 : 8) for (const shift of [0, 6, -6, 14, -14]) {
    const p = path(lift, shift), steps = 40;
    let free = Infinity;
    for (let i = 0; i < steps && free > room; i++) { const a = p(i / steps), b = p((i + 1) / steps); for (const h of obstacles) free = Math.min(free, near(h, a, b)); }
    if (free > room) { room = free; at = p; }
    if (room >= CLEAR) break search;
  }
  const dy = turn(from.yaw, to.yaw), dp = to.pitch - from.pitch;
  return { seconds, pose: (t) => { const s = t * t * (3 - 2 * t); return t <= 0 ? from : t >= 1 ? to : { at: at(s), yaw: from.yaw + dy * s, pitch: from.pitch + dp * s }; } };
}

/** What a ray points at: the nearest thing within its own size, or within a small angle, so that distant ones can be hit too. */
export function aim<T extends { place: Place; size: number }>(origin: Place, direction: Place, things: T[], slack = 0.016): T | undefined {
  let best: T | undefined, score = Infinity;
  for (const t of things) {
    const d = minus(t.place, origin), l = length(d), along = d[0] * direction[0] + d[1] * direction[1] + d[2] * direction[2];
    if (along <= 0) continue;
    const off = Math.acos(Math.min(1, along / l)), own = Math.atan(t.size / l);
    if (off > Math.max(own, slack)) continue;
    const s = off <= own ? l : 1e4 + off * 1e5;
    if (s < score) { score = s; best = t; }
  }
  return best;
}
