/** The strip at the top: is anything wrong? */
import type { Scene } from "../../../engine/src/scene.ts";
import { INK, troubleInk } from "../colors.ts";
import type { Stage } from "../space/stage.ts";
import { ago, countTroubles, quiet } from "../words.ts";
import { Board, FONT, plate, write } from "./board.ts";

export class Strip {
  readonly board: Board;
  private stage: Stage;
  private look = "";
  constructor(stage: Stage) { this.stage = stage; this.board = new Board(stage, "strip", 5); }

  /** `current` is the trouble that was last flown to. */
  update(scene: Scene, connected: boolean, current: string | undefined, next: () => void, /** in playback: the recorded time */ recorded?: string): void {
    const counts = countTroubles(scene.troubles), now = scene.troubles.find((t) => t.id === current) ?? scene.troubles[0];
    const late = scene.layers.filter((l) => l.behind).map((l) => `${l.title} runs ${ago(l.behind)} behind`);
    const calm = quiet(scene);
    const parts = recorded !== undefined ? [{ text: `PLAYBACK  ${recorded}`, color: INK.amber as string }] : !connected ? [{ text: "Connection lost, this picture is old", color: INK.amber as string }]
      : counts.length ? counts.map((c) => ({ text: c.text, color: troubleInk[c.type] })) : [{ text: calm.text, color: (calm.calm ? INK.cyan : INK.dim) as string }];
    const line = recorded !== undefined ? now ? now.text : connected ? "" : "The live connection is lost" : !connected ? "" : now ? now.text : late.join(", "), wide = this.stage.width(), trouble = counts.length > 0 && recorded === undefined, look = JSON.stringify([parts, line, wide, this.stage.height(), connected]);
    if (look === this.look) return;
    this.look = look;

    const w = Math.min(wide - 24, 760), h = line ? 66 : 40;
    this.board.paint(w, h, (g) => {
      plate(g, w, h, recorded !== undefined ? INK.amber : connected && counts[0] ? troubleInk[counts[0].type] : INK.line);
      g.font = FONT(17, 600);
      const gap = 22, total = parts.reduce((n, p) => n + g.measureText(p.text).width, 0) + gap * (parts.length - 1);
      let x = (w - total) / 2;
      for (const p of parts) x += write(g, p.text, x, 26, { size: 17, weight: 600, color: p.color }) + gap;
      if (trouble && connected) write(g, "N: next", w - 14, 26, { size: 14, color: INK.dim, align: "right" });
      if (line) write(g, line, w / 2, 51, { size: 15, color: INK.text, align: "center", wide: w - 32 });
      return trouble ? [{ x: 0, y: 0, w, h, act: next }] : [];
    });
    this.board.move((wide - w) / 2, 12);
  }
}
