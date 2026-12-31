/** The small map: where am I, and where is the trouble? */
import type { Place } from "../../../engine/src/layout.ts";
import type { Host } from "../../../engine/src/picture.ts";
import { INK, stateInk } from "../colors.ts";
import type { Pose } from "../flight.ts";
import type { Stage } from "../space/stage.ts";
import { Board, plate, write } from "./board.ts";

const SIZE = 210, SMALL = 66;
export interface Dot { h: Host; at: Place; far: boolean }
type Pen = CanvasRenderingContext2D;
const troubled = (h: Host) => h.state !== "ok" && h.state !== "unwatched";

export class SmallMap {
  readonly board: Board;
  private stage: Stage;
  private hosts: Dot[] = [];
  private names: { text: string; at: Place }[] = [];
  private last = "";
  constructor(stage: Stage) { this.stage = stage; this.board = new Board(stage, "map", 4); }
  /** `names` are written behind the gate, most important first. */
  update(hosts: Dot[], names: { text: string; at: Place }[]): void { this.hosts = hosts; this.names = names; this.last = ""; }

  /** Draws one side into a square, and says how to get from the drawing to the space. */
  private side(g: Pen, x0: number, y0: number, size: number, far: boolean): { to(x: number, z: number): [number, number]; from(x: number, y: number): [number, number] } {
    const hosts = this.hosts.filter((d) => d.far === far), start = far ? [130] : [0], xs = [...hosts.map(({ at }) => at[0]), 0], zs = [...hosts.map(({ at }) => at[2]), ...start], cx = (Math.min(...xs) + Math.max(...xs)) / 2, cz = (Math.min(...zs) + Math.max(...zs)) / 2;
    const reach = Math.max(24, ...xs.map((x) => Math.abs(x - cx)), ...zs.map((z) => Math.abs(z - cz))) * 1.25, k = (size / 2 - 5) / reach, big = size > 100;
    const to = (x: number, z: number): [number, number] => [x0 + size / 2 + (x - cx) * k, y0 + size / 2 - (z - cz) * k];
    for (const { h, at } of [...hosts].sort((a, b) => Number(troubled(a.h)) - Number(troubled(b.h)))) {
      const [x, y] = to(at[0], at[2]);
      g.beginPath(); g.arc(x, y, (troubled(h) ? 4.5 : 2.2) * (big ? 1 : 0.6), 0, 7);
      g.fillStyle = stateInk(h); g.fill();
    }
    return { to, from: (x, y) => [(x - x0 - size / 2) / k + cx, (y0 + size / 2 - y) / k + cz] };
  }

  frame(pose: Pose, far: boolean, go: (x: number, z: number) => void, other: () => void, /** the others */ people: { at: Place; yaw: number; ink: string }[] = []): void {
    const small = this.stage.width() < 700 || this.stage.height() < 420;
    if (small) return this.board.hide();
    const look = [...pose.at, pose.yaw].map((v) => v.toFixed(1)).join() + this.stage.width() + this.stage.height() + far + people.map((p) => `${p.at[0].toFixed(0)} ${p.at[2].toFixed(0)} ${p.yaw.toFixed(1)}${p.ink}`).join();
    if (look === this.last) return;
    this.last = look;
    this.board.paint(SIZE, SIZE, (g) => {
      plate(g, SIZE, SIZE);
      const here = this.side(g, 0, 0, SIZE, far), label = (name: string, x: number, y: number) => write(g, name, Math.max(34, Math.min(SIZE - 34, x)), Math.max(14, Math.min(SIZE - 8, y)), { size: 13, color: INK.dim, align: "center" });
      if (far) {
        const taken: [number, number, number][] = [];
        for (const n of this.names) { // the largest first, and nobody over another
          const [x, y] = here.to(n.at[0], n.at[2]), wide = n.text.length * 7 + 8;
          if (taken.some(([tx, ty, tw]) => Math.abs(tx - x) < (tw + wide) / 2 && Math.abs(ty - y) < 15)) continue;
          taken.push([x, y, wide]);
          label(n.text, x, y + 20);
        }
      }
      else {
        const groups = new Map<string, number[][]>();
        for (const { h, at, far: f } of this.hosts) if (!f) groups.set(h.group, [...(groups.get(h.group) ?? []), here.to(at[0], at[2])]);
        for (const [name, list] of groups) label(name, list.reduce((n, p) => n + p[0]! / list.length, 0), Math.max(...list.map((p) => p[1]!)) + 16); // under its lowest dot
      }
      const inside = (v: number) => Math.max(8, Math.min(SIZE - 8, v)), [px, py] = here.to(pose.at[0], pose.at[2]);
      const arrow = (x: number, y: number, yaw: number, ink: string, k = 1) => {
        g.save();
        g.translate(inside(x), inside(y)); g.rotate(yaw); g.scale(k, k);
        g.beginPath(); g.moveTo(0, -8); g.lineTo(5.5, 6); g.lineTo(0, 3); g.lineTo(-5.5, 6); g.closePath();
        g.fillStyle = ink; g.fill(); g.strokeStyle = "rgba(2, 8, 13, 0.9)"; g.lineWidth = 1; g.stroke();
        g.restore();
      };
      for (const p of people) arrow(...here.to(p.at[0], p.at[2]), p.yaw, p.ink, 0.8);
      arrow(px, py, pose.yaw, INK.cyan);
      // The other side, small, in the corner.
      g.fillStyle = "rgba(3, 12, 19, 0.96)"; g.fillRect(5, 5, SMALL, SMALL);
      g.strokeStyle = INK.line; g.lineWidth = 1; g.strokeRect(5.5, 5.5, SMALL, SMALL);
      this.side(g, 5, 5, SMALL, !far);
      write(g, far ? "home" : "internet", 5 + SMALL / 2, SMALL + 1, { size: 11, color: INK.dim, align: "center" });
      return [{ x: 5, y: 5, w: SMALL, h: SMALL, act: other }, { x: 0, y: 0, w: SIZE, h: SIZE, act: (at) => go(...here.from(at.x, at.y)) }];
    });
    this.board.move(this.stage.width() - SIZE - 14, this.stage.height() - SIZE - 14);
  }
}
