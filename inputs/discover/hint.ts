/** Something one packet or answer says about a device. */
import type { HostKind } from "../../engine/src/facts.ts";

export interface Hint {
  mac?: string; address?: string;
  name?: string; model?: string; maker?: string; os?: string; kind?: HostKind;
  /** what it offers, in words */
  service?: string;
  /** the hardware address of another of its network ports */
  also?: string;
  /** another identity it announces */
  alias?: string;
  /** seen on this port of a switch, or reached through this router */
  behind?: string;
  /** the protocol, for the reason: "it offers printing over Bonjour" */
  from: string;
  /** 1 is a vague sign, 10 is the device saying so itself */
  weight: number;
}
