/** Flying: by keys and mouse, or by itself to a place. */
import type { Place } from "../../engine/src/layout.ts";
import { fly, forward, look } from "./flight.ts";
import type { Flight, Pose } from "./flight.ts";
import type { Drive } from "./joystick.ts";

const KEYS: Record<string, [number, number, number]> = { KeyW: [0, 0, 1], KeyS: [0, 0, -1], KeyA: [-1, 0, 0], KeyD: [1, 0, 0], KeyE: [0, 1, 0], KeyQ: [0, -1, 0], ArrowUp: [0, 0, 1], ArrowDown: [0, 0, -1], ArrowLeft: [-1, 0, 0], ArrowRight: [1, 0, 0] };
const FAR = 700;
/** How strongly it speeds up, how much stronger with Shift, how quickly it slows down by itself, and with the brake. Its highest speed is THRUST / DRAG. */
const THRUST = 40, BOOST = 2.5, DRAG = 0.9, BRAKE = 6;

export class Mover {
  pose: Pose;
  private flight: { f: Flight; t: number } | undefined;
  /** which side of the gate this view belongs to. In flight, the one it leads to. */
  far = false;
  private past: { pose: Pose; far: boolean }[] = [];
  private held = new Set<string>();
  private speed: Place = [0, 0, 0];
  /** what a joystick wants at the moment */
  drive: Drive | undefined;
  constructor(pose: Pose) { this.pose = pose; }

  get flying(): boolean { return !!this.flight; }
  jump(pose: Pose): void { this.flight = undefined; this.pose = pose; }
  /** `via` is a point to pass on the way, such as the gate. */
  flyTo(to: Pose, hosts: Place[], { remember = true, via, far = this.far }: { remember?: boolean; via?: Place; far?: boolean } = {}): void {
    if (remember) { this.past.push({ pose: this.pose, far: this.far }); if (this.past.length > 50) this.past.shift(); }
    this.speed = [0, 0, 0];
    // Whoever turns back in the middle is on the right side of the gate already.
    if (via && this.pose.at[2] > via[2] === far) via = undefined;
    this.far = far;
    if (!via) { this.flight = { f: fly(this.pose, to, hosts), t: 0 }; return; }
    const ahead = look(via, to.at), one = fly(this.pose, { at: via, yaw: ahead.yaw, pitch: 0 }, hosts), two = fly(one.pose(1), to, hosts), part = one.seconds / (one.seconds + two.seconds);
    // Without a stop in the middle: the first half speeds up, and the second one slows down.
    const early = (t: number) => { const x = t * t; return 0.5 - Math.sin(Math.asin(1 - 2 * x) / 3); }, late = (t: number) => 1 - early(1 - t);
    this.flight = { f: { seconds: Math.min(2.4, one.seconds + two.seconds), pose: (t) => (t < part ? one.pose(early(t / part)) : t >= 1 ? to : two.pose(late((t - part) / (1 - part)))) }, t: 0 };
  }
  back(hosts: Place[], gate?: Place): void { const p = this.past.pop(); if (p) this.flyTo(p.pose, hosts, { remember: false, far: p.far, ...(gate && p.far !== this.far && { via: gate }) }); }

  key(code: string, down: boolean): boolean {
    if (!KEYS[code] && code !== "KeyX" && !code.startsWith("Shift")) return false;
    if (down) this.held.add(code); else this.held.delete(code);
    if (down && KEYS[code]) this.flight = undefined;
    return true;
  }
  /** Goes along with somebody, without a speed of its own. */
  tow(pose: Pose): void { this.speed = [0, 0, 0]; this.pose = pose; }
  release(): void { this.held.clear(); }
  turnBy(dx: number, dy: number): void {
    this.flight = undefined;
    this.pose = { ...this.pose, yaw: this.pose.yaw + dx, pitch: Math.max(-1.55, Math.min(1.55, this.pose.pitch + dy)) };
  }
  /** Along a direction, for the mouse wheel. */
  push(direction: Place, by: number): void {
    this.flight = undefined;
    this.pose = { ...this.pose, at: this.keep(this.pose.at.map((v, i) => v + direction[i]! * by) as Place) };
  }
  private keep(at: Place): Place { const l = Math.hypot(...at); return l > FAR ? (at.map((v) => (v / l) * FAR) as Place) : at; }

  frame(seconds: number): void {
    const d = this.drive;
    // The stick takes over from a flight, like a key does. The lever alone doesn't.
    if (this.flight && d && (d.yaw || d.pitch || d.side || d.up)) this.flight = undefined;
    if (this.flight) {
      const { f } = this.flight;
      this.flight.t = Math.min(1, this.flight.t + seconds / f.seconds);
      this.pose = f.pose(this.flight.t);
      if (this.flight.t >= 1) this.flight = undefined;
      return;
    }
    if (d && (d.yaw || d.pitch)) this.turnBy(d.yaw * 1.7 * seconds, -d.pitch * 1.3 * seconds);
    const want: Place = [0, 0, 0];
    for (const k of this.held) KEYS[k]?.forEach((v, i) => { want[i]! += v; });
    // Its keys are the thrusters of a small ship: speed builds up, and it keeps its direction while it turns. What the stick and the lever want is
    // a speed, which it approaches in the same way.
    const push = [...this.held].some((k) => k.startsWith("Shift")) ? THRUST * BOOST : THRUST, drag = this.held.has("KeyX") ? BRAKE : DRAG, left = Math.exp(-drag * seconds), f = forward(this.pose), right: Place = [Math.cos(this.pose.yaw), 0, -Math.sin(this.pose.yaw)];
    for (let i = 0; i < 3; i++) {
      const wanted = d ? right[i]! * d.side * 28 + (i === 1 ? d.up * 28 : 0) + f[i]! * d.ahead : 0, pull = (right[i]! * want[0] + (i === 1 ? want[1] : 0) + f[i]! * want[2]) * push + wanted * DRAG;
      this.speed[i] = this.speed[i]! * left + (pull / drag) * (1 - left);
    }
    if (Math.hypot(...this.speed) > 0.01) this.pose = { ...this.pose, at: this.keep(this.pose.at.map((v, i) => v + this.speed[i]! * seconds) as Place) };
  }
}
