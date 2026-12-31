/** The smallest useful input, and the example in the README. It reports made-up traffic a minute late, as NetFlow does. */
import { z } from "zod";
import { defineInput, every } from "../../engine/src/input.ts";

const settings = z.strictObject({ bytes: z.number().positive(), password: z.string().optional(), fail: z.string().optional() });

export const toy = defineInput<z.infer<typeof settings>>({
  type: "toy",
  title: "Toy",
  provides: ["traffic"],
  mode: "live",
  staleAfter: 60_000,
  settings,
  secrets: ["password"],
  setup: {
    ask: async (prompt) => ({ bytes: Number(await prompt.text("How many bytes a minute?", "1000000")) }),
    test: async (s) => ({ ok: true, text: `will report ${s.bytes} bytes a minute` }),
  },
  create: (s, { id, now }) => ({
    run: (emit, stop) => every(1000, stop, async () => {
      if (s.fail) throw new Error(s.fail);
      const at = now();
      emit([{
        fact: "traffic", source: id, at, id: "only", from: at - 120_000, to: at - 60_000, opener: "a",
        a: { address: "10.0.0.1", port: 40000 }, b: { address: "10.0.0.2", port: 443 },
        protocol: "TLS", transport: "tcp", bytesAB: s.bytes / 10, bytesBA: (s.bytes * 9) / 10,
      }]);
    }),
  }),
});
