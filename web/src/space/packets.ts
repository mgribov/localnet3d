/** Single packets on their way: every one is real, with its size and direction. */
import { Mesh } from "@babylonjs/core/Meshes/mesh.js";
import type { Place } from "../../../engine/src/layout.ts";
import type { Rgb } from "../colors.ts";
import { body } from "./shapes.ts";
import { SPACE, glowing } from "./stage.ts";
import type { Stage } from "./stage.ts";

const MOST = 2500;
export class PacketSwarm {
  private mesh: Mesh;
  private places = new Float32Array(MOST * 16);
  private colors = new Float32Array(MOST * 4);
  private n = 0;
  constructor(stage: Stage) {
    this.mesh = new Mesh("packets", stage.scene);
    body({ points: [[1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, 0, -1], [0, 1, 0], [0, -1, 0]], faces: [[0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4], [1, 0, 5], [2, 1, 5], [3, 2, 5], [0, 3, 5]], size: 1 }).applyToMesh(this.mesh);
    this.mesh.material = glowing("packets", stage.scene);
    this.mesh.isPickable = false;
    this.mesh.alwaysSelectAsActiveMesh = true;
    this.mesh.layerMask = SPACE;
    this.mesh.thinInstanceSetBuffer("matrix", this.places, 16, false);
    this.mesh.thinInstanceSetBuffer("color", this.colors, 4, false);
    this.mesh.setEnabled(false);
  }
  get count(): number { return this.n; }
  begin(): void { this.n = 0; }
  add([x, y, z]: Place, bytes: number, [r, g, b]: Rgb): void {
    if (this.n >= MOST) return;
    const s = 0.1 + 0.2 * Math.min(1, bytes / 1500), i = this.n++ * 16, c = i / 4;
    this.places.set([s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, x, y, z, 1], i);
    this.colors.set([0.35 + r * 0.65, 0.35 + g * 0.65, 0.35 + b * 0.65, 1], c);
  }
  end(): void {
    this.mesh.setEnabled(this.n > 0);
    if (!this.n) return;
    this.mesh.thinInstanceCount = this.n;
    this.mesh.thinInstanceBufferUpdated("matrix");
    this.mesh.thinInstanceBufferUpdated("color");
  }
}
