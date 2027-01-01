/** Hosts, the lights of their checks, beacons and rings. Everything of one shape is drawn at once. */
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector.js";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder.js";
import { CreateTorus } from "@babylonjs/core/Meshes/Builders/torusBuilder.js";
import { Mesh } from "@babylonjs/core/Meshes/mesh.js";
import type { Scene as Space } from "@babylonjs/core/scene.js";
import { SHAPE_NAMES } from "../../../engine/src/shapes.ts";
import type { ShapeName } from "../../../engine/src/shapes.ts";
import type { Place, Places } from "../../../engine/src/layout.ts";
import type { Host } from "../../../engine/src/picture.ts";
import { checkColor, newColor, stateColor } from "../colors.ts";
import type { Rgb } from "../colors.ts";
import { SHAPES, body, frame } from "./shapes.ts";
import { SPACE, glowing } from "./stage.ts";

/** Many copies of one mesh, each with a place, size and color. */
export class Swarm {
  private matrices: number[] = [];
  private colors: number[] = [];
  private shown = "";
  readonly mesh: Mesh;
  constructor(mesh: Mesh) {
    this.mesh = mesh;
    mesh.isPickable = false;
    mesh.alwaysSelectAsActiveMesh = true;
    mesh.layerMask = SPACE;
    mesh.setEnabled(false);
  }
  begin(): void { this.matrices = []; this.colors = []; }
  add(at: Place, scale: number | Place, [r, g, b]: Rgb, light = 1, turn = 0, tilt = 0): void {
    const s = typeof scale === "number" ? new Vector3(scale, scale, scale) : new Vector3(...scale);
    this.matrices.push(...Matrix.Compose(s, Quaternion.RotationYawPitchRoll(turn, tilt, 0), new Vector3(...at)).m);
    this.colors.push(r * light, g * light, b * light, 1);
  }
  end(): void {
    const n = this.matrices.length / 16, text = `${n} ${this.matrices.join()} ${this.colors.join()}`;
    if (text === this.shown) return;
    this.shown = text;
    this.mesh.setEnabled(n > 0);
    if (!n) return;
    this.mesh.thinInstanceSetBuffer("matrix", new Float32Array(this.matrices), 16, false);
    this.mesh.thinInstanceSetBuffer("color", new Float32Array(this.colors), 4, false);
    this.mesh.thinInstanceCount = n;
  }
}

/** Grows gently with traffic: twice as large at a gigabit. */
export const scaleOf = (h: Pick<Host, "rate">) => 1 + Math.min(1, Math.log10(1 + (h.rate.in + h.rate.out) / 1e4) / 5);

export class HostField {
  private bodies = {} as Record<ShapeName, Swarm>;
  private frames = {} as Record<ShapeName, Swarm>;
  private lights: Swarm;
  private beacons: Swarm;
  private rings: Swarm;
  private marker: Swarm;
  private grounds: Swarm;
  private warned: { at: Place; size: number; color: Rgb }[] = [];
  private marked: { at: Place; size: number } | undefined;

  constructor(space: Space) {
    const make = (name: string, data: ReturnType<typeof body>, material: ReturnType<typeof glowing>) => { const m = new Mesh(name, space); data.applyToMesh(m); m.material = material; return new Swarm(m); };
    const thin = glowing("bodies", space, 0.16), solid = glowing("frames", space);
    for (const k of SHAPE_NAMES) {
      this.bodies[k] = make(`${k} body`, body(SHAPES[k]), thin);
      this.frames[k] = make(`${k} frame`, frame(SHAPES[k]), solid);
    }
    this.lights = make("lights", body({ points: [[0.13, 0, 0], [0, 0, 0.13], [-0.13, 0, 0], [0, 0, -0.13], [0, 0.2, 0], [0, -0.2, 0]], faces: [[0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4], [1, 0, 5], [2, 1, 5], [3, 2, 5], [0, 3, 5]], size: 0.2 }), solid);
    const beam = CreateCylinder("beacons", { height: 1, diameter: 1, tessellation: 8 }, space);
    beam.material = glowing("beam", space, 0.55);
    this.beacons = new Swarm(beam);
    const torus = (name: string) => { const t = CreateTorus(name, { diameter: 2, thickness: 0.06, tessellation: 48 }, space); t.material = solid; return new Swarm(t); };
    this.rings = torus("rings");
    this.marker = torus("marker");
    const circle = CreateTorus("grounds", { diameter: 2, thickness: 0.012, tessellation: 72 }, space);
    circle.material = solid;
    this.grounds = new Swarm(circle);
  }

  /** `slow` are hosts whose link is slower than it should be, and `back` says who steps back. */
  update(hosts: Host[], places: Places, slow: Set<string>, back: (h: Host) => boolean = () => false, plugs: { at: Place; color: Rgb }[] = [], /** new here */ fresh: Set<string> = new Set()): void {
    const all = [...Object.values(this.bodies), ...Object.values(this.frames), this.lights, this.beacons];
    for (const s of all) s.begin();
    this.warned = [];
    for (const h of hosts) {
      const at = places[h.id];
      if (!at) continue;
      const color = stateColor(h), rest = back(h) ? 0.22 : 1, scale = scaleOf(h), size = SHAPES[h.shape].size * scale;
      if (!h.faded && !h.unanswered) this.bodies[h.shape].add(at, scale, color, rest);
      this.frames[h.shape].add(at, scale, color, (h.faded ? 0.3 : 1) * rest);
      if (h.state === "down" || h.state === "critical") this.beacons.add([at[0], at[1] + 40, at[2]], [0.28, 80, 0.28], color);
      if (h.state !== "ok" && h.state !== "unwatched") this.warned.push({ at, size: size + 0.9, color });
      else if (fresh.has(h.id)) this.warned.push({ at, size: size + 0.9, color: newColor });
      else if (slow.has(h.id)) this.warned.push({ at, size: size + 0.9, color: checkColor.warning! });
      h.checks.forEach((c, i) => {
        const row = Math.floor(i / 20), inRow = Math.min(20, h.checks.length - row * 20), a = ((i % 20) / inRow) * 2 * Math.PI, r = size + 0.55 + row * 0.45;
        this.lights.add([at[0] + Math.cos(a) * r, at[1] - 0.2 - row * 0.25, at[2] + Math.sin(a) * r], c.state === "ok" || c.state === "pending" ? 1 : 1.9, h.stale ? stateColor(h) : checkColor[c.state]!, (c.state === "ok" || c.state === "pending" ? 0.7 : 1) * rest);
      });
    }
    for (const p of plugs) this.lights.add(p.at, 1.7, p.color);
    for (const s of all) s.end();
  }

  /** Faint circles around those that stand together. */
  ground(discs: { at: Place; radius: number }[], light: number): void {
    this.grounds.begin();
    for (const d of discs) this.grounds.add(d.at, [d.radius, 8, d.radius], [0.12, 0.42, 0.5], light);
    this.grounds.end();
  }

  mark(at: Place | undefined, size: number): void { this.marked = at && { at, size: size + 0.5 }; }

  /** Moves what breathes: rings around trouble, and the marker around what is selected. */
  frame(seconds: number): void {
    this.rings.begin();
    for (const w of this.warned) { const t = 1 + 0.12 * Math.sin(seconds * 2.4); this.rings.add(w.at, [w.size * t, 1, w.size * t], w.color); }
    this.rings.end();
    this.marker.begin();
    if (this.marked) this.marker.add([this.marked.at[0], this.marked.at[1] - this.marked.size * 0.5, this.marked.at[2]], [this.marked.size, 1, this.marked.size], [0.85, 1, 1]);
    this.marker.end();
  }
}
