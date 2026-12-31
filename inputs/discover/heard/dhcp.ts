import { Cursor, text } from "../../lib/packets.ts";
import type { Packet } from "../../lib/packets.ts";
import type { Hint } from "../hint.ts";

/** Systems ask for typical lists of options. */
const HABITS: [RegExp, Partial<Hint>][] = [
  [/^1,3,6,15,31,33,43,44,46,47,119,121,249,252/, { os: "Windows", kind: "computer" }], [/^1,15,3,6,44,46,47,31,33,121,249,43/, { os: "Windows", kind: "computer" }],
  [/^1,121,3,6,15,(108,)?(114,)?119,(162,)?252(,95,44,46)?/, { os: "an Apple system" }],
  [/^1,3,6,15,26,28,51,58,59,43/, { os: "Android", kind: "phone" }], [/^1,(28,)?2,3,15,6,(119,)?12/, { os: "Linux" }],
];
const VENDORS: [RegExp, Partial<Hint>][] = [
  [/^MSFT/, { os: "Windows", kind: "computer" }], [/^android-dhcp/i, { os: "Android", kind: "phone" }], [/roku/i, { kind: "media", maker: "Roku" }], [/^udhcp/i, { os: "a small Linux" }],
  [/^dhcpcd/i, { os: "Linux" }], [/hewlett|hp (laser|office|color)|epson|brother|canon/i, { kind: "printer" }], [/ubnt|unifi|cisco ap|aruba/i, { kind: "network" }], [/playstation|xbox|nintendo/i, { kind: "media" }],
];

export function dhcp(p: Packet): Hint[] {
  const c = new Cursor(p.payload), op = c.u8();
  if (c.u8() !== 1 || c.u8() !== 6) return [];
  c.skip(9);
  const own = c.v4(), given = c.v4();
  c.skip(8);
  const mac = c.mac();
  c.at = 236;
  if (c.u32() !== 0x63825363) return [];
  const o = new Map<number, Uint8Array>();
  while (c.left > 0) { const k = c.u8(); if (k === 255) break; if (k) o.set(k, c.take(c.u8())); }
  const said = (k: number) => { const b = o.get(k); return b?.length ? text(b).replace(/\0+$/, "") : undefined; }, address = (k: number) => { const b = o.get(k); return b && b.length >= 4 ? Array.from(b.subarray(0, 4)).join(".") : undefined; };
  const kind = o.get(53)?.[0], hints: Hint[] = [], none = "0.0.0.0";

  if (op === 2) { // from the server: 2 offers, 5 agrees
    if (kind === 5 && given !== none) hints.push({ mac, address: given, from: "DHCP", weight: 6 });
    if (p.from && address(54) === p.from) hints.push({ address: p.from, service: "gives out addresses (DHCP)", from: "DHCP", weight: 8, ...(p.macFrom && { mac: p.macFrom }) });
    const router = address(3);
    if (router) hints.push({ address: router, kind: "router", service: "is the way out of this network", from: "DHCP", weight: 9 });
    return hints;
  }
  const at = own !== none ? own : kind === 3 ? address(50) : undefined, name = said(12), vendor = said(60), wants = o.get(55), fqdn = o.get(81);
  const habit = wants && HABITS.find(([r]) => r.test(Array.from(wants).join(",")))?.[1], brand = vendor && VENDORS.find(([r]) => r.test(vendor))?.[1];
  hints.push({ mac, ...(at && { address: at }), ...habit, ...brand, ...(name ? { name } : fqdn && fqdn.length > 3 ? { name: text(fqdn.subarray(3)).split(".")[0]! } : {}), from: "DHCP", weight: brand ? 6 : 4 });
  return hints;
}
