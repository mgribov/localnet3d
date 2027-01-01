/** What switches and access points tell their neighbors: LLDP, CDP and spanning tree. */
import type { HostKind } from "../../../engine/src/facts.ts";
import { Cursor, text } from "../../lib/packets.ts";
import type { Packet } from "../../lib/packets.ts";
import type { Hint } from "../hint.ts";

const byAbility = (bits: number, router: number, bridge: number, phone: number): { kind?: HostKind; service?: string } =>
  (bits & bridge ? { kind: "network", service: "is a switch or access point" } : bits & router ? { kind: "router", service: "is a router" } : bits & phone ? { kind: "phone", service: "is a desk phone" } : {});

export function lldp(p: Packet): Hint[] {
  const c = new Cursor(p.payload), h: Hint = { ...(p.macFrom && { mac: p.macFrom }), from: "LLDP", weight: 7 };
  while (c.left >= 2) {
    const head = c.u16(), type = head >> 9, v = new Cursor(c.take(head & 511));
    if (!type) break;
    if (type === 1 && v.left === 7 && v.u8() === 4) h.mac = v.mac();
    else if (type === 5 && v.left) h.name = text(v.bytes);
    else if (type === 6 && v.left) h.model = text(v.bytes);
    else if (type === 7) { v.skip(2); Object.assign(h, byAbility(v.u16(), 16, 4 | 8, 32)); }
    else if (type === 8) { const n = v.u8(); if (n === 5 && v.u8() === 1) h.address = v.v4(); }
  }
  return h.mac ? [h] : [];
}

export function cdp(p: Packet): Hint[] {
  const c = new Cursor(p.payload), h: Hint = { ...(p.macFrom && { mac: p.macFrom }), from: "CDP", weight: 7 };
  c.skip(12);
  while (c.left >= 4) {
    const type = c.u16(), n = c.u16() - 4, v = new Cursor(c.take(n));
    if (type === 1) h.name = text(v.bytes); else if (type === 6) h.model = text(v.bytes); else if (type === 4) Object.assign(h, byAbility(v.u32(), 1, 8 | 2, 128));
  }
  return [h];
}

export function spanningTree(p: Packet): Hint[] {
  const c = new Cursor(p.payload);
  c.skip(3);
  if (c.u16() !== 0) return [];
  // The sender's own address often is that of a port, so the bridge's is taken from the message.
  c.skip(3);
  c.skip(2 + 6 + 4 + 2);
  const mac = c.mac(), port = p.macFrom;
  // Ports have addresses next to that of their bridge. Anything else could be somebody who pretends.
  return [{ mac, ...(port && port !== mac && port.slice(0, 14) === mac.slice(0, 14) && { also: port }), kind: "network", service: "takes part in the network's spanning tree", from: "Spanning tree", weight: 6 }];
}
