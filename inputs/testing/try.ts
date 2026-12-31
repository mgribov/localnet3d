/** Runs one input against its real source for a while: npm run try -- snmp settings.json [seconds] */
import { readFileSync } from "node:fs";
import { fact } from "../../engine/src/facts.ts";
import type { Fact } from "../../engine/src/facts.ts";
import { INPUTS } from "../index.ts";

const [type, file, seconds = "12"] = process.argv.slice(2), m = INPUTS[type ?? ""];
if (!m || !file) { console.error(`usage: try TYPE SETTINGS.json [SECONDS]\ntypes: ${Object.keys(INPUTS).join(" ")}`); process.exit(64); }
const settings = m.settings.parse(JSON.parse(readFileSync(file, "utf8"))), stop = AbortSignal.timeout(Number(seconds) * 1000), all: Fact[] = [];
console.log("test:", (await m.setup.test(settings).catch((e) => ({ text: `FAILED: ${e.message}` }))).text);
await m.create(settings, { id: type!, now: Date.now, log: (t) => console.log("log:", t) }).run((f) => { all.push(...f); }, stop).catch((e) => console.log("failed:", e.message));
const wrong = all.map((f) => fact.safeParse(f)).filter((r) => !r.success);
console.log(`${all.length} facts, ${wrong.length} invalid`, wrong[0]?.error?.issues[0] ?? "");
for (const kind of new Set(all.map((f) => f.fact))) { const l = all.filter((f) => f.fact === kind); console.log(`\n${kind}: ${l.length}, such as`); for (const f of l.slice(-6)) console.log(" ", JSON.stringify(f)); }
process.exit(0);
