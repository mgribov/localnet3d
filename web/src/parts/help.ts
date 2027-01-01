import { HOST_KINDS } from "../../../engine/src/facts.ts";
import { KIND_WORDS, USUAL } from "../../../engine/src/shapes.ts";
import type { Shapes } from "../../../engine/src/shapes.ts";
import { INK, troubleInk } from "../colors.ts";
import { sketch } from "../space/shapes.ts";
import type { Stage } from "../space/stage.ts";
import { Board, plate, write } from "./board.ts";

const KEYS: [string, string][] = [["W A S D", "thrust. You glide on when you let go"], ["Q  E", "down, up"], ["Shift,  X", "boost, brake"], ["Drag", "look around"], ["Drag a host", "move it, with Shift up or down"], ["Wheel", "move closer or away"], ["Click", "what is this?"], ["Double-click", "fly there"],
  ["N", "next problem, Shift+N the one before"], ["/", "search"], ["Home", "see everything"], ["Tab", "through the gate, and back"], ["Backspace", "back to the last place"], ["1 to 4", "lens"], ["F", "only what this host talks to"], ["C", "show everything again"], ["P", "pin the panel"], ["M", "show the others: look here"], ["H", "history: events of the last 7 days"], ["O", "play a capture, or drop one here"], ["B", "Bluetooth, and back"], ["J", "joystick"], ["Esc", "close"]];
const COLORS: [string, string][] = [[INK.cyan, "all checks fine"], [INK.amber, "warning, or a slow link"], [INK.red, "critical or down, with a beacon"], [troubleInk.spike, "unusually much traffic"], [troubleInk.new, "a device that is new here"], [INK.violet, "state unknown"], ["#5a7a94", "not monitored"], ["#6b6f74", "old: its source stopped answering"]];
const W = 1060, H = 690;

export class Help {
  readonly board: Board;
  readonly hint: Board;
  private stage: Stage;
  constructor(stage: Stage) { this.stage = stage; this.board = new Board(stage, "help", 90); this.hint = new Board(stage, "hint", 2); }

  private shapes: Shapes = USUAL;
  toggle(shapes: Shapes = this.shapes): void {
    if (this.board.visible) return this.board.hide();
    this.shapes = shapes;
    this.board.paint(W, H, (g) => {
      plate(g, W, H, INK.cyan);
      write(g, "localnet3d", 24, 38, { size: 21, weight: 600, color: INK.cyan });
      KEYS.forEach(([k, what], i) => { const y = 72 + i * 27; write(g, k, 24, y, { weight: 600 }); write(g, what, 134, y, { color: INK.dim, wide: 270 }); });
      COLORS.forEach(([c, what], i) => { const y = 72 + i * 27; g.fillStyle = c; g.fillRect(440, y - 11, 12, 12); write(g, what, 462, y, { color: INK.dim, wide: 300 }); });
      ["Small lights around a host", "are its checks, one each."].forEach((t, i) => write(g, t, 440, 296 + i * 22, { color: INK.dim }));
      ["A host grows with its traffic.", "An outline has been silent for a day.", "", "A tunnel is wider the faster it is.", "Pulses run the way the traffic goes.", "Its colors are listed on the left.", "", "Icons: Font Awesome Free, CC BY 4.0", "Owners: IP to ASN Lite by DB-IP.com, CC BY 4.0"].forEach((t, i) => write(g, t, 440, 350 + i * 22, { color: INK.dim, wide: 320 }));
      HOST_KINDS.forEach((k, i) => { const y = 72 + i * 35; sketch(g, shapes[k], 812, y - 5, 28, INK.cyan); write(g, KIND_WORDS[k], 840, y, { color: INK.dim, wide: W - 850 }); });
      return [{ x: 0, y: 0, w: W, h: H, act: () => this.board.hide() }];
    });
    this.board.move(Math.max(0, (this.stage.width() - W) / 2), Math.max(8, (this.stage.height() - H) / 2));
  }

  showHint(): void {
    this.hint.paint(190, 32, (g) => { write(g, "?  help     /  search", 6, 21, { size: 14, color: INK.dim }); return [{ x: 0, y: 0, w: 70, h: 32, act: () => this.toggle() }]; });
    this.hint.move(12, this.stage.height() - 42);
  }
}
