/** Short ways to write facts in tests. */
import { Engine } from "./engine.ts";
import type { EngineOptions } from "./engine.ts";
import type { Fact, HealthFact, HostFact, PortFact, TrafficFact } from "./facts.ts";

export const T = 1_800_000_000_000;
export const MAC = { a: "00:00:5e:00:53:0a", b: "00:00:5e:00:53:0b", c: "00:00:5e:00:53:0c", router: "00:00:5e:00:53:01" };

export const options = (more: Partial<EngineOptions> = {}): EngineOptions => ({
  inputs: [{ id: "flows", title: "Flows", staleAfter: 20_000 }, { id: "other", title: "Other", staleAfter: 20_000 }, { id: "health", title: "Health", staleAfter: 40_000 }],
  groups: [{ name: "LAN", ranges: ["192.168.7.0/24"], direct: true }, { name: "DMZ", ranges: ["10.77.0.0/24"] }],
  hosts: [], ...more,
});
export const engine = (more: Partial<EngineOptions> = {}) => new Engine(options(more));

export const host = (f: Partial<HostFact>): HostFact => ({ fact: "host", source: "flows", at: T, ...f });
export const health = (f: Partial<HealthFact>): HealthFact => ({ fact: "health", source: "health", at: T, host: "192.168.7.5", state: "ok", text: "fine", since: T - 1000, ...f });
export const port = (f: Partial<PortFact>): PortFact => ({ fact: "port", source: "other", at: T, device: "192.168.7.254", port: 1, name: "1", up: true, speed: 1e9, bytesIn: 0, bytesOut: 0, errors: 0, ...f });
/** a.b.c.d:port -> a.b.c.d:port over the last 5 seconds */
export const flow = (from: string, to: string, f: Partial<TrafficFact> = {}): TrafficFact => {
  const end = (t: string) => { const [address, p] = t.split(":"); return { address: address!, port: Number(p) }; };
  return { fact: "traffic", source: "flows", at: T, id: `${from}-${to}`, from: T - 5000, to: T, a: end(from), b: end(to), protocol: "TLS", transport: "tcp", bytesAB: 1000, bytesBA: 1000, ...f };
};
export const hostBy = (e: Engine, address: string) => Object.values(e.picture().hosts).find((h) => h.addresses.includes(address));
export const say = (e: Engine, now: number, ...facts: Fact[]) => e.apply(facts, now);
