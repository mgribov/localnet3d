import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { Fact } from "../../engine/src/facts.ts";
import { defineInput, every } from "../../engine/src/input.ts";
import { getJson, webAddress } from "../lib/http.ts";
import { toAddress } from "../lib/resolve.ts";
import { ageFromFile, ageFromJson, hostsFromFile, hostsFromJson, statesFromFile, statesFromJson } from "./parse.ts";
import type { NagiosHost, NagiosState } from "./parse.ts";

const settings = z.strictObject({
  /** its page, such as https://nagios.example.com/nagios. Needs a user that may see everything. */
  url: webAddress.optional(),
  user: z.string().optional(),
  password: z.string().optional(),
  /** or its files, when it runs on this machine */
  status: z.string().optional(),
  objects: z.string().optional(),
  seconds: z.number().min(1).max(300).default(10),
}).refine((s) => s.url || (s.status && s.objects), { error: "needs either url, or status and objects", path: ["url"] });
type Settings = z.infer<typeof settings>;

const COUNT = "details=true&count=5000";

/** A Nagios that has died leaves its last state behind, which must not pass for the present one. */
function alive(age: number): void {
  if (age > 120_000) throw new Error(`Nagios last wrote its state ${age < 7_200_000 ? `${Math.round(age / 60_000)} minutes` : `${Math.round(age / 3_600_000)} hours`} ago. Is it still running?`);
}

async function read(s: Settings, stop?: AbortSignal): Promise<{ hosts: NagiosHost[]; states: NagiosState[] }> {
  if (s.url) {
    const get = (page: string, query: string) => getJson(`${s.url}/cgi-bin/${page}?query=${query}&${COUNT}`, s, stop);
    const [objects, hosts, services] = await Promise.all([get("objectjson.cgi", "hostlist"), get("statusjson.cgi", "hostlist"), get("statusjson.cgi", "servicelist")]);
    if (!objects?.data?.hostlist || !hosts?.data?.hostlist || !services?.data?.servicelist) throw new Error(`${new URL(s.url).host} answered, but not like Nagios Core 4`);
    if (!Object.keys(objects.data.hostlist).length) throw new Error(`Nagios shows this user no hosts. Is ${s.user ?? "it"} in authorized_for_all_hosts?`);
    alive(ageFromJson(services));
    return { hosts: hostsFromJson(objects), states: statesFromJson(hosts, services) };
  }
  const file = (path: string) => readFile(path, "utf8").catch((e) => { throw new Error(`can't read ${path}: ${e.code === "ENOENT" ? "no such file" : e.code === "EACCES" ? "not allowed" : e.code}`); });
  const hosts = hostsFromFile(await file(s.objects!)), status = await file(s.status!), states = statesFromFile(status);
  if (!hosts.length) throw new Error(`${s.objects} holds no hosts. Is it Nagios' objects.cache?`);
  alive(ageFromFile(status, Date.now()));
  return { hosts, states };
}

export default defineInput<Settings>({
  type: "nagios",
  title: "Nagios",
  provides: ["health", "link", "gone"],
  mode: "live",
  staleAfter: 45_000,
  settings: settings as unknown as z.ZodType<Settings>,
  secrets: ["password"],

  setup: {
    names: ["nagios", "monitor"],
    async find(network) {
      const found = [];
      for (const h of network.hosts.filter((x) => /^(nagios|monitor)/i.test(x.name ?? "") || x.address === network.router)) {
        for (const [port, scheme] of [[443, "https"], [80, "http"]] as const) {
          if (!(await network.open(h.address, port))) continue;
          const url = `${scheme}://${h.name ?? h.address}/nagios`;
          await network.turn();
          const status = await fetch(`${url}/cgi-bin/statusjson.cgi`, { redirect: "manual", signal: AbortSignal.timeout(3000) }).then((r) => r.status, () => 0);
          if (status === 401 || status === 200) { found.push({ text: `Nagios at ${url}`, settings: { url } }); break; }
        }
      }
      return found;
    },
    async ask(prompt, start) {
      const url = await prompt.text("Address of the Nagios page", start.url ?? "https://nagios.example.com/nagios");
      return settings.parse({ url, user: await prompt.text("User", start.user), password: await prompt.secret("Password") });
    },
    async test(s) {
      const { hosts, states } = await read(s);
      return { ok: true, text: `sees ${hosts.length} hosts and ${states.filter((x) => x.check).length} checks` };
    },
  },

  create: (s, { id, now, log }) => {
    let page = new Map<string, string>(); // address -> Nagios' name
    return {
      async run(emit, stop) {
        const before = new Map<string, { address: string; name: string; check: string }>(), unknown = new Set<string>(), last = new Map<string, string>();
        const gone = (at: number, o: { address: string; name: string; check: string }): Fact => ({ fact: "gone", source: id, at, host: o.address, name: o.name, check: o.check });
        await every(s.seconds * 1000, stop, async () => {
          const { hosts, states } = await read(s, stop), at = now(), facts: Fact[] = [], address = new Map<string, string>();
          for (const h of hosts) {
            // A name that can't be looked up right now keeps its last address. Its problems must not vanish with DNS.
            const a = (await toAddress(h.address)) ?? last.get(h.name);
            if (a) last.set(h.name, a);
            if (a) address.set(h.name, a);
            else if (!unknown.has(h.name)) { unknown.add(h.name); log(`leaving out ${h.name}: no address for ${h.address}`); }
          }
          page = new Map([...address].map(([n, a]) => [a, n]));
          for (const h of hosts) for (const p of h.parents) {
            const a = address.get(h.name), b = address.get(p);
            if (a && b) facts.push({ fact: "link", source: id, at, address: a, behind: b });
          }
          const seen = new Set<string>();
          for (const x of states) {
            const a = address.get(x.host);
            if (!a) continue;
            const key = `${x.host}\n${x.check ?? ""}`;
            seen.add(key);
            const old = before.get(key);
            if (old && old.address !== a) facts.push(gone(at, old));
            before.set(key, { address: a, name: x.host, check: x.check ?? "" });
            facts.push({ fact: "health", source: id, at, host: a, name: x.host, ...(x.check !== undefined && { check: x.check }), state: x.state, text: x.text, since: x.since });
          }
          for (const [key, old] of before) if (!seen.has(key)) {
            before.delete(key);
            facts.push(gone(at, old));
          }
          emit(facts);
        }).catch((e) => { if (!stop.aborted) throw e; });
      },
      link(what) {
        const host = "host" in what ? page.get(what.host) : undefined;
        if (!s.url || !host) return undefined;
        const check = "check" in what ? what.check : undefined;
        return `${s.url}/cgi-bin/extinfo.cgi?type=${check ? 2 : 1}&host=${encodeURIComponent(host)}${check ? `&service=${encodeURIComponent(check)}` : ""}`;
      },
    };
  },
});
