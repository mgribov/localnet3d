import type { Host } from "../../../engine/src/picture.ts";
import { INK, stateInk } from "../colors.ts";
import { find } from "../find.ts";
import type { Stage } from "../space/stage.ts";
import { Board, plate, write } from "./board.ts";

/** Something else that can be done with the text, such as a filter. */
export interface Offer { text: string; act(): void }
const W = 460;
export class Search {
  readonly board: Board;
  open = false;
  private text = "";
  private at = 0;
  private stage: Stage;
  private hosts: () => Host[];
  private go: (h: Host) => void;
  private offers: (text: string) => Offer[];
  constructor(stage: Stage, hosts: () => Host[], go: (h: Host) => void, offers: (text: string) => Offer[]) { this.stage = stage; this.hosts = hosts; this.go = go; this.offers = offers; this.board = new Board(stage, "search", 80); }

  start(): void { this.open = true; this.text = ""; this.at = 0; this.paint(); }
  stop(): void { this.open = false; this.board.hide(); }

  private list(): { label: string; color: string; note: string; act(): void }[] {
    return [...find(this.hosts(), this.text).map((h) => ({ label: h.label, color: stateInk(h), note: h.private ? "" : h.addresses[0] ?? "", act: () => this.go(h) })),
      ...this.offers(this.text).map((o) => ({ label: o.text, color: INK.text as string, note: "filter", act: o.act }))];
  }

  /** True if the key was meant for the search. */
  key(e: KeyboardEvent): boolean {
    if (!this.open) return false;
    const list = this.list();
    if (e.key === "Escape") this.stop();
    else if (e.key === "Enter") { const x = list[this.at]; this.stop(); x?.act(); }
    else if (e.key === "ArrowDown") this.at = Math.min(this.at + 1, Math.max(0, list.length - 1));
    else if (e.key === "ArrowUp") this.at = Math.max(0, this.at - 1);
    else if (e.key === "Backspace") { this.text = this.text.slice(0, -1); this.at = 0; }
    else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) { this.text = (this.text + e.key).slice(0, 60); this.at = 0; }
    else return false;
    if (this.open) this.paint();
    return true;
  }

  private paint(): void {
    const list = this.list(), h = 52 + Math.max(1, list.length) * 30 + 10;
    this.board.paint(W, h, (g) => {
      plate(g, W, h, INK.cyan);
      if (this.text) { const end = write(g, this.text, 18, 33, { size: 19, wide: W - 60 }); g.fillStyle = INK.cyan; g.fillRect(20 + end, 17, 2, 20); }
      else write(g, "Name, address, port or protocol", 18, 33, { size: 19, color: INK.dim });
      if (!list.length) write(g, this.text ? "Nothing found" : "Type to search, Enter to fly there", 18, 74, { color: INK.dim });
      return list.map((x, i) => {
        const y = 50 + i * 30;
        if (i === this.at) { g.fillStyle = "rgba(46, 230, 255, 0.14)"; g.fillRect(8, y, W - 16, 28); }
        write(g, x.label, 18, y + 20, { color: x.color, weight: 600, wide: 240 });
        write(g, x.note, W - 18, y + 20, { color: INK.dim, align: "right", wide: 180 });
        return { x: 8, y, w: W - 16, h: 28, act: () => { this.stop(); x.act(); } };
      });
    });
    this.board.move((this.stage.width() - W) / 2, Math.max(90, this.stage.height() * 0.2));
  }
}
