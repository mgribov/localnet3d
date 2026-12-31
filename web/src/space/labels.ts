/** Names that face the viewer, stay readable at any distance, and give way to each other. */
import { Texture } from "@babylonjs/core/Materials/Textures/texture.js";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture.js";
import { Color4 } from "@babylonjs/core/Maths/math.color.js";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector.js";
import { Sprite } from "@babylonjs/core/Sprites/sprite.js";
import { SpriteManager } from "@babylonjs/core/Sprites/spriteManager.js";
import type { Place } from "../../../engine/src/layout.ts";
import type { Kind } from "../../../engine/src/kinds.ts";
import { icon } from "../icons.ts";
import { SPACE } from "./stage.ts";
import type { Stage } from "./stage.ts";

const CELL = { width: 512, height: 48 }, COLUMNS = 4, ROWS = 84, MOST = COLUMNS * ROWS;
/** height on screen, in pixels */
const HIGH = 22;

export interface Label { id: string; text: string; color: string; at: Place; /** above its host */ lift: number; /** trouble and what is selected come first */ first: boolean; icon?: Kind; /** hidden from further away than this */ within?: number; /** where it is now, for one that travels */ moving?: () => Place }

export class Labels {
  private atlas: DynamicTexture;
  private manager: SpriteManager;
  private cells = new Map<string, { cell: number; look: string; wide: number; sprite: Sprite }>();
  private free = Array.from({ length: MOST }, (_, i) => MOST - 1 - i);
  private labels: Label[] = [];
  private stage: Stage;
  shown = 0;

  constructor(stage: Stage) {
    this.stage = stage;
    this.atlas = new DynamicTexture("labels", { width: CELL.width * COLUMNS, height: CELL.height * ROWS }, stage.scene, true, Texture.TRILINEAR_SAMPLINGMODE);
    this.atlas.hasAlpha = true;
    this.manager = new SpriteManager("labels", "", MOST, CELL, stage.scene);
    this.manager.texture = this.atlas;
    this.manager.isPickable = false;
    this.manager.layerMask = SPACE;
    this.manager.renderingGroupId = 1;
    this.manager.fogEnabled = false;
  }

  update(labels: Label[]): void {
    const wanted = new Set(labels.map((l) => l.id)), g = this.atlas.getContext() as CanvasRenderingContext2D;
    let drawn = false;
    for (const [id, c] of this.cells) if (!wanted.has(id)) { c.sprite.dispose(); this.free.push(c.cell); this.cells.delete(id); }
    // If there are more than fit, those in trouble must not be the ones left out.
    for (const l of [...labels].sort((a, b) => Number(b.first) - Number(a.first))) {
      let c = this.cells.get(l.id);
      if (!c) {
        if (!this.free.length && l.first) { // somebody in trouble needs a place more than a sign does
          const less = labels.find((x) => !x.first && this.cells.has(x.id));
          if (less) { const c = this.cells.get(less.id)!; c.sprite.dispose(); this.free.push(c.cell); this.cells.delete(less.id); }
        }
        const cell = this.free.pop();
        if (cell === undefined) continue;
        const sprite = new Sprite(l.id, this.manager);
        sprite.cellIndex = cell;
        this.cells.set(l.id, (c = { cell, look: "", wide: 0, sprite }));
      }
      const look = `${l.text} ${l.color} ${l.icon ?? ""}`;
      if (c.look === look) continue;
      c.look = look;
      drawn = true;
      const x = (c.cell % COLUMNS) * CELL.width, y = Math.floor(c.cell / COLUMNS) * CELL.height;
      g.clearRect(x, y, CELL.width, CELL.height);
      g.font = "600 32px system-ui, 'Segoe UI', sans-serif";
      g.textAlign = "center";
      g.textBaseline = "middle";
      const left = l.icon ? 42 : 0; // room for the icon
      let text = l.text;
      while (g.measureText(text).width > CELL.width - 16 - left) text = `${text.replace(/…$/, "").slice(0, -1)}…`;
      c.wide = (g.measureText(text).width + left) / CELL.width;
      if (l.icon) icon(g, l.icon, x + (CELL.width - g.measureText(text).width) / 2 - left / 2 + 12, y + CELL.height / 2, 30, l.color);
      g.lineWidth = 7;
      g.strokeStyle = "rgba(2, 8, 13, 0.95)";
      g.strokeText(text, x + CELL.width / 2 + left / 2, y + CELL.height / 2);
      g.fillStyle = l.color;
      g.fillText(text, x + CELL.width / 2 + left / 2, y + CELL.height / 2);
    }
    if (drawn) this.atlas.update(false); // sprites count their cells from the top
    this.labels = labels.filter((l) => this.cells.has(l.id));
  }

  /** Sizes them for their distance, and hides those that would cover a more important or nearer one. */
  frame(): void {
    const { camera, scene, height, width } = this.stage, eye = camera.globalPosition, view = scene.getTransformMatrix(), h = height(), w = width();
    const perPixel = (2 * Math.tan(camera.fov / 2)) / h, taken: [number, number, number, number][] = [];
    const list = this.labels.map((l) => {
      const p = l.moving?.() ?? l.at, at = new Vector3(p[0], p[1] + l.lift, p[2]);
      return { l, at, far: Vector3.Distance(at, eye) };
    }).sort((a, b) => Number(b.l.first) - Number(a.l.first) || a.far - b.far);
    this.shown = 0;
    const port = camera.viewport.toGlobal(w, h);
    for (const { l, at, far } of list) {
      const c = this.cells.get(l.id)!, s = c.sprite, on = Vector3.Project(at, Matrix.IdentityReadOnly, view, port);
      const wide = (HIGH / CELL.height) * CELL.width * c.wide, box: [number, number, number, number] = [on.x - wide / 2 - 4, on.y - HIGH / 2, on.x + wide / 2 + 4, on.y + HIGH / 2];
      s.isVisible = on.z > 0 && on.z < 1 && box[2] > 0 && box[0] < w && box[3] > 0 && box[1] < h && (l.first || far < (l.within ?? 170))
        && !taken.some((t) => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1]);
      if (!s.isVisible) continue;
      this.shown++;
      taken.push(box);
      s.position = at;
      s.height = HIGH * perPixel * far;
      s.width = s.height * (CELL.width / CELL.height);
      s.color = new Color4(1, 1, 1, l.first ? 1 : Math.min(1, Math.max(0.35, 1.5 - far / 120)));
    }
  }
}
