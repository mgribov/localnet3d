/** The others, as glowing balls with a beam where they look, a trail, rings around what they have open, and their marks. */
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder.js";
import { CreateIcoSphere } from "@babylonjs/core/Meshes/Builders/icoSphereBuilder.js";
import { CreateTorus } from "@babylonjs/core/Meshes/Builders/torusBuilder.js";
import type { Mesh } from "@babylonjs/core/Meshes/mesh.js";
import type { Scene as Space } from "@babylonjs/core/scene.js";
import type { Place } from "../../../engine/src/layout.ts";
import type { Rgb } from "../colors.ts";
import type { Pose } from "../flight.ts";
import { Swarm } from "./hosts.ts";
import { glowing } from "./stage.ts";

export interface Seen { id: number; pose: Pose; color: Rgb; away: boolean; /** what is open there */ open?: { at: Place; size: number } }
const TAIL = 16;

export class PeopleField {
  private balls: Swarm;
  private halos: Swarm;
  private beams: Swarm;
  private rings: Swarm;
  private tails = new Map<number, { at: Place; t: number }[]>();
  constructor(space: Space) {
    const solid = glowing("people", space), thin = glowing("people, thin", space, 0.22), as = (m: Mesh, look: typeof solid) => { m.material = look; return new Swarm(m); };
    this.balls = as(CreateIcoSphere("people", { radius: 1, subdivisions: 3 }, space), solid);
    this.halos = as(CreateIcoSphere("halos", { radius: 1, subdivisions: 2 }, space), thin);
    const beam = CreateCylinder("looks", { height: 1, diameterTop: 1, diameterBottom: 0.1, tessellation: 12 }, space);
    beam.position.y = 0.5; beam.bakeCurrentTransformIntoVertices(); beam.rotation.x = Math.PI / 2; beam.bakeCurrentTransformIntoVertices(); // from the ball ahead
    this.beams = as(beam, thin);
    this.rings = as(CreateTorus("their rings", { diameter: 2, thickness: 0.05, tessellation: 48 }, space), solid);
  }

  /** `now` in seconds. `marks` have `left` from 1 to 0. */
  frame(people: Seen[], marks: { at: Place; left: number; color: Rgb }[], eye: Place, now: number): void {
    const all = [this.balls, this.halos, this.beams, this.rings];
    for (const s of all) s.begin();
    for (const id of this.tails.keys()) if (!people.some((p) => p.id === id)) this.tails.delete(id);
    for (const { id, pose, color, away, open } of people) {
      // From far away a ball stays visible, and from close by it doesn't block the view.
      const far = Math.hypot(...pose.at.map((v, i) => v - eye[i]!)), near = Math.max(0, Math.min(1, (far - 1.5) / 2.5)), size = 0.5 * near * Math.max(1, far / 55), light = away ? 0.35 : 1;
      if (size > 0) {
        this.balls.add(pose.at, size, color.map((v) => 0.45 + v * 0.55) as Rgb, light);
        this.halos.add(pose.at, size * (away ? 1.5 : 2.1 + 0.15 * Math.sin(now * 3 + id)), color, light);
        if (!away) this.beams.add(pose.at, [size * 2.6, size * 2.6, size * 9], color, 0.8, pose.yaw, pose.pitch);
      }
      const tail = this.tails.get(id) ?? this.tails.set(id, []).get(id)!, last = tail.at(-1);
      if (!last || (now - last.t > 0.07 && Math.hypot(...pose.at.map((v, i) => v - last.at[i]!)) > 0.25)) tail.push({ at: pose.at, t: now });
      while (tail.length > TAIL || (tail[0] && now - tail[0].t > 1.6)) tail.shift();
      for (const s of tail) { const k = 1 - (now - s.t) / 1.6; if (k > 0) this.balls.add(s.at, size * 0.45 * k, color, k * 0.7 * light); }
      if (open) this.rings.add([open.at[0], open.at[1] - open.size * 0.3, open.at[2]], [open.size, 1, open.size], color, 0.9);
    }
    for (const { at, left, color } of marks) {
      const wave = (now * 0.8) % 1, light = Math.min(1, left * 4);
      this.rings.add(at, [1 + wave * 5, 1.6, 1 + wave * 5], color, (1 - wave) * light); this.rings.add(at, [1.2, 1.6, 1.2], color, light);
      this.beams.add([at[0], at[1] + 30, at[2]], [1.4, 1.4, 30], color, light, 0, Math.PI / 2); // points down at it
    }
    for (const s of all) s.end();
  }
}
