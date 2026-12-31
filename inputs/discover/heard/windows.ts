/** NetBIOS names, and WS-Discovery: how Windows machines, printers and cameras announce themselves. */
import type { HostKind } from "../../../engine/src/facts.ts";
import { Cursor, text } from "../../lib/packets.ts";
import type { Packet } from "../../lib/packets.ts";
import type { Hint } from "../hint.ts";

/** Each letter is written as two, from A to P. The 16th says what the name is for. */
export function netbiosName(c: Cursor): { name: string; use: number } {
  if (c.u8() !== 32) throw new RangeError("not a NetBIOS name");
  const b = c.take(32), out = Array.from({ length: 16 }, (_, i) => ((b[2 * i]! - 65) << 4) | (b[2 * i + 1]! - 65));
  while (c.u8()) c.skip(c.bytes[c.at - 1]!);
  if (out.some((x) => x < 0 || x > 255)) throw new RangeError("not a NetBIOS name");
  return { name: text(Uint8Array.from(out.slice(0, 15))).replace(/[\0 ]+$/, ""), use: out[15]! };
}

export function netbios(p: Packet): Hint[] {
  const base = { ...(p.macFrom && { mac: p.macFrom }), ...(p.from && { address: p.from }), from: "NetBIOS" }, c = new Cursor(p.payload), just = [{ ...base, weight: 1 }];
  if (p.portTo === 138 || p.portFrom === 138) { // a message, with the sender's name in it
    c.skip(14);
    const { name, use } = netbiosName(c);
    return use === 0 || use === 0x20 ? [{ ...base, name, kind: "computer", service: "speaks Windows networking", weight: 5 }] : just;
  }
  c.skip(2);
  const kind = (c.u16() >> 11) & 15, asked = c.u16();
  c.skip(6);
  if (!asked || (kind !== 5 && kind !== 6 && kind !== 8)) return just; // only those who claim a name say who they are
  const { name, use } = netbiosName(c);
  c.skip(4);
  if (c.left < 12) return just;
  c.skip(2 + 4 + 4 + 2);
  const group = (c.u16() & 0x8000) !== 0;
  return !group && (use === 0 || use === 0x20) ? [{ ...base, name, kind: "computer", service: "speaks Windows networking", weight: 5 }] : just;
}

const TYPES: [RegExp, string, HostKind, number][] = [[/PrintDeviceType|PrinterServiceType/, "offers printing", "printer", 8], [/ScannerServiceType|ScanDeviceType/, "offers scanning", "printer", 6], [/NetworkVideoTransmitter/, "is a network camera", "home", 9], [/pub:Computer|:Computer\b/, "is a Windows computer", "computer", 7]];
export function wsDiscovery(p: Packet): Hint[] {
  const base = { ...(p.macFrom && { mac: p.macFrom }), ...(p.from && { address: p.from }), from: "WS-Discovery" }, xml = text(p.payload.subarray(0, 8000));
  const types = xml.match(/<(?:\w+:)?Types[^>]*>([^<]{0,500})/)?.[1] ?? "", scopes = xml.match(/<(?:\w+:)?Scopes[^>]*>([^<]{0,2000})/)?.[1] ?? "", probe = /\/(Probe|Resolve)<\//.test(xml), t = probe ? undefined : TYPES.find(([r]) => r.test(types));
  const scope = (k: string) => { const v = scopes.match(new RegExp(`onvif://www\\.onvif\\.org/${k}/(\\S+)`))?.[1]; try { return v && decodeURIComponent(v); } catch { return undefined; } }, name = scope("name"), model = scope("hardware");
  return [{ ...base, ...(t && { service: t[1], kind: t[2] }), ...(name && { name }), ...(model && { model }), weight: t?.[3] ?? 1 }];
}
