/** Reads what Linux reports about its Bluetooth adapter, and takes out only what devices announce to everybody. Everything here comes from strangers. */
import type { NearKind } from "../../engine/src/nearby.ts";
import { clean } from "../../engine/src/text.ts";

export const MONITOR = 254;
export interface Heard { address: string; changing: boolean; rssi: number; name?: string; maker?: string; kind: NearKind; beacon?: string }

/** From the public list of the Bluetooth SIG, only those that are common in homes. */
const MAKERS: Record<number, string> = { 0x0001: "Nokia", 0x0002: "Intel", 0x0006: "Microsoft", 0x000a: "Qualcomm", 0x000d: "Texas Instruments", 0x000f: "Broadcom", 0x0046: "MediaTek", 0x004c: "Apple", 0x0057: "Harman", 0x0059: "Nordic Semiconductor", 0x0065: "HP", 0x0067: "GN Hearing", 0x006b: "Polar", 0x0075: "Samsung", 0x0087: "Garmin", 0x0089: "GN Hearing", 0x009e: "Bose", 0x00c4: "LG", 0x00cc: "Beats", 0x00cd: "Microchip", 0x00d2: "Dialog", 0x00e0: "Google", 0x0103: "Bang & Olufsen", 0x012d: "Sony", 0x0131: "Cypress", 0x0157: "Huami", 0x0171: "Amazon", 0x01a9: "Canon", 0x01ab: "Meta", 0x01da: "Logitech", 0x0201: "Tile", 0x0224: "Comcast", 0x027d: "Huawei", 0x02e5: "Espressif", 0x0310: "SGL", 0x038f: "Xiaomi", 0x0494: "Sennheiser", 0x0499: "Ruuvi", 0x0553: "Nintendo", 0x05a7: "Sonos", 0x0600: "Signify", 0x067c: "Tile", 0x0822: "Adafruit", 0x08c3: "Chipolo", 0x0969: "SwitchBot" };
/** Services that say what a device is. */
const SERVICES: Record<number, [NearKind, string?]> = { 0x1812: ["input"], 0x180d: ["wearable"], 0x1816: ["wearable"], 0x1826: ["wearable"], 0x181a: ["sensor"], 0x1809: ["sensor"], 0x184e: ["audio"], 0x1844: ["audio"], 0xfe2c: ["audio"], 0xfd5a: ["tracker", "Samsung"], 0xfd59: ["tracker", "Samsung"], 0xfeed: ["tracker", "Tile"], 0xfe33: ["tracker", "Chipolo"], 0xfcb2: ["tracker"], 0xfeaa: ["beacon"], 0xfff6: ["home"], 0xfe95: ["home", "Xiaomi"], 0xfe9f: ["phone", "Google"], 0xfef3: ["phone", "Google"], 0xfcf1: ["phone", "Google"], 0xfe0f: ["home", "Signify"], 0xfe07: ["audio", "Sonos"], 0xec88: ["sensor", "Govee"] };
const NAMES: [RegExp, NearKind, string?][] = [[/^GVH|^Govee/i, "sensor", "Govee"], [/^Ruuvi/i, "sensor", "Ruuvi"], [/buds|airpods|headphone|^(WH|WF)-|soundcore|^LE-Bose|jbl/i, "audio"], [/watch|band\b|fitbit|versa|charge \d|garmin|forerunner/i, "wearable"], [/iphone|pixel|galaxy s|android/i, "phone"], [/macbook|imac|laptop|desktop-/i, "computer"], [/\btv\b|bravia|roku|\[tv\]/i, "media"], [/keyboard|mouse|\bmx \w/i, "input"], [/thermo|hygro/i, "sensor"]];
/** The looks of classic announcements */
const LOOKS: Record<number, NearKind> = { 1: "phone", 2: "computer", 3: "wearable", 5: "media", 8: "tracker", 12: "sensor", 13: "wearable", 15: "input", 37: "audio" };
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

export function announcement(address: string, /** 0 is a fixed one that was given out, and others are made up */ type: number, rssi: number, data: Uint8Array): Heard {
  // Of the made-up ones, those that start with the bits 11 stay the same, and the others are changed every few minutes.
  const out: Heard = { address, changing: (type & 1) === 1 && parseInt(address.slice(0, 2), 16) >> 6 !== 3, rssi, kind: "unknown" };
  const is = (kind: NearKind | undefined, maker?: string) => { if (kind && out.kind === "unknown") out.kind = kind; if (maker) out.maker ??= maker; };
  for (let i = 0; i + 1 < data.length && data[i]; i += 1 + data[i]!) {
    const t = data[i + 1]!, d = data.subarray(i + 2, i + 1 + data[i]!), u16 = (k: number) => d[k]! | (d[k + 1]! << 8);
    if (i + 1 + data[i]! > data.length) break; // cut short
    if (t === 0xff && d.length >= 2) {
      const id = u16(0);
      if (id === 0x4c && d[2] === 0x02 && d.length >= 25) { // an iBeacon, which anybody can send, whatever its maker
        const u = hex(d.subarray(4, 20)); out.beacon = `${u.slice(0, 8)}-${u.slice(8, 12)}-${u.slice(12, 16)}-${u.slice(16, 20)}-${u.slice(20)}`;
      } else if (id === 0x4c) { out.maker ??= "Apple"; is(({ 0x12: "tracker", 0x07: "audio", 0x06: "home", 0x09: "media" } as Record<number, NearKind>)[d[2]!]); }
      else { is(id === 0x0499 ? "sensor" : undefined, MAKERS[id]); }
    } else if (t === 2 || t === 3) for (let k = 0; k + 1 < d.length; k += 2) { const s = SERVICES[u16(k)]; if (s) is(...s); }
    else if (t === 0x16 && d.length >= 2) { const s = SERVICES[u16(0)]; if (s) is(...s); }
    else if (t === 8 || t === 9) { const n = clean(new TextDecoder().decode(d), 40); if (n) out.name = n; }
    else if (t === 0x19 && d.length >= 2) is(LOOKS[u16(0) >> 6]);
  }
  const named = out.name ? NAMES.find(([r]) => r.test(out.name!)) : undefined;
  if (named) { out.kind = named[1]; if (named[2]) out.maker ??= named[2]; }
  if (out.kind === "unknown" && out.beacon) out.kind = "beacon";
  return out;
}

/** One record of the adapter's log. Only reports about announcements are looked at, and connections are none of them. */
export function readMonitor(b: Uint8Array): Heard[] {
  const out: Heard[] = [], v = new DataView(b.buffer, b.byteOffset, b.length), mac = (at: number) => Array.from(b.subarray(at, at + 6)).reverse().map((x) => x.toString(16).padStart(2, "0")).join(":");
  try {
    if (b.length < 8 || v.getUint16(2) !== 3 || b[4] !== 0x3e) return out;
    const sub = b[6]!, n = b[7]!;
    let i = 8;
    if (sub === 0x02) for (let k = 0; k < n; k++) { const len = b[i + 8]!; if (i + 10 + len > b.length) break; out.push(announcement(mac(i + 2), b[i + 1]!, v.getInt8(i + 9 + len), b.subarray(i + 9, i + 9 + len))); i += 10 + len; }
    else if (sub === 0x0d) for (let k = 0; k < n; k++) { const len = b[i + 23]!; if (i + 24 + len > b.length) break; if (b[i + 2] !== 0xff) out.push(announcement(mac(i + 3), b[i + 2]!, v.getInt8(i + 13), b.subarray(i + 24, i + 24 + len))); i += 24 + len; }
  } catch { /* cut short */ }
  return out.filter((h) => h.rssi !== 127 && h.rssi <= 20);
}
