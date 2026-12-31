/** The way out: one large ring above the horizon, for everything on the internet. */
import { CreateTorus } from "@babylonjs/core/Meshes/Builders/torusBuilder.js";
import { Color3 } from "@babylonjs/core/Maths/math.color.js";
import type { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial.js";
import type { Rgb } from "../colors.ts";
import type { Mesh } from "@babylonjs/core/Meshes/mesh.js";
import type { Scene as Space } from "@babylonjs/core/scene.js";
import type { Place } from "../../../engine/src/layout.ts";
import { SPACE, glowing } from "./stage.ts";

/** High enough to be clear of every host, which float near the ground. */
export const GATE_AT: Place = [0, 19, 46], GATE_SIZE = 6.5;

export class Gate {
  private rings: Mesh[];
  constructor(space: Space) {
    this.rings = [[GATE_SIZE * 2, 0.3, 1], [GATE_SIZE * 1.72, 0.1, 0.5]].map(([diameter, thickness, alpha], i) => {
      const m = CreateTorus(`gate ${i}`, { diameter: diameter!, thickness: thickness!, tessellation: 64 }, space), look = glowing(`gate ${i}`, space, alpha);
      look.emissiveColor = new Color3(0.18, 0.75, 0.85);
      m.material = look;
      m.position.set(...GATE_AT);
      m.rotation.x = Math.PI / 2; // upright, open towards the hosts
      m.isPickable = false;
      m.layerMask = SPACE;
      m.setEnabled(false);
      return m;
    });
  }
  show(on: boolean, [r, g, b]: Rgb): void { for (const ring of this.rings) { ring.setEnabled(on); (ring.material as StandardMaterial).emissiveColor.set(r * 0.85, g * 0.85, b * 0.85); } }
}
