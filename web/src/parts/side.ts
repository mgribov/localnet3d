/** The board on the left: which lens, which kinds of communication, and what is filtered. */
import { INTERNET } from "../../../engine/src/identity.ts";
import { KINDS } from "../../../engine/src/kinds.ts";
import type { Kind } from "../../../engine/src/kinds.ts";
import type { Line } from "../../../engine/src/lines.ts";
import type { Scene } from "../../../engine/src/scene.ts";
import { INK, kindInk } from "../colors.ts";
import { KIND_NAMES, isActive, words } from "../filter.ts";
import type { Filter } from "../filter.ts";
import { icon } from "../icons.ts";
import { LENSES, LENS_NAMES } from "../lenses.ts";
import type { Lens } from "../lenses.ts";
import type { Stage } from "../space/stage.ts";
import { speedText } from "../words.ts";
import { Board, plate, wrap, write } from "./board.ts";
import type { Region } from "./board.ts";

const W = 246, LEAST: [number | undefined, string][] = [[undefined, "any"], [1e4, "10 k"], [1e6, "1 M"], [1e7, "10 M"]];

export class Side {
  readonly board: Board;
  open = true;
  private stage: Stage;
  private look = "";
  private scroll = 0;
  private most = 0;
  /** where the button for the usual arrangement is, on the page */
  get button(): { x: number; y: number } | undefined { const r = this.board.regions.find((x) => x.tip === "arrange"); return r && { x: this.board.x + r.x + r.w / 2, y: this.board.y + r.y + r.h / 2 }; }
  constructor(stage: Stage) { this.stage = stage; this.board = new Board(stage, "side", 4); this.open = stage.width() >= 900; }
  wheel(by: number): void { this.scroll = Math.max(0, Math.min(this.most, this.scroll + by)); }
  /** what it covers of the width, in pixels */
  get width(): number { return this.open ? W + 14 : 0; }

  get airButton(): { x: number; y: number } | undefined { const r = this.board.regions.find((x) => x.tip === "air"); return r && { x: this.board.x + r.x + r.w / 2, y: this.board.y + r.y + r.h / 2 }; }

  update(scene: Scene, all: Line[], left: number, lens: Lens, filter: Filter, set: { lens(l: Lens): void; filter(f: Filter): void; fold(): void; arrange(): void; /** to the Bluetooth view, or back */ air(): void }, air = false): void {
    const kinds = new Map<Kind, number>(), fresh = new Set<Kind>();
    for (const l of all) for (const p of l.parts) { kinds.set(p.kind, (kinds.get(p.kind) ?? 0) + (l.stale ? 0 : p.ab + p.ba)); if (!l.stale) fresh.add(p.kind); }
    const groups = [...scene.groups, INTERNET], note = this.note(scene, lens), high = this.stage.height();
    if (air) return this.inAir(scene, set);
    const heard = Object.keys(scene.nearby).length, look = JSON.stringify([scene.ears.length, heard, [...kinds].map(([k, r]) => [k, speedText(r), fresh.has(k)]), this.scroll, left, lens, filter, words(filter, scene), groups, note, high, this.open]);
    if (look === this.look) return;
    this.look = look;
    if (!this.open) {
      this.board.paint(150, 32, (g) => { plate(g, 150, 32, isActive(filter) ? INK.cyan : INK.line); write(g, isActive(filter) ? "Filtered  ›" : `${LENS_NAMES[lens]}  ›`, 12, 21, { color: INK.cyan }); return [{ x: 0, y: 0, w: 150, h: 32, act: set.fold }]; });
      return this.board.move(12, 90);
    }
    const draw = (g: CanvasRenderingContext2D, notes: boolean): { h: number; regions: Region[] } => {
      const regions: Region[] = [], head = (t: string) => { y += 30; write(g, t, 14, y, { size: 13, color: INK.dim }); };
      const lit = (x: number, w: number, h = 24) => { g.fillStyle = "rgba(46, 230, 255, 0.16)"; g.fillRect(x, y - 17, w, h); };
      let y = 24;
      write(g, "Lens", 14, y, { size: 13, color: INK.dim });
      write(g, "‹", W - 22, y, { size: 17, color: INK.dim });
      regions.push({ x: W - 34, y: 4, w: 32, h: 26, act: set.fold });
      LENSES.forEach((l, i) => { y += 25; if (l === lens) lit(6, W - 12); write(g, LENS_NAMES[l], 34, y, { color: l === lens ? INK.cyan : INK.text, weight: l === lens ? 600 : 400 }); write(g, `${i + 1}`, 16, y, { size: 13, color: INK.dim }); regions.push({ x: 6, y: y - 17, w: W - 12, h: 24, act: () => set.lens(l) }); });
      if (lens !== "wiring") {
        head("Communication");
        for (const k of KINDS) {
          if (!kinds.has(k) && filter.kind !== k) continue;
          y += 24;
          if (filter.kind === k) lit(6, W - 12, 23);
          icon(g, k, 23, y - 5, 14, fresh.has(k) || !kinds.has(k) ? kindInk[k] : INK.gray);
          write(g, KIND_NAMES[k], 40, y, { size: 14, color: filter.kind && filter.kind !== k ? INK.dim : INK.text, wide: 116 });
          write(g, !fresh.has(k) && kinds.has(k) ? "old" : kinds.get(k) ? speedText(kinds.get(k)!) : "quiet", W - 12, y, { size: 13, color: INK.dim, align: "right" });
          regions.push({ x: 6, y: y - 17, w: W - 12, h: 23, act: () => set.filter({ ...filter, kind: filter.kind === k ? undefined : k }) });
        }
        if (!kinds.size) { y += 24; write(g, "nobody reports traffic", 14, y, { size: 14, color: INK.dim }); }
        head("With");
        let x = 14; y += 24;
        for (const name of groups) {
          const wide = Math.min(W - 28, g.measureText(name).width + 4);
          g.font = "400 14px system-ui";
          const w = Math.min(W - 28, g.measureText(name).width);
          if (x + w > W - 12) { x = 14; y += 24; }
          if (filter.group === name) lit(x - 5, w + 10, 23);
          write(g, name, x, y, { size: 14, color: filter.group === name ? INK.cyan : INK.text, wide: W - 28 });
          regions.push({ x: x - 5, y: y - 17, w: w + 10, h: 23, act: () => set.filter({ ...filter, group: filter.group === name ? undefined : name }) });
          x += w + 16; void wide;
        }
        head("At least, in bit/s");
        y += 24;
        LEAST.forEach(([min, text], i) => { const at = 14 + i * 56; if (filter.min === min) lit(at - 5, 46, 23); write(g, text, at, y, { size: 14, color: filter.min === min ? INK.cyan : INK.text }); regions.push({ x: at - 5, y: y - 17, w: 46, h: 23, act: () => set.filter({ ...filter, min }) }); });
      }
      if (scene.ears.length) {
        y += 38;
        g.strokeStyle = INK.line; g.lineWidth = 1; g.strokeRect(12.5, y - 19.5, W - 25, 28);
        write(g, `Bluetooth nearby, ${heard}`, W / 2, y, { size: 14, align: "center" });
        regions.push({ x: 12, y: y - 20, w: W - 24, h: 29, tip: "air", act: set.air });
      }
      y += 38;
      g.strokeStyle = INK.line; g.lineWidth = 1; g.strokeRect(12.5, y - 19.5, W - 25, 28);
      write(g, "Default host arrangement", W / 2, y, { size: 14, align: "center" });
      regions.push({ x: 12, y: y - 20, w: W - 24, h: 29, tip: "arrange", act: set.arrange });
      y += 6;
      if (notes && note) { y += 14; for (const l of wrap(g, note, W - 28, 13)) { y += 17; write(g, l, 14, y, { size: 13, color: INK.dim }); } }
      return { h: y + 14, regions };
    };
    /** Always in sight, also in a low window: what is filtered, and the way out. */
    const foot = (g: CanvasRenderingContext2D, top: number): { h: number; regions: Region[] } => {
      const regions: Region[] = [], active = lens === "wiring" ? "" : words(filter, scene);
      let y = top;
      if (!active) return { h: 0, regions };
      y += 2; g.fillStyle = INK.cyan; g.fillRect(14, y, W - 28, 1); y += 4;
      for (const l of wrap(g, `Showing ${active}${left ? "" : ". Nothing matches"}`, W - 28, 14).slice(0, 4)) { y += 19; write(g, l, 14, y, { size: 14, color: INK.cyan }); }
      y += 25; const w = write(g, "Show everything", 14, y, { size: 14, weight: 600 });
      g.fillRect(14, y + 3, w, 1);
      regions.push({ x: 8, y: y - 17, w: w + 12, h: 25, act: () => set.filter({}) });
      return { h: y + 14 - top, regions };
    };
    const pen = document.createElement("canvas").getContext("2d")!, low = foot(pen, 0).h, room = high - 90 - 54 - low, whole = draw(pen, true).h, notes = whole <= room, full = notes ? whole : draw(pen, false).h, h = Math.min(room, full);
    this.most = Math.max(0, full - h);
    this.scroll = Math.min(this.scroll, this.most);
    this.board.paint(W, h + low, (g) => {
      plate(g, W, h + low, low ? INK.cyan : INK.line);
      g.save(); g.beginPath(); g.rect(2, 2, W - 4, h - 4); g.clip(); g.translate(0, -this.scroll);
      const top = draw(g, notes).regions.map((r) => ({ ...r, y: r.y - this.scroll })).filter((r) => r.y + r.h > 4 && r.y < h - 4);
      g.restore();
      if (this.most) { g.fillStyle = INK.line; g.fillRect(W - 5, 4 + (this.scroll / full) * (h - 8), 3, (h / full) * (h - 8)); }
      return [...foot(g, h).regions, ...top];
    });
    this.board.move(12, 90);
  }

  /** Of the Bluetooth view: who listens, what the picture means, and the way back. */
  private inAir(scene: Scene, set: { air(): void }): void {
    const near = Object.values(scene.nearby), look = JSON.stringify(["air", scene.ears, near.length, near.map((n) => n.heard[0]?.ear)]);
    if (look === this.look) return;
    this.look = look;
    const draw = (g: CanvasRenderingContext2D): { h: number; regions: Region[] } => {
      let y = 26;
      write(g, "Bluetooth nearby", 14, y, { weight: 600, color: INK.cyan });
      for (const e of scene.ears) { y += 25; write(g, e.title, 14, y, { size: 14, color: e.stale ? INK.gray : INK.text, wide: 130 }); write(g, e.stale ? "stopped" : `hears ${near.filter((n) => n.heard.some((h) => h.ear === e.id)).length}`, W - 14, y, { size: 13, color: INK.dim, align: "right" }); }
      y += 12;
      for (const l of wrap(g, "Closer means a stronger signal, which is no distance in meters. Phones change their address every few minutes and then look new. Connections between devices can't be heard. Nothing of this is stored.", W - 28, 13)) { y += 17; write(g, l, 14, y, { size: 13, color: INK.dim }); }
      y += 36; g.strokeStyle = INK.line; g.lineWidth = 1; g.strokeRect(12.5, y - 19.5, W - 25, 28); write(g, "Back to the network", W / 2, y, { size: 14, align: "center" });
      return { h: y + 22, regions: [{ x: 12, y: y - 20, w: W - 24, h: 29, tip: "air", act: set.air }] };
    };
    const { h } = draw(document.createElement("canvas").getContext("2d")!);
    this.board.paint(W, h, (g) => { plate(g, W, h); return draw(g).regions; });
    this.board.move(12, 90);
  }

  /** What this view can't show, so that nothing missing is taken for nothing there. */
  private note(scene: Scene, lens: Lens): string {
    if (lens === "wiring") return Object.keys(scene.ports).length ? "Thin lines share a port with others. Click the switch to see all of its ports." : "No switch is connected, so nobody knows the cables. Turn on SNMP on it, then run setup.";
    if (lens === "health") return Object.values(scene.hosts).some((h) => h.state !== "unwatched") ? "Everything without a problem steps back." : "No host is monitored, so problems on them don't show.";
    const limits = [...new Set(scene.layers.flatMap((l) => l.limits ?? []))].join(" ");
    return lens === "services" ? `A service shows once somebody has used it. ${limits}` : limits;
  }
}
