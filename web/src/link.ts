/** The live connection. It reconnects by itself, and asks for the whole scene after a gap, so that waking up shows the present. */
import { applyChange } from "../../engine/src/scene.ts";
import type { Detail, Events, Message, Scene } from "../../engine/src/scene.ts";

import type { People } from "../../engine/src/people.ts";
import type { Profile } from "./playback/moment.ts";

export interface Socket { send(text: string): void; close(): void; onopen: (() => void) | null; onclose: (() => void) | null; onmessage: ((e: { data: unknown }) => void) | null }
export type Links = { type: "links"; host: string; links: { title: string; url: string }[] };
/** The server speaks at least every 2 seconds. */
const GAP = 10_000;

export class Link {
  scene: Scene | undefined;
  /** when something last came, by this computer's clock */
  heard = 0;
  onScene: (s: Scene) => void = () => {};
  onLinks: (l: Links) => void = () => {};
  onProfile: (p: Profile) => void = () => {};
  onOwners: (n: number, o: Record<string, string>) => void = () => {};
  onEvents: (e: Events) => void = () => {};
  onDetail: (d: Detail) => void = () => {};
  onPeople: (p: People) => void = () => {};
  onState: (connected: boolean) => void = () => {};
  private socket: Socket | undefined;
  private wait = 500;
  private asked = false;
  private connected = false;
  private open: () => Socket;
  private now: () => number;
  private later: (f: () => void, ms: number) => void;

  constructor(open: () => Socket, now: () => number = Date.now, later: (f: () => void, ms: number) => void = (f, ms) => void setTimeout(f, ms)) {
    this.open = open;
    this.now = now;
    this.later = later;
    this.connect();
  }

  private connect(): void {
    const s = this.socket = this.open();
    const current = () => this.socket === s;
    s.onopen = () => {
      if (!current()) return;
      this.connected = true; this.wait = 500; this.heard = this.now(); this.onState(true); };
    s.onclose = () => { if (current()) this.lost(); };
    s.onmessage = ({ data }) => {
      if (!current()) return;
      const m = JSON.parse(String(data)) as Message | Links | People | { type: "profile"; profile: Profile } | { type: "owners"; n: number; owners: Record<string, string> }, now = this.now();
      if (m.type === "people") return this.onPeople(m);
      if (m.type === "links") return this.onLinks(m);
      if (m.type === "profile") return this.onProfile(m.profile);
      if (m.type === "owners") return this.onOwners(m.n, m.owners);
      if (m.type === "events") return this.onEvents(m);
      if (m.type === "detail") return this.onDetail(m);
      if (m.type === "scene") { this.scene = m.scene; this.asked = false; } else {
        // After a pause, what is waiting in line describes the past.
        if (now - this.heard > GAP && !this.asked) { this.asked = true; s.send(JSON.stringify({ type: "again" })); }
        this.heard = now;
        if (!this.scene || this.asked) return;
        this.scene = applyChange(this.scene, m);
      }
      this.heard = now;
      this.onScene(this.scene);
    };
  }
  private lost(): void {
    this.socket = undefined;
    this.connected = false;
    this.onState(false);
    this.later(() => this.connect(), this.wait);
    this.wait = Math.min(this.wait * 2, 10_000);
  }
  /** To be called every second. A pulled cable or a sleeping server doesn't close a connection, it only goes silent. */
  check(): void {
    if (!this.connected || this.now() - this.heard <= GAP) return;
    const s = this.socket;
    this.lost();
    s?.close();
  }
  /** Ends the connection, which it then makes again. */
  hangUp(): void { this.socket?.close(); }
  send(message: object): void { try { this.socket?.send(JSON.stringify(message)); } catch { /* reconnecting */ } }
}
