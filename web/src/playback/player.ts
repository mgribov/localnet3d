/** The clock of a recording. It knows nothing about files, workers or drawing. */
export const SPEEDS = [0.01, 0.03, 0.1, 0.3, 1, 3, 10, 30, 100];
/** How long a single packet is on its way through a tunnel, in seconds of the viewer. */
export const TRAVEL = 1.5;

export class Player {
  begin = 0;
  end = 0;
  t = 0;
  playing = false;
  speed = 1;
  /** seconds of the viewer that have passed while it played: everything that moves goes by this, so that nothing does while paused */
  moved = 0;

  range(begin: number, end: number): void { const fresh = !this.end; this.begin = begin; this.end = end; if (fresh) this.t = begin; this.t = Math.max(begin, Math.min(end, this.t)); }
  frame(seconds: number, /** as far as is read already */ ready = this.end): void {
    if (!this.playing) return;
    this.moved += seconds;
    this.t = Math.min(ready, this.t + seconds * 1000 * this.speed);
    if (this.t >= this.end) this.playing = false;
  }
  toggle(): void { if (!this.playing && this.t >= this.end) this.t = this.begin; this.playing = !this.playing; }
  jump(t: number): void { this.t = Math.max(this.begin, Math.min(this.end, t)); }
  /** Stops, because a step is for looking closely. */
  step(ms: number): void { this.playing = false; this.jump(this.t + ms); }
  faster(by: 1 | -1): void { this.speed = SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, SPEEDS.indexOf(this.speed) + by))]!; }
  /** Slow enough to follow single packets. */
  get single(): boolean { return this.speed < 1 || !this.playing; }
  /** ms of the recording that are on their way in the tunnels at once */
  get span(): number { return TRAVEL * 1000 * Math.min(this.speed, 1); }
}
