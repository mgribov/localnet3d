import snmp from "net-snmp";
import type { Varbind } from "net-snmp";
import { z } from "zod";
import type { Fact } from "../../engine/src/facts.ts";
import { defineInput, every } from "../../engine/src/input.ts";
import { clean } from "../../engine/src/text.ts";
import { toAddress } from "../lib/resolve.ts";
import { OID, behind, portNumbers, portRows } from "./parse.ts";
import type { Column } from "./parse.ts";

const settings = z.strictObject({
  /** a switch, router or access point */
  host: z.string().min(1),
  community: z.string().min(1).default("public"),
  seconds: z.number().min(1).max(25).default(10),
});
type Settings = z.infer<typeof settings>;

export interface Reader { column(oid: string): Promise<Column>; value(oid: string): Promise<string | undefined>; close(): void }
/** With `turn`, every packet waits for it and none is sent twice. */
export type Connect = (s: Settings, address: string, turn?: () => Promise<void>) => Reader;

const plain = (v: any): number | string => {
  if (!Buffer.isBuffer(v)) return v;
  // Counter64 arrives as bytes, and so does text.
  return v.toString("utf8");
};
const COUNTER64 = 70;
const value = (v: Varbind) => (v.type === COUNTER64 && Buffer.isBuffer(v.value) ? Number(BigInt(`0x${v.value.toString("hex") || "0"}`)) : plain(v.value));

export const connect = (s: Settings, address: string, turn?: () => Promise<void>, port = 161): Reader => {
  const session = snmp.createSession(address, s.community, { version: snmp.Version2c, timeout: 1500, retries: turn ? 0 : 1, port });
  session.on("error", () => {});
  const say = (e: Error) => (e.name === "RequestTimedOutError" ? new Error(`${s.host} doesn't answer to SNMP. Is it turned on there, and the community right?`) : new Error(`${s.host}: SNMP failed`));
  /** The same as subtree, one packet at a time. */
  async function slowly(oid: string): Promise<Column> {
    const out: Column = new Map();
    for (let from = oid, n = 0; n < 60; n++) {
      await turn!();
      const rows = await new Promise<Varbind[]>((done, fail) => session.getBulk([from], 0, 20, (e, l) => (e ? fail(say(e)) : done(l[0] ?? []))));
      for (const v of rows) { if (snmp.isVarbindError(v) || !v.oid.startsWith(`${oid}.`)) return out; out.set(v.oid.slice(oid.length + 1), value(v)); }
      if (!rows.length) return out;
      from = rows.at(-1)!.oid;
    }
    return out;
  }
  return {
    column: (oid) => turn ? slowly(oid) : new Promise((done, fail) => {
      const out: Column = new Map();
      session.subtree(oid, 20, (list) => { for (const v of list) if (!snmp.isVarbindError(v)) out.set(v.oid.slice(oid.length + 1), value(v)); }, (e) => (e ? fail(say(e)) : done(out)));
    }),
    value: async (oid) => (await turn?.(), new Promise((done, fail) => session.get([oid], (e, list) => { const v = list?.[0]; if (e) fail(say(e)); else done(v && !snmp.isVarbindError(v) ? String(value(v)).trim() || undefined : undefined); }))),
    close: () => session.close(),
  };
};

async function look(s: Settings, connect: Connect, turn?: () => Promise<void>): Promise<{ about: string; ports: number; up: number }> {
  const address = await toAddress(s.host);
  if (!address) throw new Error(`can't find ${s.host}`);
  const r = connect(s, address, turn);
  try {
    const about = clean(await r.value(OID.about), 60) ?? s.host;
    const [descr, type, speed, up, bridgePorts] = await Promise.all([OID.descr, OID.type, OID.speed, OID.up, OID.bridgePort].map((o) => r.column(o))), none: Column = new Map();
    const rows = portRows({ descr: descr!, type: type!, speed: speed!, up: up!, in: none, out: none, inErrors: none, outErrors: none, mega: none, in64: none, out64: none }, portNumbers(bridgePorts!, descr!));
    return { about, ports: rows.length, up: rows.filter((p) => p.up).length };
  } finally { r.close(); }
}

export const makeSnmp = (connect: Connect) => defineInput<Settings>({
  type: "snmp",
  title: "Switch",
  provides: ["host", "port"],
  mode: "live",
  staleAfter: 45_000,
  settings: settings as z.ZodType<Settings>,
  secrets: ["community"],

  setup: {
    async find(network) {
      const tried = await Promise.all(network.hosts.map(async (h) => {
        const s = { host: h.address, community: "public", seconds: 10 };
        const r = await look(s, connect, network.turn).catch(() => undefined);
        return r && r.ports > 1 ? { // a printer has one, and is no switch
          text: `${r.about} at ${h.name ?? h.address}, ${r.ports} ports, answers to "public"`, settings: s } : undefined;
      }));
      return tried.filter((t) => t !== undefined);
    },
    ask: async (prompt, start) => settings.parse({ host: await prompt.text("Address of the switch", start.host), community: await prompt.text("SNMP community", start.community ?? "public") }),
    async test(s) {
      const r = await look(s, connect);
      return r.ports ? { ok: true, text: `${r.about}: ${r.ports} ports, ${r.up} in use` } : { ok: false, text: "it answers, but lists no network ports" };
    },
  },

  create: (s, { id, now }) => ({
    async run(emit, stop) {
      const address = await toAddress(s.host);
      if (!address) throw new Error(`can't find ${s.host}`);
      const r = connect(s, address);
      let next = 0, macs = new Map<number, string[]>(), numbers = new Map<string, number>();
      try {
        await every(s.seconds * 1000, stop, async () => {
          if (now() >= next) {
            const [rawName, rawAbout, bridgePorts, descr, one, two] = await Promise.all([r.value(OID.name), r.value(OID.about), r.column(OID.bridgePort), r.column(OID.descr), r.column(OID.behind), r.column(OID.behindVlan)]);
            const name = clean(rawName), about = clean(rawAbout, 80);
            next = now() + 60_000;
            numbers = portNumbers(bridgePorts, descr);
            macs = behind(one, two);
            const at = now();
            const facts: Fact[] = [{ fact: "host", source: id, at, address, kind: "network", why: "it answers to SNMP with a list of ports", ...(name && { name }), ...(about && { maker: about }) }];
            for (const mac of new Set([...macs.values()].flat())) facts.push({ fact: "host", source: id, at, mac });
            emit(facts);
          }
          const names = ["descr", "type", "speed", "up", "in", "out", "inErrors", "outErrors", "mega", "in64", "out64"] as const;
          const [ticks, ...columns] = await Promise.all([r.value(OID.uptime).catch(() => undefined), ...names.map((n) => r.column(OID[n]))]), at = now();
          const boot = ticks !== undefined && /^\d+$/.test(ticks) ? at - Number(ticks) * 10 : undefined;
          const rows = portRows(Object.fromEntries(names.map((n, i) => [n, columns[i]!])) as any, numbers);
          if (!rows.length) throw new Error(`${s.host} answers to SNMP, but lists no network ports`);
          emit(rows.map(({ index: _, ...p }) => ({ fact: "port", source: id, at, device: address, ...p, behind: macs.get(p.port) ?? [], ...(boot !== undefined && { boot }) })));
        });
      } finally { r.close(); }
    },
  }),
});
export default makeSnmp(connect);
