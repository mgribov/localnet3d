/** Everything the engine knows arrives as facts. Inputs make them; nothing else in the project knows where they came from. */
import { z } from "zod";
import { NEAR_KINDS } from "./nearby.ts";

export const HOST_KINDS = ["router", "web", "server", "storage", "network", "computer", "phone", "media", "printer", "home", "camera", "internet", "unknown"] as const;
export type HostKind = (typeof HOST_KINDS)[number];

const base = {
  /** the input's id in the settings */
  source: z.string().min(1),
  /** when this was true, in ms since 1970 */
  at: z.number().finite(),
};
const address = z.string().regex(/^(\d{1,3}(\.\d{1,3}){3}|[0-9a-f]*:[0-9a-f:.]*)$/, "not an IP address in lower case");
const mac = z.string().regex(/^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/, "not a hardware address in lower case");
const amount = z.number().finite().nonnegative();
const port = z.number().int().min(0).max(65535);
const end = z.strictObject({ address, port: port.optional(), mac: mac.optional() });

/** This address has this name, hardware address, maker or kind. At least one of address and mac is needed. */
export const hostFact = z.strictObject({
  ...base, fact: z.literal("host"), address: address.optional(), mac: mac.optional(), name: z.string().min(1).optional(),
  maker: z.string().min(1).optional(), kind: z.enum(HOST_KINDS).optional(),
  /** what this rests on, in words for the panel */
  why: z.string().optional(),
  /** the hardware address is certainly this host's own, and not that of a router in between, as in a DHCP lease */
  sure: z.boolean().optional(),
  /** hardware addresses of other network ports of the same device */
  also: z.array(mac).max(16).optional(),
  /** other identities it announces, such as "matter:..." of a smart home device. Another source may know it by one of them. */
  alias: z.array(z.string().min(1).max(100)).max(12).optional(),
}).refine((f) => f.address || f.mac, "needs an address or a hardware address");

/** A and B exchanged this much between two times. Never a running total. */
export const trafficFact = z.strictObject({
  ...base, fact: z.literal("traffic"), id: z.string().min(1), from: z.number().finite(), to: z.number().finite(), a: end, b: end,
  /** who opened the conversation, if known */
  opener: z.enum(["a", "b"]).optional(),
  protocol: z.string().min(1), transport: z.enum(["tcp", "udp", "icmp", "other"]), bytesAB: amount, bytesBA: amount,
}).refine((f) => f.to >= f.from, "ends before it starts");

export const packetFact = z.strictObject({
  ...base, fact: z.literal("packet"), id: z.string().min(1), from: z.enum(["a", "b"]), size: amount, text: z.string(),
});

/** One check on a host, or the host itself when `check` is missing. `name` is what the source calls the host: several may share an address. */
export const healthFact = z.strictObject({
  ...base, fact: z.literal("health"), host: address, name: z.string().optional(), check: z.string().min(1).optional(),
  state: z.enum(["ok", "warning", "critical", "unknown", "pending"]), text: z.string(), since: z.number().finite(),
});

/** Running totals of one port of a device, as the device counts them. `wrap` is where its counters start over. */
export const portFact = z.strictObject({
  ...base, fact: z.literal("port"), device: address, port: z.number().int(), name: z.string(), up: z.boolean(), speed: amount,
  bytesIn: amount, bytesOut: amount, errors: amount, wrap: z.number().positive().optional(),
  /** hardware addresses behind it; missing means not known */
  behind: z.array(mac).optional(),
  /** when the device started, if it says so: its counters start over then */
  boot: z.number().finite().optional(),
});

/** One host is reached through another. */
export const linkFact = z.strictObject({ ...base, fact: z.literal("link"), address, behind: address });

/**
 * What another system knows about a device that is on the network: its room, model and what it measures. It says nothing about whether the device is
 * on the network, and so never makes up a host: of devices nobody else has seen, nothing shows.
 */
export const aboutFact = z.strictObject({
  ...base, fact: z.literal("about"),
  /** the other system's own id of the device. Several may be one host. */
  id: z.string().min(1).max(100), address: address.optional(), mac: mac.optional(), alias: z.array(z.string().min(1).max(100)).max(12).optional(),
  name: z.string().min(1).optional(), /** a person chose the name */ given: z.boolean().optional(),
  kind: z.enum(HOST_KINDS).optional(), why: z.string().optional(), maker: z.string().min(1).optional(),
  model: z.string().optional(), room: z.string().optional(), version: z.string().optional(), /** a newer one is waiting */ update: z.string().optional(),
  /** that system can't reach it, since then */
  away: z.number().finite().optional(),
  values: z.array(z.strictObject({ name: z.string(), value: z.string() })).max(12),
}).refine((f) => f.address || f.mac || f.alias?.length, "needs something to recognize the device by");

/** Something is heard over Bluetooth, by an ear at some place. Without an address, the ear only says that it listens. */
export const nearbyFact = z.strictObject({
  ...base, fact: z.literal("nearby"), /** the name of the place */ ear: z.string().min(1).max(60), address: mac.optional(),
  /** the address is made up, and will be another one soon */ changing: z.boolean().optional(),
  rssi: z.number().min(-127).max(20).optional(), name: z.string().min(1).max(60).optional(), maker: z.string().min(1).max(60).optional(), kind: z.enum(NEAR_KINDS).optional(),
  beacon: z.string().max(60).optional(), model: z.string().max(60).optional(), room: z.string().max(60).optional(), values: z.array(z.strictObject({ name: z.string(), value: z.string() })).max(12).optional(),
});

/** The source no longer has this check, or with `check: ""` the host's own state, or without `check` everything under that name. */
export const goneFact = z.strictObject({ ...base, fact: z.literal("gone"), host: address, name: z.string().optional(), check: z.string().optional() });

export const fact = z.discriminatedUnion("fact", [hostFact, trafficFact, packetFact, healthFact, portFact, linkFact, goneFact, aboutFact, nearbyFact]);

export type End = z.infer<typeof end>;
export type HostFact = z.infer<typeof hostFact>;
export type TrafficFact = z.infer<typeof trafficFact>;
export type PacketFact = z.infer<typeof packetFact>;
export type HealthFact = z.infer<typeof healthFact>;
export type PortFact = z.infer<typeof portFact>;
export type LinkFact = z.infer<typeof linkFact>;
export type NearbyFact = z.infer<typeof nearbyFact>;
export type AboutFact = z.infer<typeof aboutFact>;
export type GoneFact = z.infer<typeof goneFact>;
export type Fact = z.infer<typeof fact>;
export type FactType = Fact["fact"];
export type State = HealthFact["state"];
