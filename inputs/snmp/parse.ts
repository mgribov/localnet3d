/** Standard tables every managed switch has: IF-MIB for its ports, BRIDGE-MIB for what is behind them. */
import { isOneMac } from "../../engine/src/addresses.ts";

export const OID = {
  uptime: "1.3.6.1.2.1.1.3.0", name: "1.3.6.1.2.1.1.5.0", about: "1.3.6.1.2.1.1.1.0",
  descr: "1.3.6.1.2.1.2.2.1.2", type: "1.3.6.1.2.1.2.2.1.3", speed: "1.3.6.1.2.1.2.2.1.5", up: "1.3.6.1.2.1.2.2.1.8", in: "1.3.6.1.2.1.2.2.1.10", out: "1.3.6.1.2.1.2.2.1.16",
  inErrors: "1.3.6.1.2.1.2.2.1.14", outErrors: "1.3.6.1.2.1.2.2.1.20",
  mega: "1.3.6.1.2.1.31.1.1.1.15", in64: "1.3.6.1.2.1.31.1.1.1.6", out64: "1.3.6.1.2.1.31.1.1.1.10",
  bridgePort: "1.3.6.1.2.1.17.1.4.1.2", behind: "1.3.6.1.2.1.17.4.3.1.2", behindVlan: "1.3.6.1.2.1.17.7.1.2.2.1.2",
} as const;

/** A column: the part of the OID after it -> value */
export type Column = Map<string, number | string>;
export interface PortRow { index: string; port: number; name: string; up: boolean; speed: number; bytesIn: number; bytesOut: number; errors: number; wrap: number }

const ETHERNET = new Set([6, 62, 69, 117]);

/** Which port number a person would use: the bridge's, or the one in the name, or the index. Interfaces that get none are no ports. */
export function portNumbers(bridgePorts: Column, descr: Column): Map<string, number> {
  const out = new Map<string, number>();
  for (const [port, index] of bridgePorts) out.set(String(index), Number(port));
  if (out.size) return out;
  for (const [index, text] of descr) { const n = String(text).match(/(\d+)\s*$/)?.[1]; if (n) out.set(index, Number(n)); }
  if (!out.size) for (const index of descr.keys()) out.set(index, Number(index));
  return out;
}

export function portRows(c: Record<"descr" | "type" | "speed" | "up" | "in" | "out" | "inErrors" | "outErrors" | "mega" | "in64" | "out64", Column>, numbers: Map<string, number>): PortRow[] {
  const n = (column: Column, i: string) => Number(column.get(i) ?? 0);
  const rows = [...c.type].filter(([i, t]) => ETHERNET.has(Number(t)) && (!numbers.size || numbers.has(i))).map(([i]) => {
    const bytesIn = c.in64.has(i) ? n(c.in64, i) : n(c.in, i), bytesOut = c.out64.has(i) ? n(c.out64, i) : n(c.out, i);
    return {
      index: i, port: numbers.get(i) ?? Number(i), name: String(c.descr.get(i) ?? i), up: n(c.up, i) === 1, speed: n(c.mega, i) ? n(c.mega, i) * 1e6 : n(c.speed, i), bytesIn, bytesOut,
      // Some switches' 64-bit counters start over at 32 bits. Only a value beyond that proves otherwise.
      wrap: Math.max(bytesIn, bytesOut) < 2 ** 32 ? 2 ** 32 : 2 ** 64, errors: n(c.inErrors, i) + n(c.outErrors, i),
    };
  });
  // eth0, br0 and wlan0 all end in 0. Then only the index tells them apart.
  return new Set(rows.map((r) => r.port)).size === rows.length ? rows : rows.map((r) => ({ ...r, port: Number(r.index) }));
}

/** Port number -> hardware addresses. The key ends in the address, with the VLAN before it in the newer table. */
export function behind(...columns: Column[]): Map<number, string[]> {
  const out = new Map<number, Set<string>>();
  for (const column of columns) for (const [key, port] of column) {
    const mac = key.split(".").slice(-6).map((x) => Number(x).toString(16).padStart(2, "0")).join(":");
    if (!Number(port) || !isOneMac(mac)) continue;
    let own = out.get(Number(port));
    if (!own) out.set(Number(port), (own = new Set()));
    own.add(mac);
  }
  return new Map([...out].map(([p, s]) => [p, [...s].sort()]));
}
