/** The curve of a tunnel in plain numbers. The shader in space/tunnels.ts draws the same one. */
import type { Place } from "../../engine/src/layout.ts";

/** How far the middle rises, as a part of the length. */
export const RISE = 0.14;
export function arcPoint(from: Place, to: Place, t: number): Place {
  const up = 4 * t * (1 - t) * RISE * Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
  return [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t + up, from[2] + (to[2] - from[2]) * t];
}

/** Half the width of a tunnel: ten times the speed is one step wider. */
export const radiusOf = (rate: number) => 0.03 + 0.042 * Math.min(8, Math.max(0, Math.log10(Math.max(1, rate) / 1000)));

export interface Curve { from: Place; to: Place; radius: number }
/** The tunnel a ray points at, and where along it. `slack` is in radians, because thin ones are hard to hit. */
export function aimLine<T extends Curve>(eye: Place, d: Place, lines: T[], slack = 0.009): { line: T; t: number } | undefined {
  let best: { line: T; t: number } | undefined, score = Infinity;
  const off = (p: Place): [angle: number, distance: number] => {
    const v = [p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]] as const, l = Math.hypot(...v) || 1, along = v[0] * d[0] + v[1] * d[1] + v[2] * d[2];
    return [along <= 0 ? Infinity : Math.acos(Math.min(1, along / l)), l];
  };
  for (const line of lines) {
    const at = (t: number) => off(arcPoint(line.from, line.to, t)), STEPS = 16;
    let t = 0, least = Infinity;
    // The ends belong to their hosts.
    for (let i = 1; i < STEPS; i++) { const [a] = at(i / STEPS); if (a < least) { least = a; t = i / STEPS; } }
    if (least > 0.5) continue;
    for (let step = 0.5 / STEPS; step > 0.0005; step /= 2) for (const s of [t - step, t + step]) { const [a] = at(s); if (a < least) { least = a; t = s; } }
    const [angle, l] = at(t), own = Math.atan(line.radius / l);
    if (angle > own + slack || t < 0.03 || t > 0.97) continue;
    const points = Math.max(0, angle - own) * 1000 + l * 0.001;
    if (points < score) { score = points; best = { line, t }; }
  }
  return best;
}
