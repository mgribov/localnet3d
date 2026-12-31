import { Cursor } from "../../lib/packets.ts";
import type { Packet } from "../../lib/packets.ts";
import type { Hint } from "../hint.ts";

export function icmp6(p: Packet): Hint[] {
  const c = new Cursor(p.payload), type = c.u8(), base = { ...(p.macFrom && { mac: p.macFrom }), from: "IPv6" };
  c.skip(3);
  if (type === 136) { // "this address is mine"
    c.skip(4);
    const address = c.v6();
    let mac: string | undefined;
    while (c.left >= 8) { const kind = c.u8(), n = c.u8() * 8 - 2; if (n < 6) break; const v = new Cursor(c.take(n)); if (kind === 2) mac = v.mac(); }
    return mac && mac !== p.macFrom ? [] : [{ ...base, address, weight: 5 }];
  }
  if (!p.from || p.from === "::") return [];
  if (type === 134) return [{ ...base, address: p.from, kind: "router", service: "is a way out for IPv6", weight: 7 }];
  return [{ ...base, address: p.from, weight: 3 }];
}
