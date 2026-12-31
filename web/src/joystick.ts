/** What a joystick wants: flying, and things to do. It knows nothing of the page, so that a test can hold the stick. */

/** The part of the browser's Gamepad that counts here. */
export interface Pad { id: string; axes: readonly number[]; buttons: readonly { pressed: boolean }[]; mapping?: string }
/** Each from -1 to 1, with right and up as 1, but `ahead` in units a second. */
export interface Drive { yaw: number; pitch: number; side: number; up: number; ahead: number }
export type Deed = "visit" | "before" | "next" | "home" | "gate" | "lens" | "close" | "help";
export interface Flips { /** pulled back, look down instead of up */ pitch: boolean; /** the lever is full at its other end */ lever: boolean }
export interface Wish { drive: Drive; deeds: Deed[]; /** the trigger: just pressed, held, or just let go */ trigger: "down" | "held" | "up" | undefined; /** anything was touched */ busy: boolean }

/** By the numbers printed on a Logitech Attack 3. The first button is the trigger. */
export const BUTTONS: [number, Deed | "trigger" | "slide" | "back", string][] = [
  [1, "trigger", "what is in the cross? Twice: fly there. Hold: carry a host"], [2, "close", "close what is in the cross, or was opened last"], [3, "visit", "fly to what is in the cross, or open"],
  [4, "before", "the problem before"], [5, "next", "the next problem"], [6, "home", "see everything"], [7, "gate", "through the gate, and back"], [8, "lens", "next lens"], [9, "slide", "hold: the stick slides sideways, up and down"], [10, "back", "hold: the lever flies backward"], [11, "help", "this board. In a recording: pause"],
];
const REST = 0.12, FASTEST = 70;
/** Old sticks don't come back to the exact middle, and near it one wants to aim finely. */
export const bend = (v: number, rest = REST) => { const a = Math.min(1, Math.abs(v) || 0); return a <= rest ? 0 : Math.sign(v) * ((a - rest) / (1 - rest)) ** 2; };

/** A joystick, and no gamepad with two small sticks: those have another order of buttons. */
export const pick = <P extends Pad>(pads: readonly (P | null)[]): P | undefined => pads.find((p): p is P => !!p && p.mapping !== "standard" && p.axes.length >= 2 && p.buttons.length >= 2);

export class Joystick {
  flips: Flips = { pitch: false, lever: false };
  private was: boolean[] = [];
  /** where the lever was when it stopped counting. It counts again once it is moved, so that nobody flies off by surprise. */
  private parked: number | undefined;
  private fresh = true;
  private last = "";

  /** Another flight took over, or the stick was only just plugged in. */
  park(): void { this.fresh = true; }
  forget(): void { this.was = []; this.fresh = true; this.last = ""; }

  read(pad: Pad): Wish {
    const [x = 0, y = 0] = pad.axes, z = pad.axes[2], down = pad.buttons.map((b) => b.pressed), before = this.was, on = (n: number) => !!down[n - 1], pressed = (n: number) => on(n) && !before[n - 1];
    const first = !before.length;
    this.was = down;
    let ahead = 0;
    if (z !== undefined && Number.isFinite(z)) {
      if (this.fresh) { this.parked = z; this.fresh = false; }
      if (this.parked !== undefined && Math.abs(z - this.parked) > 0.06) this.parked = undefined;
      if (this.parked === undefined) ahead = FASTEST * bend((1 + (this.flips.lever ? z : -z)) / 2, 0.06) * (on(10) ? -1 : 1);
    }
    const turn = bend(x), tilt = bend(y) * (this.flips.pitch ? -1 : 1), slides = on(9);
    // A button that was held when it was plugged in isn't a wish.
    const deeds = first ? [] : BUTTONS.flatMap(([n, deed]): Deed[] => (deed !== "trigger" && deed !== "slide" && deed !== "back" && pressed(n) ? [deed] : []));
    const trigger = first ? undefined : pressed(1) ? "down" : on(1) ? "held" : before[0] ? "up" : undefined;
    const look = [bend(x), bend(y), z === undefined ? 0 : Math.round(z * 25), ...down.map(Number)].join(), busy = !first && (look !== this.last || turn !== 0 || tilt !== 0);
    this.last = look;
    return { drive: slides ? { yaw: 0, pitch: 0, side: turn, up: -bend(y), ahead } : { yaw: turn, pitch: tilt, side: 0, up: 0, ahead }, deeds, trigger, busy };
  }
}
