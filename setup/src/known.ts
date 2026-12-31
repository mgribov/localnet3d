/** Devices that localnet3d has seen on the local networks, so that they can be corrected without looking for them again. */
import { existsSync } from "node:fs";
import { inRange, toNumber, toRange } from "../../engine/src/addresses.ts";
import { Store } from "../../server/src/store.ts";
import type { Device } from "./net.ts";
import type { Answers } from "./setup.ts";

export function known(state: string, a: Answers): Device[] {
  if (!existsSync(state)) return [];
  const ranges = (a.groups ?? []).flatMap((g) => g.ranges).flatMap((r) => toRange(r) ?? []);
  try {
    const store = new Store(state), hosts = store.hosts();
    store.close();
    return hosts.flatMap((h): Device[] => {
      const own = h.addresses.map((x): [string, number] => (typeof x === "string" ? [x, 0] : x)).filter(([x]) => ranges.some((r) => inRange(x, r))).sort((x, y) => Number(x[0].includes(":")) - Number(y[0].includes(":")) || y[1] - x[1])[0]?.[0];
      if (!own) return [];
      const name = h.names[0]?.[1], kind = h.kinds[0]?.[1];
      return [{ address: own, ...(h.macs[0] && { mac: h.macs[0] }), ...(name && { name }), ...(kind && { kind }), ...(h.maker && { maker: h.maker }) }];
    }).sort((x, y) => { const [p, q] = [toNumber(x.address!) ?? 0n, toNumber(y.address!) ?? 0n]; return p < q ? -1 : p > q ? 1 : 0; });
  } catch { return []; } // what was learned is no reason not to change the settings
}
