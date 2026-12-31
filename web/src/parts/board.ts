/** A flat board in the space that text is drawn on. On a screen its size is in pixels, so text is sharp. */
import { Texture } from "@babylonjs/core/Materials/Textures/texture.js";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture.js";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial.js";
import { Color3 } from "@babylonjs/core/Maths/math.color.js";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder.js";
import type { Mesh } from "@babylonjs/core/Meshes/mesh.js";
import { INK } from "../colors.ts";
import { BOARDS } from "../space/stage.ts";
import type { Stage } from "../space/stage.ts";

export interface Region { x: number; y: number; w: number; h: number; tip?: string; act(at: { x: number; y: number }): void }
export type Pen = CanvasRenderingContext2D;

export class Board {
  /** top left corner, in pixels */
  x = 0;
  y = 0;
  w = 0;
  h = 0;
  regions: Region[] = [];
  private mesh: Mesh;
  private texture: DynamicTexture | undefined;
  private material: StandardMaterial;
  private stage: Stage;
  private name: string;
  private real = 0;

  constructor(stage: Stage, name: string, layer = 0) {
    this.stage = stage;
    this.name = name;
    this.mesh = CreatePlane(name, { size: 1 }, stage.scene);
    this.mesh.layerMask = BOARDS;
    this.mesh.isPickable = false;
    this.mesh.alphaIndex = layer;
    this.mesh.alwaysSelectAsActiveMesh = true;
    this.material = new StandardMaterial(name, stage.scene);
    this.material.disableLighting = true;
    this.material.emissiveColor = Color3.White();
    this.material.backFaceCulling = false;
    this.material.disableDepthWrite = true;
    this.material.fogEnabled = false;
    this.material.useAlphaFromDiffuseTexture = true;
    this.mesh.material = this.material;
    this.hide();
  }

  get visible(): boolean { return this.mesh.isEnabled(); }
  dispose(): void { this.texture?.dispose(); this.material.dispose(); this.mesh.dispose(); }
  hide(): void { this.mesh.setEnabled(false); this.regions = []; }

  /** Draws the board anew. `draw` gets a pen that counts in pixels, and gives back the areas that can be clicked. */
  paint(w: number, h: number, draw: (g: Pen) => Region[] | void): void {
    const real = Math.min(window.devicePixelRatio || 1, 2);
    w = Math.max(1, Math.round(w));
    h = Math.max(1, Math.round(h));
    if (!this.texture || w !== this.w || h !== this.h || real !== this.real) {
      this.texture?.dispose();
      this.texture = new DynamicTexture(this.name, { width: Math.round(w * real), height: Math.round(h * real) }, this.stage.scene, false, Texture.BILINEAR_SAMPLINGMODE);
      this.texture.hasAlpha = true;
      this.material.diffuseTexture = this.texture;
      Object.assign(this, { w, h, real });
    }
    const g = this.texture.getContext() as Pen;
    g.setTransform(real, 0, 0, real, 0, 0);
    g.clearRect(0, 0, w, h);
    this.regions = draw(g) ?? [];
    this.texture.update(true);
    this.mesh.setEnabled(true);
    this.move(this.x, this.y);
  }

  move(x: number, y: number): void {
    this.x = Math.round(x);
    this.y = Math.round(y);
    this.mesh.scaling.set(this.w, this.h, 1);
    this.mesh.position.set(this.x + this.w / 2, this.stage.height() - this.y - this.h / 2, 0);
  }

  covers(x: number, y: number): boolean { return this.visible && x >= this.x && y >= this.y && x < this.x + this.w && y < this.y + this.h; }
  region(x: number, y: number): Region | undefined { return this.visible ? this.regions.find((r) => x - this.x >= r.x && y - this.y >= r.y && x - this.x < r.x + r.w && y - this.y < r.y + r.h) : undefined; }
}

export const FONT = (size: number, weight = 400) => `${weight} ${size}px system-ui, "Segoe UI", sans-serif`;
/** A dark plate with a thin edge and one cut corner. */
export function plate(g: Pen, w: number, h: number, edge: string = INK.line): void {
  const c = 12;
  g.beginPath();
  g.moveTo(1, 1); g.lineTo(w - c, 1); g.lineTo(w - 1, c); g.lineTo(w - 1, h - 1); g.lineTo(c, h - 1); g.lineTo(1, h - c);
  g.closePath();
  g.fillStyle = INK.back;
  g.fill();
  g.strokeStyle = edge;
  g.lineWidth = 1.5;
  g.stroke();
}
export function write(g: Pen, text: string, x: number, y: number, { size = 15, color = INK.text as string, weight = 400, wide = Infinity, align = "left" as CanvasTextAlign } = {}): number {
  g.font = FONT(size, weight);
  g.fillStyle = color;
  g.textAlign = align;
  g.textBaseline = "alphabetic";
  while (g.measureText(text).width > wide && text.length > 2) text = `${text.replace(/…$/, "").slice(0, -1)}…`;
  g.fillText(text, x, y);
  return g.measureText(text).width;
}
/** Breaks a text into lines of a certain width. */
export function wrap(g: Pen, text: string, wide: number, size = 15): string[] {
  g.font = FONT(size);
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (line && g.measureText(next).width > wide) { lines.push(line); line = word; } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}
