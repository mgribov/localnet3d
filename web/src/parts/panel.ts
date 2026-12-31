/** A panel that floats beside what it is about, or stays where it was pinned. What is in it comes from host-panel.ts and line-panel.ts. */
import { INK } from "../colors.ts";
import type { Stage } from "../space/stage.ts";
import { Board, plate, write } from "./board.ts";
import type { Pen, Region } from "./board.ts";

export const W = 400;
const HEAD = 66;
export interface Act {
  /** opens the panel of a line */ open(line: string): void;
  visit(host: string): void;
  /** only what this host talks to, or everything again */ only(host: string | undefined): void;
  filter(f: { protocol?: string; port?: number }): void;
  copy(text: string): void;
  /** somebody recognizes a new device. Not in a recording. */ know?(host: string): void;
}
export interface Content {
  title: string; sub: string; ink: string;
  /** when this changes, it is drawn again */
  look: unknown;
  draw(g: Pen, top: number, hover: { x: number; y: number } | undefined): { end: number; regions: Region[] };
}
export interface Subject { type: "host" | "line"; id: string }

export class Panel {
  readonly board: Board;
  /** changes when a host turns out to be another one */
  subject: Subject;
  pinned = false;
  links: { title: string; url: string }[] = [];
  private stage: Stage;
  private scroll = 0;
  private full = 0;
  private look = "";
  private hover: { x: number; y: number } | undefined;
  constructor(stage: Stage, subject: Subject, layer: number) { this.stage = stage; this.subject = subject; this.board = new Board(stage, `panel ${layer}`, layer); }

  /** what the playback bar takes at the bottom */
  static below = 0;
  dispose(): void { this.board.dispose(); }
  wheel(by: number): void { this.scroll = Math.max(0, Math.min(this.full - this.board.h + 16, this.scroll + by)); this.look = ""; }
  /** The pointer is here now, in pixels of the screen. True if that changes the panel. */
  point(x: number, y: number): boolean {
    const was = this.hover, inside = this.board.covers(x, y);
    this.hover = inside ? { x: x - this.board.x, y: y - this.board.y } : undefined;
    return !!was || inside;
  }
  /** Whether a place on the panel is its head, by which it can be dragged. */
  isHead(y: number): boolean { return y - this.board.y < HEAD - 12; }
  drag(dx: number, dy: number): void {
    this.pinned = true;
    this.board.move(Math.max(40 - W, Math.min(this.stage.width() - 40, this.board.x + dx)), Math.max(0, Math.min(this.stage.height() - 40, this.board.y + dy)));
  }

  update(c: Content, pin: () => void, close: () => void): void {
    const high = this.stage.height() - 110 - Panel.below, look = JSON.stringify([c.look, c.title, c.sub, this.links, high, this.scroll, this.pinned, this.hover]);
    if (look === this.look) return;
    this.look = look;
    const draw = (g: Pen, top: number): { end: number; regions: Region[] } => {
      const { end, regions } = c.draw(g, top + HEAD - 6, this.hover);
      let y = end, x = 18;
      if (this.links.length) y += 24;
      for (const l of this.links) {
        const text = `Open in ${l.title}`, wide = write(g, text, x, y, { color: INK.cyan });
        g.fillRect(x, y + 3, wide, 1);
        regions.push({ x: x - 4, y: y - 18, w: wide + 8, h: 28, act: () => void window.open(l.url, "_blank", "noopener") });
        x += wide + 24;
      }
      return { end: y + 20 - top, regions };
    };
    this.full = draw(document.createElement("canvas").getContext("2d")!, 0).end;
    const h = Math.min(high, this.full);
    this.scroll = Math.max(0, Math.min(this.scroll, this.full - h + (this.full > h ? 16 : 0)));
    this.board.paint(W, h, (g) => {
      plate(g, W, h, c.ink);
      g.save();
      g.beginPath(); g.rect(2, HEAD - 4, W - 4, h - HEAD + 2); g.clip();
      const { regions } = draw(g, -this.scroll);
      g.restore();
      write(g, c.title, 18, 34, { size: 21, weight: 600, color: c.ink, wide: W - 120 });
      write(g, c.sub, 18, 58, { color: c.ink, wide: W - 36 });
      write(g, "✕", W - 26, 32, { size: 17, color: INK.dim });
      write(g, this.pinned ? "unpin" : "pin", W - 40, 31, { size: 14, color: this.pinned ? INK.cyan : INK.dim, align: "right" });
      if (this.full > h) { const room = h - HEAD, bar = (room * h) / this.full; g.fillStyle = INK.line; g.fillRect(W - 6, HEAD + (this.scroll / (this.full - h + 16)) * (room - bar), 3, bar); }
      return [{ x: W - 34, y: 8, w: 32, h: 34, act: close }, { x: W - 84, y: 8, w: 48, h: 34, act: pin }, ...regions.filter((r) => r.y + r.h > HEAD && r.y < h)];
    });
  }

  /** Beside its thing on screen, always fully visible, and clear of pinned panels where there is room. `left` is what the board on the left takes. */
  follow(x: number, y: number, inView: boolean, left: number, pinned: { board: Board }[]): void {
    if (!this.board.visible || this.pinned) return;
    const w = this.stage.width(), h = this.stage.height() - Panel.below, least = Math.min(left + 14, w - W - 14), fit = (v: number) => Math.max(least, Math.min(w - W - 14, v));
    const top = Math.max(88, Math.min(h - this.board.h - 14, (inView ? y : h / 2) - this.board.h / 2));
    const covered = (at: number) => pinned.reduce((n, { board: b }) => n + Math.max(0, Math.min(at + W, b.x + b.w) - Math.max(at, b.x)) * Math.max(0, Math.min(top + this.board.h, b.y + b.h) - Math.max(top, b.y)), 0);
    const sides = (inView ? [x + 130 + W < w ? x + 130 : x - 130 - W, x - 130 - W, w] : [w, least]).map(fit);
    this.board.move(sides.reduce((best, s) => (covered(s) < covered(best) - 500 ? s : best)), top);
  }
}
