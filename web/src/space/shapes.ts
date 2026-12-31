/** Simple solids: a see-through body and a frame of thin struts along its edges, both as plain vertex data. */
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData.js";
import type { ShapeName } from "../../../engine/src/shapes.ts";

type V = [number, number, number];
export interface Solid { points: V[]; faces: number[][]; /** half of its largest extent */ size: number }

const ring = (n: number, r: number, y: number, turn = 0): V[] => Array.from({ length: n }, (_, i) => { const a = turn + (i / n) * 2 * Math.PI; return [Math.cos(a) * r, y, Math.sin(a) * r]; });
/** Rings of the same number of points, stacked and closed at both ends. */
function stack(...rings: V[][]): Solid {
  const n = rings[0]!.length, faces: number[][] = [];
  for (let k = 0; k + 1 < rings.length; k++) for (let i = 0; i < n; i++) faces.push([k * n + i, k * n + ((i + 1) % n), (k + 1) * n + ((i + 1) % n), (k + 1) * n + i]);
  faces.push(Array.from({ length: n }, (_, i) => i), Array.from({ length: n }, (_, i) => (rings.length - 1) * n + n - 1 - i));
  const points = rings.flat();
  return { points, faces, size: Math.max(...points.map((p) => Math.hypot(...p))) };
}
/** Two pyramids on a ring. */
function gem(n: number, r: number, up: number, down: number): Solid {
  const points: V[] = [...ring(n, r, 0), [0, up, 0], [0, -down, 0]], faces: number[][] = [];
  for (let i = 0; i < n; i++) faces.push([i, (i + 1) % n, n], [(i + 1) % n, i, n + 1]);
  return { points, faces, size: Math.max(r, up, down) };
}
const box = (w: number, h: number, d: number): Solid => stack(...[-h, h].map((y): V[] => [[-w, y, -d], [w, y, -d], [w, y, d], [-w, y, d]]));

const round = (n: number, r: number, low: number, high: number) => stack(ring(n, r, low), ring(n, r, high));
/** Several solids as one. */
function group(...solids: Solid[]): Solid {
  const points: V[] = [], faces: number[][] = [];
  for (const s of solids) { const first = points.length; points.push(...s.points); faces.push(...s.faces.map((f) => f.map((i) => i + first))); }
  return { points, faces, size: Math.max(...points.map((p) => Math.hypot(...p))) };
}
/** A pointed solid on a ring. */
function spike(n: number, r: number, low: number, high: number): Solid {
  const points: V[] = [...ring(n, r, low, Math.PI / 4), [0, high, 0]];
  return { points, faces: [...Array.from({ length: n }, (_, i) => [i, (i + 1) % n, n]), Array.from({ length: n }, (_, i) => n - 1 - i)], size: Math.max(...points.map((p) => Math.hypot(...p))) };
}
function ball(r: number): Solid {
  const n = 8, tilts = [-0.9, -0.32, 0.32, 0.9], points: V[] = [...tilts.flatMap((a) => ring(n, r * Math.cos(a), r * Math.sin(a))), [0, r, 0], [0, -r, 0]], faces: number[][] = [], top = tilts.length * n;
  for (let k = 0; k + 1 < tilts.length; k++) for (let i = 0; i < n; i++) faces.push([k * n + i, k * n + ((i + 1) % n), (k + 1) * n + ((i + 1) % n), (k + 1) * n + i]);
  for (let i = 0; i < n; i++) faces.push([top - n + i, top - n + ((i + 1) % n), top], [(i + 1) % n, i, top + 1]);
  return { points, faces, size: r };
}

export const SHAPES: Record<ShapeName, Solid> = {
  "large-diamond": gem(4, 3, 3.6, 3.6),
  diamond: gem(4, 1.15, 1.9, 1.9),
  tower: round(6, 0.95, -2.2, 2.2),
  discs: group(round(12, 1.3, -1.35, -0.65), round(12, 1.3, -0.35, 0.35), round(12, 1.3, 0.65, 1.35)),
  dome: stack(ring(8, 1.7, -0.7), ring(8, 1.45, 0.4), ring(8, 0.7, 1.15)),
  cube: box(1.1, 1.1, 1.1),
  tile: box(0.62, 1.15, 0.13),
  screen: box(1.6, 0.95, 0.16),
  box: box(1.25, 0.6, 0.95),
  cylinder: round(12, 0.75, -0.6, 0.6),
  cone: spike(12, 0.95, -0.8, 1.2),
  sphere: ball(1.25),
  pyramid: spike(4, 1.05, -0.6, 0.95),
};

/** A small drawing of a shape for the legend, seen from slightly above. */
export function sketch(g: CanvasRenderingContext2D, name: ShapeName, x: number, y: number, size: number, color: string): void {
  const s = SHAPES[name], k = size / 2 / s.size, turn = 0.5, tilt = 0.35;
  const at = s.points.map(([px, py, pz]) => { const u = px * Math.cos(turn) - pz * Math.sin(turn), v = px * Math.sin(turn) + pz * Math.cos(turn); return [x + u * k, y - (py * Math.cos(tilt) - v * Math.sin(tilt)) * k] as const; });
  g.strokeStyle = color;
  g.lineWidth = 1;
  g.beginPath();
  for (const f of s.faces) f.forEach((p, i) => (i ? g.lineTo(...at[p]!) : g.moveTo(...at[p]!)));
  g.stroke();
}

export function body(s: Solid): VertexData {
  const data = new VertexData(), positions: number[] = [], indices: number[] = [];
  for (const f of s.faces) { // each face has its own points, which keeps edges sharp
    const first = positions.length / 3;
    for (const i of f) positions.push(...s.points[i]!);
    for (let i = 1; i + 1 < f.length; i++) indices.push(first, first + i, first + i + 1);
  }
  data.positions = positions;
  data.indices = indices;
  return data;
}

export function frame(s: Solid, thick = 0.032): VertexData {
  const data = new VertexData(), positions: number[] = [], indices: number[] = [], done = new Set<string>();
  for (const f of s.faces) f.forEach((from, n) => {
    const to = f[(n + 1) % f.length]!, key = from < to ? `${from} ${to}` : `${to} ${from}`;
    if (done.has(key)) return;
    done.add(key);
    const a = s.points[from]!, b = s.points[to]!, d = b.map((v, i) => v - a[i]!) as V, l = Math.hypot(...d), u = d.map((v) => v / l) as V;
    const other: V = Math.abs(u[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], cross = (p: V, q: V): V => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
    const s1 = cross(u, other), n1 = Math.hypot(...s1), x = s1.map((v) => v / n1) as V, y = cross(u, x), first = positions.length / 3;
    for (const end of [a, b]) for (let i = 0; i < 3; i++) { const t = (i / 3) * 2 * Math.PI; positions.push(...end.map((v, k) => v + (x[k]! * Math.cos(t) + y[k]! * Math.sin(t)) * thick)); }
    for (let i = 0; i < 3; i++) { const j = (i + 1) % 3; indices.push(first + i, first + j, first + 3 + j, first + i, first + 3 + j, first + 3 + i); }
  });
  data.positions = positions;
  data.indices = indices;
  return data;
}
