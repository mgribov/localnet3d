/** Judges every source, and says what the picture lacks and why. */
import type { KnownHost } from "../../engine/src/identity.ts";
import type { FactType } from "../../engine/src/facts.ts";
import { INPUTS } from "../../inputs/index.ts";
import { isOn } from "../../inputs/discover/index.ts";
import { how } from "../../inputs/lib/how.ts";
import { hush } from "./runner.ts";
import type { Settings } from "./settings.ts";

export interface Line { is: "good" | "bad" | "missing"; text: string; hint?: string }

export async function doctor(s: Settings, known: KnownHost[]): Promise<Line[]> {
  const lines = await Promise.all(s.inputs.map(async (i): Promise<Line> => {
    const r = await i.module.setup.test(i.settings).catch((e: Error) => ({ ok: false, text: e.message }));
    return { is: r.ok ? "good" : "bad", text: `${i.title}: ${hush(i, r.text)}` };
  }));
  if (!["127.0.0.1", "::1", "localhost"].includes(s.page.address) && !s.page.https && !s.page.certificate) lines.push({ is: "bad", text: "The page isn't encrypted, so its password can be read on the way.", hint: `Run: ${how("setup")}, and say yes to encryption` });
  const has = (t: string) => s.inputs.find((i) => i.module.type === t), missing = (text: string, hint?: string) => void lines.push({ is: "missing", text, ...(hint && { hint }) });
  const discover = has("discover")?.settings as { ear?: { ssh?: string }; ask: boolean; ranges: string[] } | undefined;

  if (!s.inputs.length) missing("There are no sources, so nothing can be shown.", `Run: ${how("setup")}`);
  if (!discover) missing("New devices are only found by the other sources, and many stay without a kind.", "Run setup and turn on discovery.");
  else {
    if (!discover.ear) missing("It doesn't listen, so devices are only noticed when asked.", "Setup can listen on this computer, or through another one over SSH.");
    if (!discover.ask) missing("It isn't allowed to ask, so silent devices may take hours to appear.", "Run setup again if you want to allow it.");
    else if (!isOn(discover.ranges)) missing("This computer isn't on that network itself, so questions to everyone at once can't get there. Each device is asked on its own instead.");
  }
  const lacks = (fact: FactType, text: string) => { if (!s.inputs.some((i) => i.module.provides.includes(fact))) missing(text, `These sources can tell: ${Object.values(INPUTS).filter((m) => m.type !== "demo" && m.provides.includes(fact)).map((m) => m.title).join(", ")}. Add one in setup.`); };
  lacks("traffic", "Nobody reports traffic, so there are no speeds.");
  for (const m of new Set(s.inputs.map((i) => i.module))) if (m.limits) missing(m.limits.text, m.limits.hint);
  lacks("port", "No switch is connected, so cables and link speeds are unknown.");
  lacks("health", "Nobody watches the hosts, so problems on them don't show.");
  if (!s.owners) missing("It isn't allowed to fetch the list of who owns which internet address, so internet hosts aren't grouped by company.", "Remove owners: false from the settings, or run setup.");
  const nameless = known.filter((h) => !h.names.length && h.macs.length).length;
  if (nameless) missing(`${nameless} device${nameless === 1 ? " has" : "s have"} no name.`, "Give them one in setup, or in your DNS.");
  return lines;
}
