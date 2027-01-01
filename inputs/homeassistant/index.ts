/** What Home Assistant knows about devices that are on the network: names, rooms, models, firmware, and what they measure. */
import { z } from "zod";
import { defineInput, every } from "../../engine/src/input.ts";
import { webAddress } from "../lib/http.ts";
import { Talk } from "./api.ts";
import { abouts } from "./read.ts";
import type { Home } from "./read.ts";

const settings = z.strictObject({
  /** such as http://homeassistant.local:8123 */
  url: webAddress,
  /** a long-lived access token, best of a user that isn't an administrator */
  token: z.string().min(1),
  seconds: z.number().min(5).max(300).default(15),
});
type Settings = z.infer<typeof settings>;
/** Names, rooms and models rarely change. */
const ANEW = 300_000;
const registries = async (t: Talk) => { const [devices, entities, areas] = await Promise.all([t.ask("config/device_registry/list"), t.ask("config/entity_registry/list"), t.ask("config/area_registry/list")]); if (!Array.isArray(devices) || !Array.isArray(entities)) throw new Error("Home Assistant answered without a list of devices"); return { devices, entities, areas } as Omit<Home, "states">; };

export default defineInput<Settings>({
  type: "homeassistant",
  title: "Home Assistant",
  provides: ["about", "nearby"],
  mode: "live",
  staleAfter: 60_000,
  settings: settings as unknown as z.ZodType<Settings>,
  secrets: ["token"],

  setup: {
    names: ["homeassistant", "home-assistant", "ha"],
    async find(network) {
      const found = await Promise.all(network.hosts.map(async (h) => {
        if (!(await network.open(h.address, 8123))) return [];
        const url = `http://${h.name ?? h.address}:8123`;
        await network.turn();
        const answer = await fetch(`http://${h.address}:8123/manifest.json`, { redirect: "manual", signal: AbortSignal.timeout(3000) }).then((r) => r.text(), () => "");
        return /"name":\s*"Home Assistant"/.test(answer.slice(0, 20_000)) ? [{ text: `Home Assistant at ${h.name ?? h.address}:8123`, settings: { url } }] : [];
      }));
      return [...new Map(found.flat().map((f) => [f.settings.url, f])).values()];
    },
    async ask(prompt, start) {
      const url = await prompt.text("Address of Home Assistant", start.url ?? "http://homeassistant.local:8123");
      prompt.say("  It needs a long-lived access token: in Home Assistant, click your name at the bottom left, then Security, and at the very bottom \"Create token\".\n  A token can do what its user can, so better make a user for it that isn't an administrator. localnet3d only ever reads.");
      return settings.parse({ url, token: (await prompt.secret("Token")).trim() });
    },
    async test(s) {
      const t = await Talk.open(s.url, s.token);
      try {
        const home = await registries(t), facts = abouts({ ...home, states: (await t.ask("get_states")) as Home["states"] }, "test", Date.now());
        return { ok: true, text: `knows ${home.devices.length} devices, and ${new Set(facts.flatMap((f) => (f.fact === "about" ? [f.id.split(" ")[0]] : []))).size} of them can be recognized on a network` };
      } finally { t.close(); }
    },
  },

  create: (s, { id, now }) => ({
    async run(emit, stop) {
      const talk = await Talk.open(s.url, s.token, stop), over = () => talk.close();
      stop.addEventListener("abort", over);
      try {
        let home = await registries(talk), read = now();
        await every(s.seconds * 1000, stop, async () => {
          if (now() - read > ANEW) { home = await registries(talk); read = now(); }
          emit(abouts({ ...home, states: (await talk.ask("get_states")) as Home["states"] }, id, now()));
        });
      } catch (e) { if (!stop.aborted) throw e; } finally { stop.removeEventListener("abort", over); talk.close(); }
    },
  }),
});
