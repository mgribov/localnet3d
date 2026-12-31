import type { LineDetail } from "../../../engine/src/lines.ts";
import type { Happening } from "../../../engine/src/watch.ts";
import type { Scene } from "../../../engine/src/scene.ts";
import type { Profile } from "./moment.ts";

export type ToWorker = { type: "open"; file: Blob; name: string; profile: Profile } | { type: "scene"; n: number; t: number; lines: string[] } | { type: "packets"; n: number; from: number; to: number } | { type: "step"; t: number; by: 1 | -1 } | /** what the live side knows by now, to arrange everybody anew */ { type: "profile"; profile: Profile } | { type: "owners"; owners: Record<string, string> };
export interface Packets { from: number; to: number; at: number[]; line: number[]; /** the half behind the gate, or -1 */ far: number[]; /** from the line's a side */ forward: boolean[]; size: number[]; lines: string[] }
export type FromWorker = { type: "events"; events: Happening[] } | { type: "progress"; read: number; total: number; begin: number; end: number; count: number; histogram: number[]; done: boolean; note?: string; /** a fingerprint of where everybody stands, once all is read */ layout?: string }
  | { type: "scene"; n: number; scene: Scene; details: Record<string, LineDetail | undefined>; packets: Record<string, ListedPacket[]> }
  | ({ type: "packets"; n: number } & Packets) | { type: "step"; t: number } | { type: "owners"; addresses: string[] } | { type: "failed"; text: string };
/** One row in the panel of a tunnel. */
export interface ListedPacket { at: number; forward: boolean; portA?: number; portB?: number; size: number; flags: string; line: string; protocol: string; with: string; transport: number }
