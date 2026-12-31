import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { demoOwner } from "../../inputs/demo/network.ts";
import { Owners } from "./owners.ts";
import { doctor } from "./doctor.ts";
import { fileURLToPath } from "node:url";
import { Runner } from "./runner.ts";
import { printable } from "../../engine/src/text.ts";
import { net } from "../../setup/src/net.ts";
import { Profiles, watchNetwork, whenThere } from "./profiles.ts";
import { DEMO, FOLDER, SettingsError, loadSettings, parseSettings } from "./settings.ts";
import { Store, openStore } from "./store.ts";
import { how } from "../../inputs/lib/how.ts";
import { ownCertificate, ownNames } from "./certificate.ts";
import { addresses, startWeb } from "./web.ts";

const [command = "", ...rest] = process.argv.slice(2), demo = rest.includes("--demo");
/** the built page; another folder while a new one is being tried */
const PAGE = process.env.LOCALNET3D_PAGE ?? fileURLToPath(new URL("../../web/dist", import.meta.url));

const option = (name: string) => rest.find((r) => r.startsWith(`--${name}=`))?.slice(name.length + 3);
/** The network this computer is in, or the one asked for. */
async function network(wait = false): Promise<{ name: string; file: string; state: string; router?: string }> {
  const p = new Profiles(), asked = option("network"), ping = async (a: string) => { await promisify(execFile)("ping", ["-c", "1", "-W", "1", "-n", a]); };
  const here = wait && !asked && p.names().length ? await whenThere(net.router, ping) : net.router(), name = p.choose(here, asked);
  p.use(name);
  // Asked for by name, it may be looked at from anywhere.
  return { name, file: p.file(name), state: p.state(name), ...(here.mac && !option("network") && { router: here.mac }) };
}

async function start(): Promise<void> {
  const here = demo ? undefined : await network(true), settings = here ? await loadSettings(here.file) : parseSettings(DEMO);
  const port = Number(option("port"));
  if (port) settings.page.port = port;
  const log = (t: string) => console.log(printable(`${new Date().toTimeString().slice(0, 8)} ${t}`)), over = new AbortController();
  const owners = new Owners(join(FOLDER, "owners"), { on: !demo && settings.owners, now: Date.now, log }), runner = new Runner(settings, here ? openStore(here.state, log) : new Store(":memory:"), log, demo ? demoOwner : (a) => owners.of(a), demo ? 0 : 180_000);
  // From disk before anybody appears, so that everyone gets the right place at once. Fetched for the first time, they choose again.
  if (!(await owners.load())) owners.onFirst = () => runner.regroup();
  owners.start(over.signal);
  const { page } = settings, own = !page.certificate && page.https, tls = () => ownCertificate(FOLDER, ownNames(), Date.now());
  const web = await startWeb({ runner, page, folder: PAGE, demo, ...(own && { tls: await tls() }) });
  if (own) setInterval(() => { tls().then((t) => web.renew(t), (e) => log((e as Error).message)); }, 86_400_000).unref(); // before it is over
  runner.start();
  if (page.password && !page.https && !page.certificate && !["127.0.0.1", "::1", "localhost"].includes(page.address)) log(`the page isn't encrypted, so its password can be read on the way. Run: ${how("setup")}`);
  console.log(`localnet3d shows ${here ? `the network "${here.name}"` : "a made-up network"} at ${addresses(page).join("  or  ")}`);
  if (here?.router) watchNetwork(net.router, here.router, () => {
    // Another network must not get this one's passwords and questions, nor its devices land in these files.
    console.error("This computer is in another network now, so localnet3d stops. Start it again to show that one.");
    runner.end();
    process.exit(75); // the service starts it again
  }, new AbortController().signal);
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => { runner.end(); void web.close().then(() => process.exit(0)); });
}

/** Runs every input for a few seconds, and says what came. */
async function status(): Promise<void> {
  const settings = await loadSettings((await network()).file), runner = new Runner(settings, new Store(":memory:"), () => {});
  runner.start();
  await new Promise((r) => setTimeout(r, 9000));
  for (const l of runner.engine.picture().layers) console.log(`${l.source.padEnd(16)} ${l.state.padEnd(8)} ${runner.counts.get(l.source) ?? 0} facts${l.reason ? `, ${/taken by another program/.test(l.reason) ? "its port is in use, most likely by localnet3d itself, which is running" : printable(l.reason)}` : ""}`);
  process.exit(0);
}

/** What works, what doesn't, and what is missing from the picture. It changes nothing. */
async function check(): Promise<void> {
  const { name, file, state } = await network(), settings = await loadSettings(file), store = openStore(state, () => {});
  console.log(`Checking the network "${name}". This takes a few seconds.\n`);
  for (const l of await doctor(settings, store.hosts())) console.log(printable(`${{ good: "  ok     ", bad: "  WRONG  ", missing: "  missing" }[l.is]} ${l.text}${l.hint ? `\n            ${l.hint}` : ""}`));
  store.close();
  process.exit(0);
}

const commands: Record<string, () => Promise<void>> = { start, status, doctor: check };
if (!commands[command]) { console.error("usage: localnet3d start [--demo] [--port=8420] [--network=NAME] | status | doctor"); process.exit(64); }
await commands[command]!().catch((e) => {
  console.error(e instanceof SettingsError ? e.message : e.code === "EADDRINUSE" ? `Port ${e.port} is in use. Is localnet3d running already?` : e);
  process.exit(1);
});
