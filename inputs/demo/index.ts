import { z } from "zod";
import { defineInput, every } from "../../engine/src/input.ts";
import { DemoNetwork, TROUBLES } from "./network.ts";

const settings = z.strictObject({
  seed: z.string().min(1).default("demo"),
  /** which source it plays, so that one of them can fail while the others go on */
  part: z.enum(["all", "traffic", "health", "switch"]).default("all"),
  trouble: z.array(z.enum(TROUBLES)).default([]),
  fail: z.string().optional(),
});
type Settings = z.infer<typeof settings>;

export default defineInput<Settings>({
  type: "demo",
  title: "Demo",
  provides: ["host", "traffic", "health", "link", "port", "about", "nearby"],
  mode: "live",
  staleAfter: 15_000,
  settings: settings as unknown as z.ZodType<Settings>,
  secrets: [],
  setup: { ask: async () => settings.parse({}), test: async () => ({ ok: true, text: "a made-up network" }) },
  create: (s, { id, now }) => {
    const net = new DemoNetwork(s.seed), totals = new Map<number, [number, number]>(), start = now(), plays = (p: Settings["part"]) => s.part === "all" || s.part === p;
    for (const t of s.trouble) net.trouble.add(t);
    return {
      run: (emit, stop) => every(2500, stop, async () => {
        if (s.fail) throw new Error(s.fail);
        if (net.trouble.has("input-stops")) return;
        const at = now();
        if (plays("traffic")) emit([...net.hosts(id, at), ...net.traffic(id, at), ...net.about(id, at), ...net.nearby(id, at)]);
        if (plays("health")) emit(net.health(id, at, start));
        if (plays("switch")) emit(net.ports(id, at, totals));
      }),
      control(name, on) {
        if (!(TROUBLES as readonly string[]).includes(name)) return false;
        if (on) net.trouble.add(name); else net.trouble.delete(name);
        return true;
      },
    };
  },
});
