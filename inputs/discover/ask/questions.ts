/** What is sent, and what comes back. */
import { Cursor, macText, text } from "../../lib/packets.ts";
import type { Hint } from "../hint.ts";

const u16 = (n: number) => [(n >> 8) & 255, n & 255];
const dnsName = (name: string) => [...name.split(".").flatMap((l) => [l.length, ...Buffer.from(l)]), 0];

/** Asks for pointers over multicast DNS, with the wish for a direct answer. */
export const bonjourQuestion = (names: string[]) => Uint8Array.from([0, 0, 0, 0, ...u16(names.length), 0, 0, 0, 0, 0, 0, ...names.flatMap((n) => [...dnsName(n), 0, 12, 0x80, 1])]);
export const BONJOUR_SERVICES = ["_ipp._tcp", "_googlecast._tcp", "_airplay._tcp", "_hap._tcp", "_matter._tcp", "_workstation._tcp", "_device-info._tcp", "_smb._tcp", "_ssh._tcp", "_http._tcp", "_spotify-connect._tcp", "_androidtvremote2._tcp", "_home-assistant._tcp", "_esphomelib._tcp", "_apple-mobdev2._tcp"].map((s) => `${s}.local`);

export const ssdpQuestion = () => Buffer.from('M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ssdp:all\r\n\r\n');
export const wsQuestion = (id: string) => Buffer.from(`<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:a="http://schemas.xmlsoap.org/ws/2004/08/addressing" xmlns:d="http://schemas.xmlsoap.org/ws/2005/04/discovery"><s:Header><a:Action>http://schemas.xmlsoap.org/ws/2005/04/discovery/Probe</a:Action><a:MessageID>urn:uuid:${id}</a:MessageID><a:To>urn:schemas-xmlsoap-org:ws:2005:04:discovery</a:To></s:Header><s:Body><d:Probe/></s:Body></s:Envelope>`);

/** "Which names do you have?", in the way of Windows. */
export const netbiosQuestion = () => Uint8Array.from([0x13, 0x37, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 32, 67, 75, ...Array(30).fill(65), 0, 0, 33, 0, 1]);
export function netbiosAnswer(address: string, bytes: Uint8Array): Hint[] {
  try {
    const c = new Cursor(bytes);
    c.skip(12);
    while (c.u8()) c.skip(bytes[c.at - 1]!);
    c.skip(10);
    const count = c.u8();
    let name: string | undefined, shares = false;
    for (let i = 0; i < count; i++) {
      const n = text(c.take(15)).replace(/[\0 ]+$/, ""), use = c.u8(), group = (c.u16() & 0x8000) !== 0;
      if (!group && use === 0) name ??= n;
      if (!group && use === 0x20) shares = true;
    }
    const mac = macText(c.take(6)), real = mac !== "00:00:00:00:00:00"; // Samba leaves it empty
    return [{ address, ...(real && { mac }), ...(name && { name }), kind: "computer", service: shares ? "shares files with Windows" : "speaks Windows networking", from: "NetBIOS", weight: 5 }];
  } catch { return []; }
}

/** The description a UPnP device gives of itself. */
export function describes(address: string, xml: string): Hint[] {
  const field = (n: string) => xml.match(new RegExp(`<${n}>([^<]{1,200})</${n}>`))?.[1]?.replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"');
  const name = field("friendlyName"), model = field("modelName"), maker = field("manufacturer");
  return name || model || maker ? [{ address, ...(name && { name }), ...(model && { model }), ...(maker && { maker }), from: "UPnP", weight: 6 }] : [];
}

/** What an open port and the page behind it say. */
export const PORTS = [22, 80, 443, 3000, 8080, 8123, 9100, 32400];
const PAGES: [RegExp, Partial<Hint>][] = [[/home assistant/i, { kind: "server", service: "runs Home Assistant" }], [/pi-hole/i, { kind: "server", service: "runs Pi-hole" }], [/ntopng/i, { service: "runs ntopng" }], [/nagios/i, { service: "runs Nagios" }], [/plex/i, { kind: "server", service: "runs Plex" }],
  [/synology|qnap|truenas|unraid|openmediavault/i, { kind: "storage", service: "stores files" }], [/printer|laserjet|officejet|epson|brother/i, { kind: "printer", service: "has a printer's web page" }], [/netgear|openwrt|unifi|fritz!box|router|procurve|switch/i, { kind: "network", service: "has network gear's web page" }], [/octoprint/i, { service: "runs OctoPrint" }], [/proxmox|esxi/i, { kind: "server", service: "runs virtual machines" }]];
export function pageSays(address: string, port: number, title: string | undefined, server: string | undefined, certificate: string | undefined): Hint[] {
  if (title && /^\s*(\d{3}\b|error|moved|document moved|not found|index|redirect)/i.test(title)) title = undefined; // says nothing about the device
  const all = `${title ?? ""} ${server ?? ""}`, t = PAGES.find(([r]) => r.test(all))?.[1], own = certificate && !certificate.includes("*") && /^[a-z0-9.-]+$/i.test(certificate) ? certificate : undefined;
  return [{ address, service: `has a web page on port ${port}${title ? `, "${title.trim().slice(0, 60)}"` : ""}`, from: "asking", weight: 2 }, ...(t ? [{ address, ...t, from: "its web page", weight: 6 }] : []), ...(own ? [{ address, name: own, from: "its certificate", weight: 3 }] : [])];
}
export const portSays = (address: string, port: number): Hint[] => (port === 9100 ? [{ address, kind: "printer", service: "takes print jobs on port 9100", from: "asking", weight: 7 }] : port === 22 ? [{ address, service: "accepts SSH", from: "asking", weight: 2 }] : []);
