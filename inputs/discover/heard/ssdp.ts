import type { HostKind } from "../../../engine/src/facts.ts";
import { text } from "../../lib/packets.ts";
import type { Packet } from "../../lib/packets.ts";
import type { Hint } from "../hint.ts";

const TYPES: [RegExp, string, HostKind | undefined, number][] = [
  [/InternetGatewayDevice|WANIPConnection/i, "is an internet router (UPnP)", "router", 8], [/roku:ecp/i, "is a Roku", "media", 9], [/MediaRenderer|dial-multiscreen/i, "plays media (UPnP)", "media", 7], [/ZonePlayer/i, "is a Sonos speaker", "media", 9],
  [/MediaServer/i, "serves media (UPnP)", "server", 5], [/WLANAccessPoint|wfadevice/i, "is a Wi-Fi access point", "network", 6], [/Printer/i, "offers printing", "printer", 8], [/hue|Basic:1.*IpBridge/i, "is a Hue bridge", "home", 7], [/Belkin/i, "is a Wemo device", "home", 8],
];
const SERVERS: [RegExp, Partial<Hint>][] = [[/Windows/i, { os: "Windows", kind: "computer" }], [/Roku/i, { kind: "media", maker: "Roku" }], [/Tizen|SEC_HHP|webOS|BRAVIA|Vizio/i, { kind: "media" }], [/IpBridge/i, { kind: "home", service: "is a Hue bridge" }]];

/** `location` leads to a description, which may only be fetched when asking is allowed. */
export function ssdp(p: Packet): (Hint & { location?: string })[] {
  const lines = text(p.payload.subarray(0, 3000)).split(/\r?\n/), first = lines[0] ?? "", base = { ...(p.macFrom && { mac: p.macFrom }), ...(p.from && { address: p.from }), from: "UPnP" };
  if (!/^(NOTIFY|M-SEARCH|HTTP)/.test(first)) return [];
  const h = new Map(lines.slice(1, 40).map((l) => { const i = l.indexOf(":"); return [l.slice(0, i).trim().toLowerCase(), l.slice(i + 1).trim()] as const; }));
  const server = h.get("server") ?? h.get("user-agent") ?? "", brand = SERVERS.find(([r]) => r.test(server))?.[1];
  if (first.startsWith("M-SEARCH")) return [{ ...base, ...brand, weight: brand ? 3 : 1 }];
  const what = `${h.get("nt") ?? h.get("st") ?? ""} ${h.get("usn") ?? ""}`, t = TYPES.find(([r]) => r.test(what)), location = h.get("location");
  // The description has to be on the device that speaks, or it would send us elsewhere.
  const own = location && URL.canParse(location) && new URL(location).hostname === p.from ? location : undefined;
  return [{ ...base, ...brand, ...(t && { service: t[1], ...(t[2] && { kind: t[2] }) }), weight: t?.[3] ?? (brand ? 5 : 1), ...(own && { location: own }) }];
}
