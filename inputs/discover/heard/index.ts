/** Which parser reads which packet. */
import type { Packet } from "../../lib/packets.ts";
import type { Hint } from "../hint.ts";
import { arp } from "./arp.ts";
import { dhcp } from "./dhcp.ts";
import { bonjour, llmnr } from "./dns.ts";
import { icmp6 } from "./icmp6.ts";
import { cdp, lldp, spanningTree } from "./link.ts";
import { ssdp } from "./ssdp.ts";
import { netbios, wsDiscovery } from "./windows.ts";

function choose(p: Packet): Hint[] {
  if (p.type === 0x0806) return arp(p);
  if (p.type === 0x88cc) return lldp(p);
  if (p.type === 0) {
    const b = p.payload;
    if (b[0] === 0x42 && b[1] === 0x42) return spanningTree(p);
    if (b[0] === 0xaa && b[3] === 0 && b[4] === 0 && b[5] === 0x0c && b[6] === 0x20 && b[7] === 0) return cdp(p);
  }
  if (p.transport === 58) return icmp6(p);
  if (p.transport === 17) {
    const on = (n: number) => p.portTo === n || p.portFrom === n;
    if (on(67) && on(68)) return dhcp(p);
    if (on(5353)) return bonjour(p);
    if (on(5355)) return llmnr(p);
    if (on(1900)) return ssdp(p);
    if (on(137) || on(138)) return netbios(p);
    if (on(3702)) return wsDiscovery(p);
  }
  return [];
}

/** What a packet says about devices. A damaged or hostile one says at most that its sender exists. */
export function heard(p: Packet): Hint[] {
  let hints: Hint[] = [];
  try { hints = choose(p); } catch { /* not what it claimed to be */ }
  if (!hints.length && p.macFrom && p.from && p.from !== "0.0.0.0" && p.from !== "::") hints = [{ mac: p.macFrom, address: p.from, from: "a broadcast", weight: 1 }];
  return hints;
}
