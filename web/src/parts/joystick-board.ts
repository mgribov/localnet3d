/** The joystick: what its buttons do, what it reports right now, and which way round it is. */
import { INK } from "../colors.ts";
import { BUTTONS } from "../joystick.ts";
import type { Flips, Pad } from "../joystick.ts";
import type { Stage } from "../space/stage.ts";
import { Board, plate, write } from "./board.ts";

const W = 560, H = 546, CROSS = 44;
export class JoystickBoard {
  readonly board: Board;
  readonly cross: Board;
  private stage: Stage;
  private look = "";
  constructor(stage: Stage) { this.stage = stage; this.board = new Board(stage, "joystick", 88); this.cross = new Board(stage, "cross", 1); }

  toggle(): void { if (this.board.visible) this.board.hide(); else { this.look = ""; this.show(undefined, { pitch: false, lever: false }, () => {}); } }
  /** Follows the stick while it is open. */
  show(pad: Pad | undefined, flips: Flips, flip: (what: keyof Flips) => void): void {
    const look = JSON.stringify([pad?.id, pad?.axes.map((a) => a.toFixed(2)), pad?.buttons.map((b) => b.pressed), flips, this.stage.width(), this.stage.height()]);
    if (look === this.look) return;
    this.look = look;
    this.board.paint(W, H, (g) => {
      plate(g, W, H, INK.cyan);
      write(g, "Joystick", 24, 38, { size: 21, weight: 600, color: INK.cyan });
      write(g, pad ? pad.id.replace(/\s*\(.*$/, "") || "a joystick" : "getGamepads" in navigator ? "Press any button on it, so that the browser shows it to this page" : "This browser gives no joystick to a page without https", 130, 38, { size: 14, color: pad ? INK.text : INK.amber, wide: W - 150 });
      BUTTONS.forEach(([n, , what], i) => {
        const y = 76 + i * 27, on = pad?.buttons[n - 1]?.pressed;
        if (on) { g.fillStyle = "rgba(46, 230, 255, 0.2)"; g.fillRect(16, y - 18, W - 32, 25); }
        write(g, n === 1 ? "1, trigger" : `${n}`, 24, y, { weight: 600, color: on ? INK.cyan : INK.text }); write(g, what, 120, y, { color: on ? INK.text : INK.dim, wide: W - 140 });
      });
      ["Stick, sideways", "Stick, back and forth", "Lever"].forEach((name, i) => {
        const y = 392 + i * 26, v = pad?.axes[i];
        write(g, name, 24, y, { color: INK.dim }); g.strokeStyle = INK.line; g.lineWidth = 1; g.strokeRect(190.5, y - 12.5, 200, 14);
        if (v !== undefined) { g.fillStyle = INK.cyan; g.fillRect(190 + 100 + Math.max(-1, Math.min(1, v)) * 97 - 2, y - 11, 5, 11); }
        write(g, v === undefined ? "not there" : v.toFixed(2), 404, y, { size: 13, color: INK.dim });
      });
      const box = (x: number, y: number, on: boolean, text: string) => { g.strokeStyle = INK.cyan; g.lineWidth = 1.5; g.strokeRect(x, y - 12, 13, 13); if (on) { g.fillStyle = INK.cyan; g.fillRect(x + 3, y - 9, 7, 7); } write(g, text, x + 21, y, { size: 14 }); };
      box(24, 486, flips.pitch, "pull back to look down"); box(270, 486, flips.lever, "lever the other way round");
      write(g, "W A S D Q E thrust as always. Shift boosts, X brakes.", 24, 520, { size: 13, color: INK.dim, wide: W - 48 });
      write(g, "✕", W - 32, 34, { color: INK.dim });
      return [{ x: 16, y: 468, w: 230, h: 28, act: () => flip("pitch") }, { x: 262, y: 468, w: 230, h: 28, act: () => flip("lever") }, { x: W - 44, y: 12, w: 34, h: 32, act: () => this.board.hide() }];
    });
    this.board.move(Math.max(0, (this.stage.width() - W) / 2), Math.max(8, (this.stage.height() - H) / 2));
  }
  /** What the stick points at is in the middle of the view. */
  aim(on: boolean, hit: boolean): void {
    if (!on) { if (this.cross.visible) this.cross.hide(); return; }
    const w = this.stage.width(), h = this.stage.height();
    if (!this.cross.visible || this.hit !== hit) this.cross.paint(CROSS, CROSS, (g) => {
      const m = CROSS / 2; g.strokeStyle = hit ? "#ffffff" : INK.cyan; g.lineWidth = hit ? 2.5 : 1.5; g.beginPath();
      for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) { g.moveTo(m + x * 8, m + y * 8); g.lineTo(m + x * 18, m + y * 18); }
      g.stroke();
    });
    this.hit = hit;
    const x = Math.round((w - CROSS) / 2), y = Math.round((h - CROSS) / 2);
    if (this.cross.x !== x || this.cross.y !== y) this.cross.move(x, y);
  }
  private hit = false;
}
