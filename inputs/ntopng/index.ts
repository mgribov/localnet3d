import { z } from "zod";
import type { Fact } from "../../engine/src/facts.ts";
import { defineInput, every } from "../../engine/src/input.ts";
import { getJson, webAddress } from "../lib/http.ts";
import { FlowReader, byAddress, cleanName, device } from "./parse.ts";
import type { Flow } from "./parse.ts";

const settings = z.strictObject({
  url: webAddress,
  user: z.string().min(1),
  password: z.string(),
  /** ntopng's number of the interface it listens on */
  interface: z.number().int().nonnegative(),
  seconds: z.number().min(1).max(60).default(5),
});
type Settings = z.infer<typeof settings>;

const PAGE = 500;

async function flows(s: Settings, stop: AbortSignal): Promise<Flow[]> {
  const all: Flow[] = [];
  for (let page = 1; page <= 20; page++) {
    const r = (await getJson(`${s.url}/lua/rest/v2/get/flow/active.lua?ifid=${s.interface}&perPage=${PAGE}&currentPage=${page}`, s, stop))?.rsp;
    if (!Array.isArray(r?.data)) throw new Error(`${new URL(s.url).host} answered, but without a list of conversations. Is interface ${s.interface} right?`);
    all.push(...r.data);
    if (r.data.length < PAGE || all.length >= Number(r.totalRows)) break;
  }
  return all;
}

async function interfaces(s: Pick<Settings, "url" | "user" | "password">): Promise<{ ifid: number; ifname: string }[]> {
  const r = await getJson(`${s.url}/lua/rest/v2/get/ntopng/interfaces.lua`, s);
  if (!Array.isArray(r?.rsp)) throw new Error("this doesn't look like ntopng");
  return r.rsp;
}

export default defineInput<Settings>({
  type: "ntopng",
  title: "ntopng",
  provides: ["host", "traffic"],
  mode: "live",
  staleAfter: 30_000,
  settings: settings as z.ZodType<Settings>,
  secrets: ["password"],

  limits: { text: "ntopng only sees what passes the network port it listens on. Unless that is a mirror port, devices that talk directly through a switch stay invisible.", hint: "A mirror port on the switch shows them too." },

  setup: {
    names: ["ntopng"],
    async find(network) {
      const found = await Promise.all(network.hosts.map(async (h) => {
        if (!(await network.open(h.address, 3000))) return [];
        const url = `http://${h.address}:3000`;
        await network.turn();
        // Without a login, ntopng sends everyone to its login page.
        const answer = await fetch(`${url}/`, { redirect: "manual", signal: AbortSignal.timeout(3000) }).catch(() => undefined);
        return /ntopng/i.test(answer?.headers.get("server") ?? "") ? [{ text: `ntopng at ${h.name ?? h.address}:3000`, settings: { url } }] : [];
      }));
      return found.flat();
    },
    async ask(prompt, start) {
      const url = await prompt.text("Address of ntopng", start.url ?? "http://192.168.1.1:3000");
      const user = await prompt.text("User", start.user ?? "admin"), password = await prompt.secret("Password");
      const list = await interfaces({ url: url.replace(/\/+$/, ""), user, password }).catch(() => []);
      const only = list.length === 1 ? list[0]!.ifid : undefined;
      const chosen = only ?? (list.length ? await prompt.choose("Which network does it listen on?", list.map((i) => ({ name: i.ifname, value: i.ifid }))) : Number(await prompt.text("Number of its interface", "0")));
      return settings.parse({ url, user, password, interface: chosen });
    },
    async test(s) {
      const list = await flows(s, AbortSignal.timeout(15_000));
      const note = s.user === "admin" ? ' It would be safer with a user of its own that can\'t change anything, instead of "admin".' : "";
      return { ok: true, text: `sees ${list.length} conversations.${note}` };
    },
  },

  create: (s, { id, now, log }) => {
    const reader = new FlowReader();
    /** hardware addresses take one request per host, so they are asked for rarely */
    const asked = new Map<string, number>(), missing = new Set<string>();
    /** Names and hardware addresses are extras: without them, traffic must still come through. */
    async function extra(what: string, path: string, stop: AbortSignal): Promise<any> {
      return getJson(`${s.url}${path}`, s, stop).catch((e: Error) => {
        if (!stop.aborted && !missing.has(what)) { missing.add(what); log(`going on without ${what}: ${e.message}`); }
      });
    }

    async function devices(stop: AbortSignal): Promise<Fact[]> {
      const at = now(), facts: Fact[] = [];
      const rows = (await extra("its list of devices", `/lua/get_macs_data.lua?ifid=${s.interface}&perPage=${PAGE}&currentPage=1`, stop))?.data ?? [];
      for (const row of rows) { const f = device(row, id, at); if (f) facts.push(f); }
      const local: { ip: string; name?: string }[] = (await extra("its list of devices", `/lua/rest/v2/get/host/active.lua?ifid=${s.interface}&perPage=${PAGE}&currentPage=1&mode=local`, stop))?.rsp?.data ?? [];
      let left = 20;
      // Whoever has waited longest comes first, so that everyone gets a turn.
      for (const h of byAddress(local).sort((a, b) => (asked.get(a.ip.toLowerCase()) ?? 0) - (asked.get(b.ip.toLowerCase()) ?? 0))) {
        const address = h.ip.toLowerCase(), name = cleanName(h.name);
        let mac: string | undefined;
        if (left > 0 && at - (asked.get(address) ?? 0) > 600_000) {
          left--;
          asked.set(address, at);
          mac = String((await getJson(`${s.url}/lua/rest/v2/get/host/data.lua?ifid=${s.interface}&host=${encodeURIComponent(h.ip)}`, s, stop).catch(() => undefined))?.rsp?.mac ?? "").toLowerCase();
        }
        const good = mac && /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/.test(mac) && mac !== "00:00:00:00:00:00";
        facts.push({ fact: "host", source: id, at, address, ...(name && { name }), ...(good && { mac }) });
      }
      return facts;
    }

    return {
      async run(emit, stop) {
        let next = 0;
        await every(s.seconds * 1000, stop, async () => {
          const list = await flows(s, stop), at = now();
          emit(reader.read(list, id, at));
          if (at >= next) {
            next = at + (asked.size ? 60_000 : 10_000);
            emit((await devices(stop)).map((f) => ({ ...f, at: now() })));
          }
        }).catch((e) => { if (!stop.aborted) throw e; });
      },
      link: (what) => ("host" in what ? `${s.url}/lua/host_details.lua?ifid=${s.interface}&host=${encodeURIComponent(what.host)}`
        : `${s.url}/lua/flows_stats.lua?ifid=${s.interface}&host=${encodeURIComponent(what.a)}`),
    };
  },
});
