import { createSocket } from "node:dgram";
import type { Socket } from "node:dgram";
import { z } from "zod";
import { toNumber } from "../../engine/src/addresses.ts";
import type { TrafficFact } from "../../engine/src/facts.ts";
import { defineInput, sleep } from "../../engine/src/input.ts";
import { Guests } from "../lib/guests.ts";
import { Reader } from "./read.ts";
import { Smooth } from "./smooth.ts";

const settings = z.strictObject({
  /** where routers send to */
  port: z.number().int().min(1).max(65535).default(2055),
  /** on which address of this computer to listen */
  address: z.string().default("0.0.0.0"),
  /** addresses of the routers. If none are listed, everybody who sends counts. */
  from: z.array(z.string().refine((a) => toNumber(a) !== undefined, "not an address")).default([]),
  /** one packet in how many is looked at, if the router doesn't say so itself */
  sampling: z.number().int().min(1).max(1_000_000).optional(),
});
type Settings = z.infer<typeof settings>;
const HOW = "On the router, turn on NetFlow 5, 9 or IPFIX, and send it to this computer";

function open(s: Settings): Promise<Socket> {
  return new Promise((done, fail) => {
    const socket = createSocket({ type: s.address.includes(":") ? "udp6" : "udp4", recvBufferSize: 4_000_000 });
    socket.once("error", (e: NodeJS.ErrnoException) => { socket.close(); fail(new Error(e.code === "EADDRINUSE" ? `port ${s.port} is taken by another program` : e.code === "EACCES" ? `port ${s.port} isn't allowed. Take one above 1023` : `can't listen on ${s.address}: ${e.code}`)); });
    socket.bind(s.port, s.address, () => done(socket));
  });
}
const plain = (address: string) => address.replace(/^::ffff:/, "");

export default defineInput<Settings>({
  type: "netflow",
  title: "NetFlow",
  provides: ["traffic"],
  mode: "live",
  staleAfter: 180_000,
  settings: settings as unknown as z.ZodType<Settings>,
  secrets: [],
  limits: { text: "NetFlow only knows what passes the router that sends it, and reports it when a conversation ends or after a while. The picture waits for the slowest report.", hint: "Set its active timeout to 60 seconds. With more than 5 minutes, speeds are wrong." },

  setup: {
    async ask(prompt, start) {
      const port = Number(await prompt.text(`${HOW}. To which port?`, String(start.port ?? 2055)));
      const from = (await prompt.text("Address of the router, so that nobody else can send any", start.from?.join(", ") ?? "")).split(",").map((x) => x.trim()).filter(Boolean);
      if (!from.length) prompt.say("  Without it, anybody on the network can send made-up traffic here.");
      return settings.parse({ ...start, port, from });
    },
    async test(s) {
      let socket: Socket;
      try { socket = await open(s); } catch (e) { if (/taken/.test((e as Error).message)) return { ok: true, text: `port ${s.port} is in use, most likely by localnet3d itself` }; throw e; }
      const reader = new Reader("test"), routers = new Set<string>();
      let flows = 0;
      const heard = new Promise<void>((done) => socket.on("message", (b, r) => { const by = plain(r.address); if (s.from.length && !s.from.includes(by)) return; routers.add(by); flows += reader.read(b, by, Date.now()).length; if (flows) done(); }));
      await Promise.race([heard, sleep(65_000)]);
      socket.close();
      return flows ? { ok: true, text: `gets flows from ${[...routers].join(", ")}` } : routers.size ? { ok: true, text: `${[...routers].join(", ")} sends, but no flows yet` } : { ok: false, text: `nothing came to port ${s.port} in 65 seconds. ${HOW}` };
    },
  },

  create: (s, { id, now, log }) => ({
    async run(emit, stop) {
      const socket = await open(s), reader = new Reader(id, s.sampling), strangers = new Set<string>();
      const smooth = new Smooth(id), guests = new Guests();
      let facts: TrafficFact[] = [], heard = false, broken: Error | undefined, told = 0, refused = 0;
      const over = new AbortController(), end = () => over.abort();
      stop.addEventListener("abort", end);
      if (stop.aborted) end();
      socket.on("error", (e) => { broken = new Error(`listening on port ${s.port} ended: ${(e as NodeJS.ErrnoException).code ?? e.message}`); end(); });
      socket.on("message", (b, r) => {
        const by = plain(r.address);
        if (s.from.length && !s.from.includes(by)) { if (strangers.size < 20 && !strangers.has(by)) { strangers.add(by); log(`${by} sends NetFlow, but isn't in the list of routers`); } return; }
        heard = true;
        if (facts.length < 20_000) for (const f of reader.read(b, by, now())) if (guests.allow(f.a.address, now()) && guests.allow(f.b.address, now())) facts.push(f);
      });
      try {
        while (!over.signal.aborted) {
          await sleep(1000, over.signal);
          if (over.signal.aborted) break;
          const t = now();
          smooth.add(facts, t);
          facts = [];
          const due = smooth.due(t);
          // Between two pieces nothing is said, because "nothing new" would mean that there was nothing.
          if (due.length || (heard && t - told > 20_000)) { emit(due); told = t; heard = false; }
          if (guests.refused > refused + 1000 || (guests.refused && !refused)) { refused = guests.refused; log(`more new addresses than a network has, ${refused} times so far. They are left out${s.from.length ? "" : ". List your routers in the settings, so that nobody else can send any"}`); }
        }
      } finally { stop.removeEventListener("abort", end); socket.close(); }
      if (broken) throw broken;
    },
  }),
});
