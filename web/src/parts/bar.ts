/** The playback bar: when am I? */
import { INK } from "../colors.ts";
import { inkOf } from "./log.ts";
import type { Playback } from "../playback/playback.ts";
import type { Stage } from "../space/stage.ts";
import { Board, plate, wrap, write } from "./board.ts";
import type { Region } from "./board.ts";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], two = (n: number) => String(n).padStart(2, "0");
export function clockText(ms: number, fine = true): string { const d = new Date(ms); return `${DAYS[d.getDay()]} ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}${fine ? `.${String(Math.floor(((ms % 1000) + 1000) % 1000)).padStart(3, "0")}` : ""}`; }
export function lengthText(ms: number): string { const s = Math.max(0, Math.round(ms / 1000)), h = Math.floor(s / 3600); return `${h ? `${h}:` : ""}${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`; }

export interface Buttons { toggle(): void; start(): void; packet(by: 1 | -1): void; speed(by: 1 | -1): void; live(): void }
const H = 104, LINE = { x: 18, y: 58, h: 26 };

export class Bar {
  readonly board: Board;
  /** what the bar takes of the height */
  static readonly height = H + 10;
  private stage: Stage;
  private look = "";
  constructor(stage: Stage) { this.stage = stage; this.board = new Board(stage, "bar", 6); }

  hide(): void { this.board.hide(); this.look = ""; }
  private put(w: number, h: number): void {
    const map = this.stage.width() < 1000 && this.stage.width() >= 700; // there the small map needs the corner
    this.board.move((this.stage.width() - w) / 2, this.stage.height() - h - 10 - (map ? 224 : 0));
  }

  /** Something went wrong with a file. */
  say(text: string, close: () => void): void {
    const w = Math.min(620, this.stage.width() - 24);
    this.look = "";
    let h = 0;
    this.board.paint(w, 200, (g) => { h = 44 + wrap(g, text, w - 60).length * 21; });
    this.board.paint(w, h, (g) => {
      plate(g, w, h, INK.amber);
      wrap(g, text, w - 60).forEach((l, i) => write(g, l, 18, 34 + i * 21));
      write(g, "✕", w - 26, 30, { size: 17, color: INK.dim });
      return [{ x: 0, y: 0, w, h, act: close }];
    });
    this.put(w, h);
  }

  update(p: Playback, b: Buttons): void {
    const { player: c, progress: m } = p, screen = this.stage.width(), w = screen < 1000 ? screen - 24 : Math.min(1000, screen - 480);
    const look = JSON.stringify([Math.floor(c.t), c.playing, c.speed, m?.read, m?.done, p.events.length, w, this.stage.height()]);
    if (look === this.look) return;
    this.look = look;
    this.board.paint(w, H, (g) => {
      const regions: Region[] = [], button = (text: string, x: number, act: () => void, color: string = INK.text, weight = 400) => { const wide = write(g, text, x, 40, { color, weight }); regions.push({ x: x - 7, y: 20, w: wide + 14, h: 28, act }); return x + wide + 20; };
      plate(g, w, H, INK.amber);
      if (!m) { write(g, `Reading ${p.name} ...`, 18, 40); button("stop", w - 60, b.live, INK.cyan); return regions; }
      let x = button("|◀", 18, b.start);
      x = button("◀|", x, () => b.packet(-1));
      x = button(c.playing ? "PAUSE" : "PLAY", x, b.toggle, INK.amber, 600);
      x = Math.max(x, 158);
      x = button("|▶", x, () => b.packet(1)) + 8;
      x = button("−", x, () => b.speed(-1));
      write(g, `${c.speed}x`, x + 12, 40, { align: "center" });
      x = button("+", x + 40, () => b.speed(1));
      write(g, "back to live", w - 18, 40, { color: INK.cyan, align: "right" });
      regions.push({ x: w - 110, y: 20, w: 100, h: 28, act: b.live });
      const note = m.done ? m.note ?? p.name : `${p.name}, ${Math.floor((m.read / Math.max(1, m.total)) * 100)}% read`;
      if (w - 130 - x > 60) write(g, note, x + 8, 40, { size: 14, color: m.note ? INK.amber : INK.dim, wide: w - 130 - x });

      const { y, h } = LINE, wide = w - 2 * LINE.x, most = Math.max(1, ...m.histogram), n = m.histogram.length, at = c.end > c.begin ? (c.t - c.begin) / (c.end - c.begin) : 0;
      g.fillStyle = INK.line; g.fillRect(LINE.x, y + h, wide, 1);
      m.histogram.forEach((v, i) => { if (!v) return; const high = Math.max(1, Math.sqrt(v / most) * h); g.fillStyle = i / n < at ? INK.amber : INK.dim; g.fillRect(LINE.x + (i / n) * wide, y + h - high, Math.max(1, wide / n - 0.5), high); });
      for (const e of p.events) if (!e.over && c.end > c.begin) { const x = LINE.x + ((e.at - c.begin) / (c.end - c.begin)) * wide; g.fillStyle = inkOf(e); g.beginPath(); g.moveTo(x - 5, y - 9); g.lineTo(x + 5, y - 9); g.lineTo(x, y - 1); g.closePath(); g.fill(); }
      g.fillStyle = "#ffffff"; g.fillRect(LINE.x + at * wide - 1, y - 4, 2, h + 8);
      write(g, lengthText(c.t - c.begin), LINE.x, H - 6, { size: 12, color: INK.dim });
      write(g, `${m.count.toLocaleString("en")} packets`, w / 2, H - 6, { size: 12, color: INK.dim, align: "center" });
      write(g, lengthText(c.end - c.begin), w - LINE.x, H - 6, { size: 12, color: INK.dim, align: "right" });
      return regions;
    });
    this.put(w, H);
  }

  /** Where on the timeline a place on the screen is, from 0 to 1. With `free`, also beside it, for dragging. */
  along(x: number, y: number, free = false): number | undefined {
    if (!this.board.visible || this.board.h !== H) return undefined;
    const px = x - this.board.x - LINE.x, py = y - this.board.y, wide = this.board.w - 2 * LINE.x;
    if (!free && (py < LINE.y - 6 || py > LINE.y + LINE.h + 8 || px < -6 || px > wide + 6)) return undefined;
    return Math.max(0, Math.min(1, px / wide));
  }
}
