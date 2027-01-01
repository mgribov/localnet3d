/** Who else is here. Folded, it is a row of dots; it only shows once there is somebody. */
import type { Person } from "../../../engine/src/people.ts";
import { INK, personInk } from "../colors.ts";
import type { Company } from "../together.ts";
import { isNear } from "../together.ts";
import type { Stage } from "../space/stage.ts";
import { Board, plate, write } from "./board.ts";
import type { Region } from "./board.ts";

const W = 236;
export interface Ways { fly(id: number): void; follow(id: number): void; rename(): void; time(): void; fold(): void }
export class PeopleBoard {
  readonly board: Board;
  open = false;
  private stage: Stage;
  private look = "";
  constructor(stage: Stage) { this.stage = stage; this.board = new Board(stage, "people", 6); }

  /** `shared` is whether the moment of a recording is one for all, if there is one. */
  update(c: Company, following: number | undefined, shared: boolean | undefined, recorded: boolean, ways: Ways): void {
    const others = [...c.others.values()].sort((a, b) => a.id - b.id), note = (p: Person) => (!isNear(p) ? (p.elsewhere === "live" ? "on the network" : p.elsewhere === "bluetooth" ? "at Bluetooth" : recorded ? "in another recording" : "in a recording") : p.state === "away" ? "away" : "");
    if ((!others.length && !c.full) || this.stage.width() < 700) { this.look = ""; return this.board.hide(); }
    const look = JSON.stringify([others.map((o) => [o.id, o.person.name, note(o.person)]), c.you, c.name, c.full, this.open, following, shared, this.stage.width()]);
    if (look === this.look) return;
    this.look = look;
    const text = c.full ? "Too many people" : `${others.length + 1} here`;
    if (!this.open || c.full) {
      this.board.paint(W, 32, (g) => {
        plate(g, W, 32, INK.cyan); const w = write(g, following ? `Following ${c.others.get(following)?.person.name ?? ""}` : text, 12, 21, { color: INK.cyan, wide: W - 40 });
        if (!following) others.slice(0, 8).forEach((o, i) => { g.fillStyle = personInk(o.id); g.globalAlpha = note(o.person) ? 0.4 : 1; g.beginPath(); g.arc(30 + w + i * 15, 16, 5, 0, 7); g.fill(); g.globalAlpha = 1; });
        write(g, "›", W - 20, 21, { size: 17, color: INK.dim });
        return [{ x: 0, y: 0, w: W, h: 32, act: ways.fold }];
      });
      return this.board.move(12, 46);
    }
    const h = 44 + (others.length + 1) * 27 + (shared === undefined ? 0 : 30);
    this.board.paint(W, h, (g) => {
      const regions: Region[] = [];
      plate(g, W, h, INK.cyan); write(g, text, 12, 21, { color: INK.cyan }); write(g, "‹", W - 20, 21, { size: 17, color: INK.dim });
      regions.push({ x: 0, y: 0, w: W, h: 30, act: ways.fold });
      let y = 50;
      g.fillStyle = personInk(c.you ?? 0); g.beginPath(); g.arc(19, y - 5, 5, 0, 7); g.fill();
      write(g, c.name ? `${c.name} (you)` : `You are guest ${c.you}`, 32, y, { size: 14, wide: 130 }); write(g, c.name ? "rename" : "your name?", W - 12, y, { size: 13, color: INK.cyan, align: "right" });
      regions.push({ x: 6, y: y - 17, w: W - 12, h: 25, act: ways.rename });
      for (const o of others) {
        y += 27;
        const n = note(o.person), on = following === o.id;
        if (on) { g.fillStyle = "rgba(46, 230, 255, 0.16)"; g.fillRect(6, y - 17, W - 12, 25); }
        g.fillStyle = personInk(o.id); g.globalAlpha = n ? 0.4 : 1; g.beginPath(); g.arc(19, y - 5, 5, 0, 7); g.fill(); g.globalAlpha = 1;
        write(g, o.person.name, 32, y, { size: 14, color: n ? INK.dim : INK.text, wide: isNear(o.person) ? 125 : 78 });
        write(g, isNear(o.person) ? (on ? "following" : n || "follow") : n, W - 12, y, { size: 13, color: isNear(o.person) && !n ? INK.cyan : INK.dim, align: "right" });
        if (isNear(o.person)) regions.push({ x: 6, y: y - 17, w: W - 80, h: 25, act: () => ways.fly(o.id) }, { x: W - 74, y: y - 17, w: 68, h: 25, act: () => ways.follow(o.id) });
      }
      if (shared !== undefined) { y += 30; g.strokeStyle = INK.cyan; g.lineWidth = 1.5; g.strokeRect(13, y - 12, 13, 13); if (shared) { g.fillStyle = INK.cyan; g.fillRect(16, y - 9, 7, 7); } write(g, "same moment for everybody", 34, y, { size: 14 }); regions.push({ x: 6, y: y - 18, w: W - 12, h: 26, act: ways.time }); }
      return regions;
    });
    this.board.move(12, 46);
  }
}
