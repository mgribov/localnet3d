/** What ntopng 5 and later answer, turned into facts. */
import { byPorts } from "../lib/protocols.ts";
import { sortAddresses, toNumber } from "../../engine/src/addresses.ts";
import type { End, HostFact, HostKind, TrafficFact } from "../../engine/src/facts.ts";

interface Side { ip: string; port: number; name?: string }
export interface Flow {
  key: string; hash_id: string; bytes: number; first_seen: number; last_seen: number; client: Side; server: Side;
  protocol: { l4: string; l7: string }; breakdown?: { cli2srv: number; srv2cli: number };
}

/** A name worth showing. ntopng cuts long names off, repeats addresses as names, and passes on names no person gave. */
export function cleanName(raw: string | undefined): string | undefined {
  const name = raw?.replace(/\s*\[.*$/, "").trim();
  if (!name || name.includes("…") || name.startsWith("!") || toNumber(name.toLowerCase()) !== undefined) return undefined;
  if (/^[0-9a-f-]{24,}$/i.test(name) || /^([0-9a-f]{2}[:_-]){5}[0-9a-f]{2}$/i.test(name)) return undefined;
  return name;
}

const TRANSPORT: Record<string, TrafficFact["transport"]> = { TCP: "tcp", UDP: "udp", ICMP: "icmp", "IPv6-ICMP": "icmp" };
/** "TooEarly" is ntopng's word for a conversation it has seen too few packets of, such as an idle one that only says it is still there. */
const protocolOf = (f: Flow) => (/^(unknown|too ?early)?$/i.test(f.protocol.l7 ?? "") ? byPorts(f.protocol.l4 === "TCP" ? 6 : f.protocol.l4 === "UDP" ? 17 : 0, f.client.port, f.server.port) : f.protocol.l7);
const end = (s: Side): End => ({ address: s.ip.toLowerCase(), ...(s.port > 0 && { port: s.port }) });

/** Remembers totals, because ntopng only knows how much a conversation has carried so far. */
export class FlowReader {
  private before = new Map<string, { bytes: number; seen: number }>();
  private last = 0;

  /** The amounts since the last reading. The first reading has none. */
  read(flows: Flow[], source: string, at: number): TrafficFact[] {
    const facts: TrafficFact[] = [], from = this.last;
    for (const f of flows) {
      const id = `${f.key}-${f.hash_id}`, old = this.before.get(id);
      this.before.set(id, { bytes: f.bytes, seen: at });
      if (!from) continue;
      // A smaller total means that ntopng used the id again. New conversations count from their start.
      let amount = old && f.bytes >= old.bytes ? f.bytes - old.bytes : 0;
      if (!old || f.bytes < old.bytes) amount = f.first_seen * 1000 >= from - 2000 ? f.bytes : 0;
      if (!amount) continue;
      const sent = (f.breakdown?.cli2srv ?? 50) / 100;
      facts.push({
        fact: "traffic", source, at, id, from, to: at, a: end(f.client), b: end(f.server), opener: "a", protocol: protocolOf(f),
        transport: TRANSPORT[f.protocol.l4] ?? "other", bytesAB: Math.round(amount * sent), bytesBA: Math.round(amount * (1 - sent)),
      });
    }
    for (const [id, b] of this.before) if (at - b.seen > 120_000) this.before.delete(id);
    this.last = at;
    return facts;
  }
}

const TYPES: [RegExp, HostKind][] = [[/printer/i, "printer"], [/phone|tablet/i, "phone"], [/laptop|workstation|computer/i, "computer"], [/tv|multimedia|video/i, "media"],
  [/networking|wifi|router/i, "network"], [/iot/i, "home"], [/nas/i, "storage"], [/server/i, "server"]];
const plain = (html: unknown) => String(html ?? "").replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

/** A row of the device page, which is HTML inside JSON. */
export function device(row: Record<string, unknown>, source: string, at: number): HostFact | undefined {
  const mac = plain(row.column_mac).toLowerCase();
  if (!/^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/.test(mac)) return undefined;
  const type = plain(row.column_device_type), name = cleanName(plain(row.column_name)), maker = plain(row.column_manufacturer).replace(/\s*\[.*$/, "");
  const kind = TYPES.find(([r]) => r.test(type))?.[1];
  return { fact: "host", source, at, mac, ...(name && { name }), ...(maker && maker !== "n/a" && { maker }), ...(kind && { kind, why: `ntopng takes it for: ${type}` }) };
}

export const byAddress = <T extends { ip: string }>(rows: T[]): T[] => {
  const order = sortAddresses(rows.map((r) => r.ip));
  return [...rows].sort((a, b) => order.indexOf(a.ip) - order.indexOf(b.ip));
};
