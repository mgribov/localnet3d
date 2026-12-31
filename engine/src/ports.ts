import type { PortFact } from "./facts.ts";
import type { Host, Port, Rate } from "./picture.ts";

interface Reading { fact: PortFact; device: string; rate?: Rate; errors: { at: number; count: number }[]; behind: string[] }
const HOUR = 3_600_000;

export class Ports {
  private ports = new Map<string, Reading>();
  private devices = new Set<string>();

  add(f: PortFact, device: string): void {
    this.devices.add(device);
    const id = `${f.device} ${f.port}`, old = this.ports.get(id);
    const next: Reading = { fact: f, device, errors: old?.errors ?? [], behind: f.behind ?? old?.behind ?? [] };
    const restarted = !!old && f.boot !== undefined && old.fact.boot !== undefined && f.boot > old.fact.boot + 10_000;
    if (old && f.at > old.fact.at && !restarted) {
      const seconds = (f.at - old.fact.at) / 1000;
      const speed = (now: number, before: number): number | undefined => {
        let bytes = now - before;
        if (bytes < 0) { // the counter reached its end, or the device restarted. After a long silence nobody can tell.
          if (!f.wrap || (seconds * f.speed) / 8 >= f.wrap) return undefined;
          bytes += f.wrap;
        }
        const bits = (bytes * 8) / seconds;
        return bits >= 0 && (!f.speed || bits <= f.speed * 1.25) ? Math.round(bits) : undefined; // no link carries more than it can
      };
      const i = speed(f.bytesIn, old.fact.bytesIn), o = speed(f.bytesOut, old.fact.bytesOut);
      if (i !== undefined && o !== undefined) next.rate = { in: i, out: o };
      if (f.errors > old.fact.errors) next.errors = [...next.errors, { at: f.at, count: f.errors - old.fact.errors }];
    } else if (old && !restarted) next.rate = old.rate;
    this.ports.set(id, next);
  }

  tick(now: number): void {
    for (const p of this.ports.values()) if (p.errors.length) p.errors = p.errors.filter((e) => now - e.at < HOUR);
  }

  isDevice(host: string): boolean { return this.devices.has(host); }

  picture(hostOf: (mac: string) => string | undefined, known: Map<string, Rate>, stale: (source: string) => boolean): { ports: Record<string, Port>; onPort: Map<string, NonNullable<Host["port"]>> } {
    const ports: Record<string, Port> = {}, onPort = new Map<string, NonNullable<Host["port"]>>();
    for (const [id, p] of this.ports) {
      const { fact: f, rate } = p, errors = p.errors.reduce((n, e) => n + e.count, 0);
      const hosts = [...new Set(p.behind.map(hostOf).filter((h) => h !== undefined))].filter((h) => h !== p.device);
      const explained = hosts.reduce((n, h) => n + (known.get(h)?.in ?? 0) + (known.get(h)?.out ?? 0), 0);
      ports[id] = { id, device: p.device, port: f.port, name: f.name, up: f.up, speed: f.speed, errors, hosts, stale: stale(f.source),
        ...(rate && { rate, unexplained: Math.max(0, rate.in + rate.out - explained) }) };
      if (hosts.length === 1) onPort.set(hosts[0]!, { device: p.device, port: f.port, name: f.name, up: f.up, speed: f.speed, errors,
        ...(rate && { rate: { in: rate.out, out: rate.in } }) }); // seen from the host
    }
    return { ports, onPort };
  }
}
