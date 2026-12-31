import { confirm, input, password, select } from "@inquirer/prompts";
import type { Prompt } from "../../engine/src/input.ts";
import { INPUTS } from "../../inputs/index.ts";
import { Profiles, goodName } from "../../server/src/profiles.ts";
import { SettingsError, parseSettings, saveSettings } from "../../server/src/settings.ts";
import { printable } from "../../engine/src/text.ts";
import { readAnswers } from "./answers.ts";
import { how, packaged } from "../../inputs/lib/how.ts";
import { addresses } from "../../server/src/web.ts";
import { offerService } from "./service.ts";
import { stringify } from "yaml";
import { net } from "./net.ts";
import { change, setup } from "./setup.ts";
import { known } from "./known.ts";
import type { Answers } from "./setup.ts";

const terminal: Prompt = {
  text: (message, initial) => input({ message, ...(initial && { default: printable(initial) }) }),
  secret: (message) => password({ message, mask: "*" }),
  choose: (message, choices) => select({ message: printable(message), choices: choices.map((c) => ({ ...c, name: printable(c.name) })), pageSize: 14 }),
  yes: (message, initial = false) => confirm({ message, default: initial }),
  say: (text) => console.log(printable(text)),
};

/** Which network to set up: the one this computer is in, one of the known ones, or a new one. */
async function which(profiles: Profiles): Promise<string> {
  const names = profiles.names(), { mac } = net.router(), known = mac && names.find((n) => profiles.routerOf(n) === mac);
  if (known) { console.log(`This is the network "${known}".`); return known; }
  const pick = names.length ? await terminal.choose<string | undefined>("Which network?", [...names.map((n) => ({ name: n, value: n })), { name: "A new one", value: undefined }]) : undefined;
  if (pick) return pick;
  for (;;) {
    const name = (await terminal.text("A short name for this network", names.length ? "" : "home")).trim().toLowerCase();
    if (goodName(name) && !names.includes(name)) return name;
    console.log(names.includes(name) ? "There is one with that name already." : "Use small letters, digits and dashes.");
  }
}

let saved = false, first = true;
try {
  const from = process.argv.indexOf("--answers"), profiles = new Profiles();
  let answers: Answers, name: string;
  if (from > 0) { answers = await readAnswers(process.argv[from + 1] ?? "", true); name = process.argv.find((a) => a.startsWith("--network="))?.slice(10) ?? "home"; if (!goodName(name)) throw new Error("the name of a network has small letters, digits and dashes"); }
  else {
    console.log("localnet3d setup. Nothing is sent before you say yes, and nothing is saved before the end.\n");
    name = await which(profiles);
    const old = await readAnswers(profiles.file(name));
    const modules = Object.values(INPUTS).filter((m) => m.type !== "demo");
    if (Object.keys(old).length) {
      const next = await change(terminal, net, modules, old, known(profiles.state(name), old));
      if (!next) { console.log("Nothing was changed."); process.exit(0); }
      answers = next; first = false;
    } else answers = await setup(terminal, net, modules, old);
  }
  parseSettings(stringify(answers), "answers"); // refuse before overwriting anything
  await saveSettings(answers, profiles.file(name));
  profiles.use(name);
  saved = true;
  console.log(`\nSaved in ${profiles.file(name)}.`);
  if (packaged()) console.log(`It runs from now on, also after a restart of the computer.\nOpen it at ${addresses(parseSettings(stringify(answers)).page).join("  or  ")}\nCheck it with: ${how("doctor")}`);
  else {
    if (from < 0) await offerService(terminal, first);
    console.log(`${first ? "" : "The change counts once localnet3d is started again. If it is running, stop it with Ctrl+C first.\n"}Start it with: ${how("start")}      Check it with: ${how("doctor")}`);
  }
  process.exit(0);
} catch (e) {
  const { name, message } = e as Error;
  console.error(name === "ExitPromptError" ? `\nStopped. ${saved ? "The settings are saved." : "Nothing was saved."}` : e instanceof SettingsError ? message : printable(`Setup failed: ${message}`));
  process.exit(1);
}
