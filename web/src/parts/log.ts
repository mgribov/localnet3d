/** The event log: what happened while I was away? Folded away on the right until it is asked for. */
import type { Happening } from "../../../engine/src/watch.ts";
import { INK, troubleInk } from "../colors.ts";
import type { Stage } from "../space/stage.ts";
import { Board, plate, wrap, write } from "./board.ts";
import type { Region } from "./board.ts";

const W = 350, TOP = 90, DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const two = (n: number) => String(n).padStart(2, "0"), dayOf = (d: Date) => `${d.getFullYear()} ${d.getMonth()} ${d.getDate()}`;
export const inkOf = (e: Pick<Happening, "type">) => (e.type === "gone" ? INK.dim : troubleInk[e.type]);

export class Log {
  readonly board: Board;
  open = false;
  private stage: Stage;
  private look = "";
  private scroll = 0;
  private most = 0;
  constructor(stage: Stage) { this.stage = stage; this.board = new Board(stage, "log", 4); }
  wheel(by: number): void { this.scroll = Math.max(0, Math.min(this.most, this.scroll + by)); }
  get width(): number { return this.open ? W + 14 : 0; }

  /** `since` is the last visit: what came after it is marked. In a recording, `at` is the moment shown, and times are precise. */
  update(events: Happening[], since: number, at: number | undefined, now: number, go: (e: Happening) => void, fold: () => void): void {
    const fresh = at === undefined ? events.filter((e) => e.at > since).length : 0, high = this.stage.height(), look = JSON.stringify([events.length, events.at(-1)?.at, events[0]?.at, since, at !== undefined && Math.floor(at / 1000), dayOf(new Date(now)), high, this.stage.width(), this.open, this.scroll]);
    if (look === this.look) return;
    this.look = look;
    if (this.stage.width() < 700) return this.board.hide();
    if (!this.open) {
      const text = `‹  Events${fresh ? `, ${fresh > 99 ? "99+" : fresh} new` : at !== undefined && events.length ? `, ${events.length}` : ""}`;
      this.board.paint(150, 32, (g) => { plate(g, 150, 32, fresh ? INK.cyan : INK.line); write(g, text, 12, 21, { color: fresh ? INK.cyan : INK.dim }); return [{ x: 0, y: 0, w: 150, h: 32, act: fold }]; });
      return this.board.move(this.stage.width() - 164, TOP);
    }
    const room = high - TOP - 210 - 28 - (at === undefined ? 0 : 0), list = [...events].reverse(), today = dayOf(new Date(now)), yesterday = dayOf(new Date(now - 86_400_000));
    const draw = (g: CanvasRenderingContext2D): { h: number; regions: Region[] } => {
      const regions: Region[] = [];
      let y = 6, day = "", marked = false;
      if (!list.length) { y += 24; write(g, at === undefined ? "Nothing has happened yet." : "Nothing unusual in this recording.", 14, y, { size: 14, color: INK.dim }); }
      for (const e of list) {
        const d = new Date(e.at), own = dayOf(d);
        if (at === undefined && since && !marked && e.at <= since) { marked = true; if (e !== list[0]) { y += 12; g.fillStyle = INK.cyan; g.fillRect(14, y, W - 28, 1); y += 17; write(g, "seen on your last visit", W / 2, y, { size: 12, color: INK.dim, align: "center" }); } }
        if (own !== day) { day = own; y += 26; write(g, own === today ? "Today" : own === yesterday ? "Yesterday" : `${DAYS[d.getDay()]}, ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`, 14, y, { size: 13, color: INK.dim }); }
        const lines = wrap(g, `${e.over ? "over: " : ""}${e.text}`, W - 100, 14).slice(0, 4), top = y, later = at !== undefined && e.at > at;
        if (at === undefined && e.at > since) { g.fillStyle = INK.cyan; g.fillRect(5, y + 7, 2, lines.length * 18 + 2); }
        y += 21;
        write(g, `${two(d.getHours())}:${two(d.getMinutes())}${at === undefined ? "" : `:${two(d.getSeconds())}`}`, 14, y, { size: 13, color: INK.dim });
        g.fillStyle = inkOf(e); g.globalAlpha = e.over || later ? 0.4 : 1;
        g.beginPath(); g.arc(at === undefined ? 62 : 78, y - 5, 4, 0, 7); g.fill(); g.globalAlpha = 1;
        lines.forEach((l, i) => { if (i) y += 18; write(g, l, at === undefined ? 74 : 90, y, { size: 14, color: e.over || later ? INK.dim : INK.text, wide: W - 100 }); });
        if (e.host || e.line || at !== undefined) regions.push({ x: 8, y: top + 5, w: W - 16, h: y - top + 2, act: () => go(e) });
        y += 3;
      }
      return { h: y + 14, regions };
    };
    const full = draw(document.createElement("canvas").getContext("2d")!).h, h = Math.max(60, Math.min(room, full + 36));
    this.most = Math.max(0, full - (h - 36));
    this.scroll = Math.min(this.scroll, this.most);
    this.board.paint(W, h, (g) => {
      plate(g, W, h, fresh ? INK.cyan : INK.line);
      write(g, "Events", 14, 24, { weight: 600, color: INK.cyan });
      write(g, "›", W - 22, 24, { size: 17, color: INK.dim });
      g.save(); g.beginPath(); g.rect(2, 34, W - 4, h - 38); g.clip(); g.translate(0, 32 - this.scroll);
      const { regions } = draw(g);
      g.restore();
      if (this.most) { g.fillStyle = INK.line; g.fillRect(W - 5, 36 + (this.scroll / full) * (h - 42), 3, ((h - 36) / full) * (h - 42)); }
      return [{ x: 0, y: 0, w: W, h: 32, act: fold }, ...regions.map((r) => ({ ...r, y: r.y + 32 - this.scroll })).filter((r) => r.y + r.h > 34 && r.y < h)];
    });
    this.board.move(this.stage.width() - W - 14, TOP);
  }
}
