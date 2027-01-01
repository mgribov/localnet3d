/** Bonjour (mDNS, DNS-SD) and LLMNR: devices that announce their names and services themselves. */
import type { HostKind } from "../../../engine/src/facts.ts";
import { Cursor, text } from "../../lib/packets.ts";
import type { Packet } from "../../lib/packets.ts";
import type { Hint } from "../hint.ts";

export interface Answer { name: string; type: number; to?: string; pairs?: string[] }

/** A name, which may continue elsewhere in the message. A broken or hostile one could point at itself, so jumps are counted. */
export function nameAt(c: Cursor): string {
  const labels: string[] = [];
  let back = -1, jumps = 0, length = 0;
  for (;;) {
    const n = c.u8();
    if (!n) break;
    if (n >= 0xc0) {
      const to = ((n & 0x3f) << 8) | c.u8();
      if (back < 0) back = c.at;
      if (++jumps > 20 || to >= c.bytes.length) throw new RangeError("bad name");
      c.at = to;
    } else {
      if (n > 63 || (length += n + 1) > 255) throw new RangeError("bad name");
      labels.push(text(c.take(n)));
    }
  }
  if (back >= 0) c.at = back;
  return labels.join(".");
}

export function readDns(payload: Uint8Array): { response: boolean; questions: string[]; answers: Answer[] } {
  const c = new Cursor(payload);
  c.skip(2);
  const response = (c.u16() & 0x8000) !== 0, [q, a, n, x] = [c.u16(), c.u16(), c.u16(), c.u16()], questions: string[] = [], answers: Answer[] = [];
  try {
    for (let i = 0; i < Math.min(q, 60); i++) { questions.push(nameAt(c)); c.skip(4); }
    for (let i = 0; i < Math.min(a + n + x, 200); i++) {
      const name = nameAt(c), type = c.u16();
      c.skip(6);
      const end = c.u16() + c.at, r: Answer = { name, type };
      if (end > payload.length) break;
      if (type === 1) r.to = c.v4();
      else if (type === 28) r.to = c.v6();
      else if (type === 12) r.to = nameAt(c);
      else if (type === 33) { c.skip(6); r.to = nameAt(c); }
      else if (type === 16) { r.pairs = []; while (c.at < end && r.pairs.length < 60) r.pairs.push(text(c.take(Math.min(c.u8(), end - c.at)))); }
      answers.push(r);
      c.at = end;
    }
  } catch { /* what came before the damage still counts */ }
  return { response, questions, answers };
}

/** service type -> what it says about the device */
const SERVICES: Record<string, { does: string; kind?: HostKind; weight: number }> = {
  _ipp: { does: "offers printing", kind: "printer", weight: 9 }, _ipps: { does: "offers printing", kind: "printer", weight: 9 }, _printer: { does: "offers printing", kind: "printer", weight: 9 }, "_pdl-datastream": { does: "offers printing", kind: "printer", weight: 9 },
  _scanner: { does: "offers scanning", kind: "printer", weight: 6 }, _uscan: { does: "offers scanning", kind: "printer", weight: 6 },
  _googlecast: { does: "plays media (Chromecast)", kind: "media", weight: 9 }, _androidtvremote2: { does: "is an Android TV", kind: "media", weight: 9 }, _airplay: { does: "receives AirPlay", weight: 3 }, _raop: { does: "receives AirPlay", weight: 3 },
  "_spotify-connect": { does: "plays Spotify", kind: "media", weight: 6 }, _sonos: { does: "is a Sonos speaker", kind: "media", weight: 9 }, _roku: { does: "is a Roku", kind: "media", weight: 9 }, _rsp: { does: "plays media", kind: "media", weight: 6 },
  _hap: { does: "is a HomeKit device", kind: "home", weight: 7 }, _homekit: { does: "controls HomeKit", weight: 2 }, _matter: { does: "is a Matter device", kind: "home", weight: 8 }, _matterc: { does: "is a Matter device", kind: "home", weight: 8 }, _matterd: { does: "is a Matter device", kind: "home", weight: 8 },
  _hue: { does: "is a Hue bridge", kind: "home", weight: 9 }, _esphomelib: { does: "runs ESPHome", kind: "home", weight: 9 }, _tplink: { does: "is a TP-Link smart device", kind: "home", weight: 8 }, _wled: { does: "controls lights (WLED)", kind: "home", weight: 9 }, _shelly: { does: "is a Shelly device", kind: "home", weight: 9 },
  "_home-assistant": { does: "runs Home Assistant", kind: "server", weight: 9 }, _workstation: { does: "is a workstation", kind: "computer", weight: 4 }, _smb: { does: "shares files", weight: 2 }, _afpovertcp: { does: "shares files", weight: 2 }, _adisk: { does: "keeps Time Machine backups", kind: "server", weight: 4 },
  _ssh: { does: "accepts SSH", weight: 2 }, "_sftp-ssh": { does: "accepts SFTP", weight: 2 }, _rfb: { does: "shares its screen", weight: 3 }, _http: { does: "has a web page", weight: 1 }, "_apple-mobdev2": { does: "is an iPhone or iPad", kind: "phone", weight: 8 }, _amzn: { does: "is an Amazon device", kind: "media", weight: 7 },
  "_nvstream": { does: "streams games", kind: "computer", weight: 6 }, _axis: { does: "is a camera", kind: "camera", weight: 8 }, _rtsp: { does: "sends video", kind: "camera", weight: 4 },
};
const MODELS: [RegExp, HostKind][] = [[/^(MacBook|iMac|Macmini|MacPro|Mac\d|Mac1)/i, "computer"], [/^(iPhone|iPad|iPod|Pixel|SM-)/i, "phone"], [/^(AppleTV|AudioAccessory|HomePod|Chromecast|BRAVIA|Nest (Mini|Hub|Audio)|Google (Home|Nest))/i, "media"], [/^(Xserve|TimeCapsule)/i, "server"]];
/** HomeKit's own categories */
const HOMEKIT: Record<string, HostKind> = { "2": "network", "31": "media", "33": "network", "35": "media", "36": "media", "24": "media", "26": "media" };

const tail = /(\._(tcp|udp))?\.local$/i;
export function bonjour(p: Packet): Hint[] {
  const { response, answers } = readDns(p.payload), base = { ...(p.macFrom && { mac: p.macFrom }), ...(p.from && { address: p.from }) };
  if (!response) return p.from ? [{ ...base, from: "Bonjour", weight: 1 }] : [];
  // A repeater passes on the names of others. Only names that lead to the sender are its own.
  const addresses = answers.filter((a) => (a.type === 1 || a.type === 28) && a.to), mine = addresses.filter((a) => a.to === p.from);
  if (addresses.length && !mine.length && p.from) return [{ ...base, from: "Bonjour", weight: 1 }];
  const names = new Set(mine.map((a) => a.name)), others = new Set(addresses.map((a) => a.name).filter((n) => !names.has(n)));
  const foreign = new Set(answers.filter((a) => a.type === 33 && others.has(a.to ?? "")).map((a) => a.name)), hints: Hint[] = [], done = new Set<string>();
  const add = (h: Partial<Hint> & { weight: number }) => { const key = JSON.stringify(h); if (!done.has(key)) { done.add(key); hints.push({ ...base, from: "Bonjour", ...h }); } };
  for (const n of names) add({ name: n.replace(tail, ""), weight: 6 });

  // In each smart home a Matter device belongs to, it goes by the number of that home and its own in it.
  for (const a of answers) for (const n of [a.name, a.to]) { const m = /^([0-9a-f]{16}-[0-9a-f]{16})\._matter\._tcp\.local$/i.exec(n ?? ""); if (m && !foreign.has(n!)) add({ alias: `matter:${m[1]!.toLowerCase()}`, weight: 8 }); }

  for (const a of answers) {
    if (foreign.has(a.name) || foreign.has(a.to ?? "")) continue;
    const type = (a.type === 12 && a.to?.endsWith(a.name) ? a.name : a.name).toLowerCase().match(/(?:^|\.)(_[a-z0-9-]+)\._(?:tcp|udp)\.local$/)?.[1];
    if (!type) continue;
    const s = SERVICES[type] ?? (type.startsWith("_amzn") ? SERVICES._amzn : undefined);
    if (s && a.type !== 16) add({ service: s.does, ...(s.kind && { kind: s.kind }), weight: s.weight });
    if (a.type !== 16) continue;
    const t = new Map((a.pairs ?? []).map((x) => { const i = x.indexOf("="); return [x.slice(0, i < 0 ? undefined : i).toLowerCase(), i < 0 ? "" : x.slice(i + 1)]; }));
    const model = t.get("md") ?? t.get("model") ?? t.get("ty") ?? t.get("am") ?? t.get("rpmd"), kind = model && MODELS.find(([r]) => r.test(model))?.[1], friendly = t.get("fn");
    if (model) add({ model, ...(kind && { kind }), weight: kind ? 9 : 5 });
    // Apple's computers receive AirPlay too, but those say so in their model.
    if ((type === "_airplay" || type === "_raop") && model && !kind) add({ kind: "media", service: "is a screen or speaker with AirPlay", weight: 6 });
    if (friendly) add({ name: friendly, weight: 8 });
    if (type === "_hap" && HOMEKIT[t.get("ci") ?? ""]) add({ kind: HOMEKIT[t.get("ci")!]!, weight: 8 });
  }
  return hints.length ? hints : p.from ? [{ ...base, from: "Bonjour", weight: 1 }] : [];
}

export function llmnr(p: Packet): Hint[] {
  const { response, answers } = readDns(p.payload), base = { ...(p.macFrom && { mac: p.macFrom }), ...(p.from && { address: p.from }), from: "LLMNR" };
  const own = response ? answers.find((a) => a.to === p.from)?.name : undefined;
  return [{ ...base, ...(own && { name: own }), weight: own ? 5 : 1 }];
}
