/** A made-up network. The same seed and time always give the same facts. */
import type { NearKind } from "../../engine/src/nearby.ts";
import type { Fact, HostKind, State } from "../../engine/src/facts.ts";

/** A small random number generator, seeded with a text. */
export function random(seed: string): () => number {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Box { name: string; address: string; mac: string; kind: HostKind; port?: number; checks?: string[]; why?: string }
interface Habit { from: string; to: string; port: number; protocol: string; transport: "tcp" | "udp"; rate: number; back: number; often: number }

/** Made-up networks, who owns them, and how many servers they have. */
const OWNERS: [string, string, number][] = [["203.0.113.", "Amazon", 40], ["198.51.100.", "Google", 24], ["192.0.2.", "Akamai", 12]];
export const demoOwner = (address: string) => OWNERS.find(([net]) => address.startsWith(net) && Number(address.slice(net.length)) >= 100)?.[1];

const STEP = 2500;
export const TROUBLES = ["check-critical", "check-warning", "host-down", "spike", "new-device", "slow-link", "input-stops"] as const;
export const GROUPS = [{ name: "Home", ranges: ["10.0.0.0/24"], direct: true }, { name: "Servers", ranges: ["10.0.5.0/24"] }, { name: "Gadgets", ranges: ["10.0.9.0/24"] }];

export class DemoNetwork {
  readonly trouble = new Set<string>();
  readonly boxes: Box[];
  private habits: Habit[];
  private seed: string;

  constructor(seed: string) {
    this.seed = seed;
    let n = 0;
    const box = (name: string, net: number, host: number, kind: HostKind, more: Partial<Box> = {}): Box =>
      ({ name, address: `10.0.${net}.${host}`, mac: `00:00:5e:00:53:${(++n).toString(16).padStart(2, "0")}`, kind, ...more });
    const daily = ["disk", "memory", "load", "updates"];
    this.boxes = [
      box("router", 0, 1, "router", { port: 8, checks: ["internet", "dns", "firewall", ...daily] }),
      box("switch", 0, 2, "network"),
      box("wifi", 0, 3, "network", { port: 1 }),
      box("atlas", 0, 10, "server", { port: 2, checks: ["backup", "mail", "web", "zfs", ...daily] }),
      box("printer", 0, 20, "printer", { why: "it offers printing (IPP)" }),
      ...["orion", "vega", "lyra", "draco"].map((name, i) => box(name, 0, 30 + i, "computer", i < 2 ? { port: 4 + i } : {})),
      ...Array.from({ length: 6 }, (_, i) => box(`phone-${i + 1}`, 0, 50 + i, "phone")),
      ...["livingroom-tv", "kitchen-speaker", "console"].map((name, i) => box(name, 0, 70 + i, "media", i === 0 ? { port: 6 } : {})),
      ...["db", "app", "queue", "build", "cache", "git"].map((name, i) => box(name, 5, 10 + i, name === "app" || name === "git" ? "web" : name === "db" ? "storage" : "server", { checks: ["service", ...daily] })),
      ...["hub", "thermostat", "doorbell", "camera-1", "camera-2", "plug-1", "plug-2", "plug-3", "lamp-1", "lamp-2", "lamp-3", "vacuum", "scale", "sensor-1", "sensor-2", "sensor-3"]
        .map((name, i) => box(name, 9, 10 + i, name.startsWith("camera") ? "camera" : "home", i === 0 ? { checks: ["service", "updates"] } : {})),
    ];
    const r = random(seed), to = (name: string) => this.boxes.find((b) => b.name === name)!.address, habits: Habit[] = [];
    const add = (from: string, target: string, port: number, protocol: string, rate: number, back: number, often: number, transport: "tcp" | "udp" = "tcp") =>
      habits.push({ from, to: target, port, protocol, transport, rate, back, often });
    const outside = [["203.0.113.10", "TLS.Amazon"], ["203.0.113.20", "QUIC.YouTube"], ["203.0.113.30", "TLS"], ["198.51.100.5", "TLS.Netflix"], ["198.51.100.9", "QUIC.Google"], ["192.0.2.44", "TLS.Github"]] as const;
    for (const b of this.boxes) {
      if (b.name === "router") continue;
      add(b.address, to("router"), 53, "DNS", 400, 900, 0.7, "udp");
      if (["computer", "phone", "media"].includes(b.kind)) for (let i = 0; i < 2; i++) { const [a, p] = outside[Math.floor(r() * outside.length)]!; add(b.address, a, 443, p, 2e4 + r() * 1e5, 2e5 + r() * 6e6, 0.4 + r() * 0.5, p.startsWith("QUIC") ? "udp" : "tcp"); }
      if (b.kind === "home" && b.name !== "hub") add(b.address, to("hub"), 1883, "MQTT", 600 + r() * 2000, 300, 0.8);
      if (b.checks) add(to("atlas"), b.address, 22, "SSH", 2000, 9000, 0.3);
    }
    // Many small conversations, as in any home: phones and TVs talk to dozens of servers.
    const q = random(`${seed} internet`);
    for (const b of this.boxes) if (["computer", "phone", "media"].includes(b.kind)) for (let i = 0; i < 6; i++) { const [net, , many] = OWNERS[Math.floor(q() * q() * OWNERS.length)]!; add(b.address, `${net}${100 + Math.floor(q() * many)}`, 443, q() < 0.4 ? "QUIC.Google" : "TLS", 300 + q() * 4000, 2000 + q() * 60_000, 0.5 + q() * 0.4); }
    for (const c of ["orion", "vega", "lyra"]) { add(to(c), to("atlas"), 445, "SMBv23", 3e5, 4e6, 0.4); add(to(c), to("atlas"), 993, "TLS", 3000, 2e4, 0.5); }
    add(to("app"), to("db"), 5432, "PostgreSQL", 8e5, 3e6, 1);
    add(to("app"), to("cache"), 6379, "Redis", 4e5, 6e5, 1);
    add(to("queue"), to("app"), 8080, "HTTP", 1e5, 2e5, 0.9);
    add(to("orion"), to("git"), 22, "SSH", 5e4, 2e5, 0.3);
    for (const c of ["camera-1", "camera-2"]) add(to(c), to("atlas"), 554, "RTSP", 3e6, 2e4, 1);
    this.habits = habits;
  }

  /** The hosts, their kinds and hardware addresses. */
  hosts(source: string, at: number): Fact[] {
    const all = this.boxes.map((b): Fact => ({ fact: "host", source, at, address: b.address, mac: b.mac, name: b.name, kind: b.kind, ...(b.why && { why: b.why }) }));
    if (this.trouble.has("new-device")) all.push({ fact: "host", source, at, address: "10.0.0.199", mac: "02:00:5e:00:53:c7" });
    return all;
  }

  /** What a smart home would know about its plugs and lamps. */
  about(source: string, at: number): Fact[] {
    return this.boxes.filter((b) => /^(plug|lamp)-/.test(b.name)).map((b, i): Fact => ({ fact: "about", source, at, id: b.name, address: b.address, room: ["Office", "Kitchen", "Hall"][i % 3]!, model: b.name.startsWith("plug") ? "P1" : "L5", version: "1.0.2", ...(i === 0 && { update: "1.1.0" }),
      values: b.name.startsWith("plug") ? [{ name: "Switch", value: "on" }, { name: "Power", value: `${40 + i * 7} W` }, { name: "Energy today", value: "0.3 kWh" }] : [{ name: "Light", value: i % 2 ? "off" : "on, 60%" }] }));
  }

  /** What a Bluetooth adapter in the office and one in the hall could hear. */
  nearby(source: string, at: number): Fact[] {
    const wave = (n: number) => Math.round(3 * Math.sin(at / 9000 + n)), mac = (n: number) => `02:00:5e:00:54:${n.toString(16).padStart(2, "0")}`;
    const all: [string | undefined, string | undefined, NearKind, number, number?][] = [["thermometer", "Maker", "sensor", -48], ["livingroom-tv", undefined, "media", -63, -80], [undefined, "Apple", "tracker", -58], [undefined, "Apple", "unknown", -66], [undefined, "Apple", "unknown", -82], [undefined, "Google", "phone", -71], ["LE headphones", "Maker", "audio", -55], ["band 7", "Maker", "wearable", -77, -60], [undefined, undefined, "unknown", -91], [undefined, "Samsung", "tracker", -88], ["keyboard K1", "Maker", "input", -42]];
    return all.flatMap(([name, maker, kind, office, hall], i) => ([["office", office], ["hall", hall]] as const).flatMap(([ear, rssi]): Fact[] => (rssi === undefined ? [] : [{ fact: "nearby", source, at, ear, address: mac(i), changing: !name, rssi: rssi + wave(i), kind, ...(name && { name }), ...(maker && { maker }), ...(kind === "sensor" && { values: [{ name: "Temperature", value: "21.4 °C" }] }) }])));
  }

  traffic(source: string, at: number): Fact[] {
    const slot = Math.floor(at / STEP), facts: Fact[] = [];
    this.habits.forEach((h, i) => {
      const r = random(`${this.seed} ${i} ${Math.floor(slot / 12)}`);
      if (r() > h.often) return;
      const now = random(`${this.seed} ${i} ${slot}`), swing = 0.5 + r(), wobble = 0.7 + 0.6 * now();
      facts.push(this.flow(source, at, h, (h.rate * swing * wobble * STEP) / 8000, (h.back * swing * wobble * STEP) / 8000, 40_000 + i));
    });
    if (this.trouble.has("spike")) {
      const h = { from: "10.0.0.30", to: "10.0.0.10", port: 445, protocol: "SMBv23", transport: "tcp" as const, rate: 0, back: 0, often: 1 };
      facts.push(this.flow(source, at, h, (6e8 * STEP) / 8000, (4e6 * STEP) / 8000, 61_000));
    }
    return facts;
  }

  private flow(source: string, at: number, h: Habit, ab: number, ba: number, port: number): Fact {
    return { fact: "traffic", source, at, id: `${h.from}:${port}-${h.to}:${h.port}`, from: at - STEP, to: at, a: { address: h.from, port }, b: { address: h.to, port: h.port }, opener: "a",
      protocol: h.protocol, transport: h.transport, bytesAB: Math.round(ab), bytesBA: Math.round(ba) };
  }

  health(source: string, at: number, start: number): Fact[] {
    const facts: Fact[] = [], router = this.boxes[0]!;
    for (const b of this.boxes) {
      if (!b.checks) continue;
      const say = (state: State, text: string, check?: string): void => void facts.push({ fact: "health", source, at, host: b.address, name: b.name, ...(check && { check }), state, text, since: state === "ok" ? start - 9e6 : start });
      const down = b.name === "queue" && this.trouble.has("host-down");
      say(down ? "critical" : "ok", down ? "no answer to ping" : "answers in 1 ms");
      for (const c of b.checks) {
        if (b.name === "atlas" && c === "disk" && this.trouble.has("check-critical")) say("critical", "/ is 96% full", c);
        else if (b.name === "app" && c === "updates" && this.trouble.has("check-warning")) say("warning", "12 updates have waited for 9 days", c);
        else say("ok", "fine", c);
      }
      if (b !== router) facts.push({ fact: "link", source, at, address: b.address, behind: router.address });
    }
    return facts;
  }

  /** The switch: totals grow with what the hosts behind each port really exchange. */
  ports(source: string, at: number, totals: Map<number, [number, number]>): Fact[] {
    const wifi = this.boxes.filter((b) => b.address.startsWith("10.0.0.") && !b.port && b.name !== "switch").concat(this.boxes.filter((b) => b.address.startsWith("10.0.9.")));
    return Array.from({ length: 8 }, (_, i): Fact => {
      const port = i + 1, on = port === 1 ? [this.boxes[2]!, ...wifi] : this.boxes.filter((b) => b.port === port), t = totals.get(port) ?? [port * 1e8, port * 2e8];
      const r = random(`${this.seed} port ${port} ${Math.floor(at / 10_000)}`), busy = on.length ? 2e5 + r() * 5e6 : 0;
      totals.set(port, [t[0] + busy, t[1] + busy * 0.6]);
      return { fact: "port", source, at, device: "10.0.0.2", port, name: `Port ${port}`, up: on.length > 0, speed: port === 4 && this.trouble.has("slow-link") ? 1e8 : 1e9,
        bytesIn: Math.round(t[0]), bytesOut: Math.round(t[1]), errors: 0, behind: on.map((b) => b.mac) };
    });
  }
}
