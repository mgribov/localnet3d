import { Cursor } from "../../lib/packets.ts";
import type { Packet } from "../../lib/packets.ts";
import type { Hint } from "../hint.ts";

export function arp(p: Packet): Hint[] {
  const c = new Cursor(p.payload);
  if (c.u16() !== 1 || c.u16() !== 0x0800 || c.u8() !== 6 || c.u8() !== 4) return [];
  c.skip(2);
  const mac = c.mac(), address = c.v4();
  // Someone answering for others says nothing about itself.
  if (p.macFrom && mac !== p.macFrom) return [];
  return [{ mac, ...(address !== "0.0.0.0" && { address }), from: "ARP", weight: 5 }];
}
