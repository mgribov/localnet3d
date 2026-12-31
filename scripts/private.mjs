/**
 * Looks for private things in everything git would publish: npm run check:private
 *
 * Your own words, such as host names, domains and addresses, are read from ~/.config/localnet3d/private-words.txt, or the file in
 * LOCALNET3D_PRIVATE: one regular expression per line, # for comments. That file never belongs in the project.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url)), list = process.env.LOCALNET3D_PRIVATE ?? join(homedir(), ".config/localnet3d/private-words.txt");
const words = existsSync(list) ? readFileSync(list, "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#")).map((l) => new RegExp(l, "i")) : [];
if (!words.length) console.log(`No words of your own in ${list}, so only the general rules count.`);
/** Hardware addresses for documentation, groups, and those that are plainly made up. The last one tests the maker's name. */
const made = /^(00:00:5e:00:53|02:00:5e:00:53|dc:cd:2f:00:53|00:00:00|ff:ff:ff|01:|33:33|aa:bb:cc)/i;
const general = [["a home folder", /(?<![\w}])\/home\/(?!me\b|user\b|Zoë)[a-z][\w-]*/i], ["a private key", /BEGIN [A-Z ]*PRIVATE KEY-----\s*\S/]];
let found = 0;
for (const file of execFileSync("git", ["ls-files", "-co", "--exclude-standard"], { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean)) {
  if (file === "package-lock.json" || file === "inputs/discover/makers.json" || /\.(png|jpg)$/.test(file) || !existsSync(join(root, file))) continue;
  readFileSync(join(root, file), "utf8").split("\n").forEach((line, i) => {
    const say = (what) => { found++; console.log(`${file}:${i + 1}: ${what}`); };
    for (const w of words) { const m = w.exec(line); if (m) say(`"${m[0]}"`); }
    for (const [what, r] of general) { const m = r.exec(line); if (m) say(`${what}, "${m[0]}"`); }
    for (const [mac] of line.matchAll(/\b(?:[0-9a-f]{2}:){5}[0-9a-f]{2}\b/gi)) if (!made.test(mac)) say(`a hardware address, "${mac}"`);
  });
}
console.log(found ? `${found} found.` : "Nothing private found.");
process.exit(found ? 1 : 0);
