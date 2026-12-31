// Rebuilds inputs/discover/makers.json from the public registry of the IEEE, which hands out these numbers: node scripts/makers.mjs
import { writeFileSync } from "node:fs";
const answer = await fetch("https://standards-oui.ieee.org/oui/oui.csv", { headers: { "user-agent": "Mozilla/5.0 (compatible; localnet3d)" } });
if (!answer.ok) throw new Error(`the list isn't available: ${answer.status}`);
const by = new Map(), legal = /[\s,]+(inc|corp(oration)?|co|ltd|llc|gmbh|ag|sas|sa|b\.?v|limited|company|technolog(y|ies)|international|electronics?|communications?|trading|group|holdings?|\((shenzhen|china|usa|taiwan)\))\b\.?/gi;
/** Older entries are all in capitals. Short words stay, because they are mostly abbreviations. */
const calm = (name) => (/[a-z]/.test(name) ? name : name.replace(/[A-Z]{5,}/g, (w) => w[0] + w.slice(1).toLowerCase()));
// MA-L,0000F3,"Name, with quotes if it has a comma",address
const lines = [...(await answer.text()).matchAll(/^MA-L,([0-9A-F]{6}),(?:"((?:[^"]|"")*)"|([^,\r\n]*))/gm)].sort((a, b) => (a[1] < b[1] ? -1 : 1));
for (const [, number, quoted, plain] of lines) {
  const full = (quoted?.replaceAll('""', '"') ?? plain).replace(/\s+/g, " ").trim(), name = calm(full.replace(legal, "").replace(/[,.\s]+$/, "").trim() || full);
  if (!full || /^(private|ieee registration)/i.test(full)) continue;
  by.set(name, [...(by.get(name) ?? []), number.toLowerCase()]);
}
if (by.size < 15000) throw new Error("that list is too short to be right");
writeFileSync(new URL("../inputs/discover/makers.json", import.meta.url), `{\n${[...by].sort(([a], [b]) => (a < b ? -1 : 1)).map(([n, l]) => `${JSON.stringify(n)}:${JSON.stringify(l.join(" "))}`).join(",\n")}\n}\n`);
console.log(by.size, "makers");
