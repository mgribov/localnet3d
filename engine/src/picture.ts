/** What the page gets: the network at one moment, as plain JSON. */
import type { HostKind, State } from "./facts.ts";
import type { Ear, Near } from "./nearby.ts";
import type { ShapeName } from "./shapes.ts";
import type { Kind } from "./kinds.ts";

export type HostState = "down" | "critical" | "warning" | "unknown" | "ok" | "unwatched";
export interface Check { name: string; state: State; text: string; since: number; source: string }
export interface Serves { port: number; transport: string; protocol: string; kind: Kind; clients: number; /** its source has stopped */ stale: boolean }
export interface Rate { in: number; out: number }

export interface About { source: string; room?: string; model?: string; version?: string; update?: string; away?: number; values: { name: string; value: string }[]; /** its source has stopped */ stale: boolean; /** from Bluetooth, which not everybody may see */ air?: true }

/** An address somebody asked for without an answer */
export interface Vain { address: string; port?: number; transport: string; first: number; last: number }

export interface Host {
  id: string;
  label: string;
  /** every name inputs know, best first */
  names: string[];
  addresses: string[];
  macs: string[];
  /** a hardware address that changes for privacy */
  madeUp: boolean;
  maker?: string;
  /** what other systems know about it */
  about?: About[];
  /** it was only asked for so far, by these hosts, and has never answered. There may be nobody. */
  unanswered?: true; askedBy?: string[];
  /** whom it asked for in the last day, outside of the own networks, without an answer */
  vain?: Vain[];
  kind: HostKind;
  shape: ShapeName;
  /** why it is taken for that */
  why?: string;
  group: string;
  private: boolean;
  /** of an internet host */
  owner?: string;
  /** it stands for the internet connection itself */
  gate?: true;
  /** the host it is reached through */
  behind?: string;
  state: HostState;
  stateText?: string;
  /** its own state, apart from its checks */
  own?: State;
  /** who says so */
  ownSource?: string;
  /** since when it is up or down */
  stateSince?: number;
  checks: Check[];
  serves: Serves[];
  /** bits per second in known conversations */
  rate: Rate;
  /** the switch port it is on, if it is there alone */
  port?: { device: string; port: number; name: string; up: boolean; speed: number; errors: number; rate?: Rate };
  first: number;
  last: number;
  /** silent for a day */
  faded: boolean;
  /** its health is old, because the input stopped */
  stale: boolean;
  /** input id -> when it last mentioned this host */
  sources: Record<string, number>;
}

export interface Tunnel {
  id: string;
  a: string;
  b: string;
  /** bits per second */
  rateAB: number;
  rateBA: number;
  kind: Kind;
  /** busiest first, over the last minute */
  protocols: { protocol: string; kind: Kind; share: number }[];
  /** what is in it, busiest first. Together they are the whole. */
  parts: Part[];
  count: number;
  last: number;
  stale: boolean;
  source: string;
}
/** Everything of one protocol at one service. `side` is who serves; without it, or without a port, nobody can tell. */
export interface Part { side?: "a" | "b"; port?: number; transport: string; protocol: string; kind: Kind; ab: number; ba: number }

export interface Conversation {
  id: string;
  portA?: number;
  portB?: number;
  opener?: "a" | "b";
  protocol: string;
  transport: string;
  kind: Kind;
  bytesAB: number;
  bytesBA: number;
  rateAB: number;
  rateBA: number;
  first: number;
  last: number;
  source: string;
}
/** history: bits per second [a to b, b to a], 120 steps of 5 seconds, oldest first */
export interface TunnelDetail { id: string; history: [number, number][]; conversations: Conversation[] }

export interface Port {
  id: string;
  device: string;
  port: number;
  name: string;
  up: boolean;
  speed: number;
  /** missing until two readings can be compared */
  rate?: Rate;
  /** errors in the last hour */
  errors: number;
  hosts: string[];
  /** bits per second that no known conversation explains */
  unexplained?: number;
  stale: boolean;
}

export interface Trouble {
  id: string;
  type: "critical" | "input" | "warning" | "spike" | "new" | "link" | "unknown";
  host?: string;
  /** for a spike */
  line?: string;
  /** the input that says so, if it is one alone */
  source?: string;
  text: string;
  since: number;
}

export interface Layer {
  source: string;
  title: string;
  state: "waiting" | "live" | "stale" | "failed";
  since: number;
  reason?: string;
  /** what it can't see even when all is well */
  limits?: string;
  /** ms its traffic lags, when over 30 seconds */
  behind: number;
}

export interface Picture {
  /** where Bluetooth is listened for, and what is heard */
  ears: Ear[];
  nearby: Record<string, Near>;
  at: number;
  hosts: Record<string, Host>;
  tunnels: Record<string, Tunnel>;
  ports: Record<string, Port>;
  troubles: Trouble[];
  layers: Layer[];
}
