/** The questions of `localnet3d setup`. It has no terminal or network of its own: both are passed in. */
import { inRange, toNumber, toRange } from "../../engine/src/addresses.ts";
import type { Found, InputModule, NetworkView, Prompt, Tools } from "../../engine/src/input.ts";
import { SettingsError } from "../../server/src/settings.ts";
import { hashPassword } from "../../server/src/login.ts";
import { HOST_KINDS } from "../../engine/src/facts.ts";
import type { HostKind } from "../../engine/src/facts.ts";
import { KIND_WORDS, SHAPE_NAMES, USUAL } from "../../engine/src/shapes.ts";
import { earSettings, installCommand } from "../../inputs/lib/ear.ts";
import type { EarSettings } from "../../inputs/lib/ear.ts";
import type { Device, Net } from "./net.ts";

type HostAnswer = { match: string; private?: boolean; kind?: string; name?: string; shape?: string };
export interface Answers {
  network?: { router?: string };
  page?: object;
  owners?: boolean;
  shapes?: Record<string, string>;
  groups?: { name: string; ranges: string[]; direct?: boolean }[];
  hosts?: HostAnswer[];
  inputs?: ({ id: string; type: string; title?: string } & Record<string, unknown>)[];
}

export function addressesOf(range: string): string[] {
  const r = toRange(range)!, out: string[] = [];
  for (let n = r.first + 1n; n < r.last && out.length < 1024; n++) out.push([24n, 16n, 8n, 0n].map((s) => (n >> s) & 255n).join("."));
  return out;
}

const direct = (a: Answers) => (a.groups ?? []).filter((g) => g.direct).flatMap((g) => g.ranges);
const discovery = (a: Answers) => a.inputs?.find((i) => i.type === "discover") as { ear?: EarSettings; ask?: boolean } | undefined;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** These settings hold passwords and a permission to ask, for one network only. */
async function sameNetwork(prompt: Prompt, net: Net, old: Answers): Promise<void> {
  const { mac } = net.router();
  if (mac && old.network?.router && old.network.router !== mac && !(await prompt.yes("The network of these settings had another router. Is this the same network, with a new router?", false)))
    throw new SettingsError("Then this is another network. Run setup again and choose \"A new one\".");
}

/** Ranges, router and other networks. */
async function network(prompt: Prompt, net: Net, old: Answers): Promise<Answers> {
  const answers = { ...old }, { address: gateway, mac, virtual } = net.router(), main = old.groups?.find((g) => g.direct);
  if (virtual) prompt.say("This computer is a virtual machine behind a network of its own, so it can't tell which network you mean.");
  const guess = main?.ranges[0] ?? (gateway && !virtual ? gateway.replace(/\d+$/, "0/24") : "192.168.1.0/24");
  let range = "";
  while (!range) {
    const said = (await prompt.text("Address range of the main network", guess)).trim(), r = toRange(said);
    if (r && !r.v6 && r.bits >= 16 && r.bits <= 30) range = said; else prompt.say(`"${said}" isn't a range like 192.168.1.0/24.`);
  }
  const oldRouter = old.hosts?.find((h) => h.kind === "router" && toNumber(h.match) !== undefined);
  let router = "";
  while (!router) {
    const said = (await prompt.text("Address of its router", oldRouter && inRange(oldRouter.match, toRange(range)!) ? oldRouter.match : gateway && inRange(gateway, toRange(range)!) ? gateway : addressesOf(range)[0])).trim();
    if (toNumber(said) !== undefined) router = said; else prompt.say(`"${said}" isn't an address.`);
  }
  const others = old.groups?.filter((g) => g !== main) ?? [], shown = others.map((g) => `${g.name}=${g.ranges.join("+")}`).join(", ");
  const extra = await prompt.text("Other local networks, as Name=range, separated by commas", shown);
  const parsed = extra === shown ? [] : extra.split(",").map((x) => x.trim()).filter(Boolean).flatMap((x) => {
    const [name, ranges] = x.includes("=") ? x.split("=") : [x, x], list = ranges!.split("+").map((y) => y.trim());
    if (list.every((y) => toRange(y))) return [{ name: name!.trim(), ranges: list }];
    prompt.say(`Leaving out "${x}": not a range.`);
    return [];
  });
  const more: NonNullable<Answers["groups"]> = extra === shown ? [...others] : []; // a name may have a comma in it
  for (const g of parsed) {
    const before = others.find((o) => o.name === g.name);
    // Then the hardware addresses seen there are the devices' own, and not the router's.
    const direct = before ? before.direct : await prompt.yes(`Is ${g.name} on the same cable or Wi-Fi as the main network, without a router in between?`, false);
    more.push({ ...g, ...(direct && { direct }) });
  }
  answers.groups = [{ name: main?.name ?? "LAN", ranges: [range, ...(main?.ranges.slice(1) ?? [])], direct: true }, ...more];
  const oldHosts: HostAnswer[] = (old.hosts ?? []).map((h) => (h === oldRouter ? { ...h, match: router } : { ...h }));
  if (!oldHosts.some((h) => h.kind === "router")) { // it stands in the middle of the picture
    const own = oldHosts.find((h) => h.match === router);
    if (own) own.kind = "router"; else oldHosts.unshift({ match: router, kind: "router" });
  }

  if (mac) answers.network = { ...old.network, router: mac };
  answers.hosts = oldHosts;
  return answers;
}
const routerOf = (a: Answers) => a.hosts!.find((h) => h.kind === "router" && toNumber(h.match) !== undefined)?.match ?? a.hosts!.find((h) => h.kind === "router")!.match;

interface Seen { devices: Device[]; found: Map<InputModule, Found<any>[]> }
/** After a yes, looks for devices and sources on the own networks. Without one it only listens. */
async function look(prompt: Prompt, net: Net, modules: InputModule[], old: Answers, ear: EarSettings | undefined, willing: boolean, router: string): Promise<{ answers: Answers; yes: boolean } & Seen> {
  const answers: Answers = { ...old, inputs: [...(old.inputs ?? [])] }, near = direct(answers), size = near.map((x) => toRange(x)!).reduce((n, x) => n + (x.v6 ? 0 : 2 ** (32 - x.bits)), 0);
  let devices: Device[] = [];
  if (size > 1024) prompt.say("  That is a big network. Only the first 1024 addresses can be asked.");
  const found = new Map<InputModule, Found<any>[]>(), yes = await prompt.yes(`May I look for devices and sources on ${near.join(" and ")}? I look which addresses answer, ask them what they are, and try a few usual ports, at most 50 packets a second. Only do this on a network you are allowed to test.`, willing);
  if (yes) {
    const [seen, names] = await Promise.all([net.look({ ranges: near, ...(ear && { ear }), ask: true, seconds: 90, progress: changes((n) => prompt.say(`  Looking ... ${n} devices so far`)) }), net.names(near.filter((r) => !toRange(r)!.v6).flatMap(addressesOf).slice(0, 1024))]);
    devices = seen.map((d) => ({ ...d, ...(!d.name && d.address && names.get(d.address) && { name: names.get(d.address)! }) }));
    // A device can call itself anything, and a source's page is opened by name. So only names that DNS leads back to the address are used.
    const sure = new Map<string, string | undefined>([[router, undefined], ...devices.flatMap((d) => (d.address && !d.address.includes(":") ? [[d.address, undefined] as const] : []))]);
    await Promise.all([...names].map(async ([a, name]) => { sure.set(a, (await net.find(name)) === a ? name : undefined); }));
    const view: NetworkView = { router, hosts: [...sure].map(([address, name]) => ({ address, ...(name && { name }) })), open: net.open, turn: net.turn };
    // Several names can lead to one address, and web pages care which one is used, so the full one is tried first.
    const domain = usual([...sure.values()].map((n) => n?.split(".").slice(1).join(".") ?? "").filter(Boolean));
    for (const n of new Set(modules.flatMap((m) => m.setup.names ?? []))) for (const name of [...(domain ? [`${n}.${domain}`] : []), n]) {
      const address = await net.find(name);
      if (address) { view.hosts.push({ address, name }); break; }
    }
    view.hosts = view.hosts.filter((h) => near.some((r) => inRange(h.address, toRange(r)!))); // a name can lead anywhere, the yes only covers these
    await Promise.all(modules.map(async (m) => { const f = await m.setup.find?.(view).catch(() => []); if (f?.length) found.set(m, f); }));
    answers.inputs = withDiscovery(answers.inputs!, near, ear, true);
    prompt.say(`  ${devices.length} devices`);
    prompt.say([...found.values()].flat().map((f) => `  found ${f.text}`).join("\n") || "  Nothing found. You can still type in what you know.");
  } else {
    if (ear) devices = await net.look({ ranges: near, ear, ask: false, seconds: 45, progress: changes((n) => prompt.say(`  Listening ... ${n} devices so far`)) });
    answers.inputs = withDiscovery(answers.inputs!, near, ear, false);
  }
  return { answers, yes, devices, found };
}

/** Adds, changes and removes sources. */
async function sources(prompt: Prompt, modules: InputModule[], old: Answers, found: Seen["found"], tools: Tools | undefined): Promise<Answers> {
  const answers: Answers = { ...old, inputs: [...(old.inputs ?? [])] };
  for (;;) {
    const have: NonNullable<Answers["inputs"]> = answers.inputs!.filter((i) => i.type !== "discover"), choices = [
      ...[...found].flatMap(([m, list]) => list.filter((f) => !have.some((i) => i.type === m.type && Object.entries(f.settings).every(([k, v]) => i[k] === v))).map((f) => ({ name: `Add ${f.text}`, value: { m, start: f.settings as object, f } }))),
      ...modules.filter((m) => m.type !== "discover").map((m) => ({ name: `Add another source: ${m.title}`, value: { m, start: {}, f: undefined } })),
      ...have.flatMap((i) => { const m = modules.find((x) => x.type === i.type); return m ? [{ name: `Change ${i.id}`, value: { change: i, m } }] : []; }),
      ...have.map((i) => ({ name: `Remove ${i.id}`, value: { remove: i.id } })),
    ];
    const pick: any = await prompt.choose<any>(have.length ? `Sources so far: ${have.map((i) => i.id).join(", ")}` : "No sources yet", [{ name: "Done, continue", value: undefined }, ...choices]);
    if (!pick) break;
    if (pick.remove) { answers.inputs = answers.inputs!.filter((i) => i.id !== pick.remove); continue; }
    if (pick.change) { const { id: _, type: __, ...start } = pick.change; await add(prompt, pick.m, without(start, pick.m.secrets), answers, tools, pick.change); continue; }
    if (await add(prompt, pick.m, pick.start, answers, tools) && pick.f) found.set(pick.m, found.get(pick.m)!.filter((f) => f !== pick.f));
  }
  return answers;
}

/** Corrects what devices are taken for, and hides names. */
async function people(prompt: Prompt, old: Answers, devices: Device[]): Promise<Answers> {
  const answers = { ...old }, oldHosts: HostAnswer[] = (old.hosts ?? []).map((h) => ({ ...h }));
  const shapes = { ...old.shapes };
  await correct(prompt, devices, oldHosts, shapes);
  if (Object.keys(shapes).length) answers.shapes = shapes; else delete answers.shapes;
  const hidden = await prompt.text("Devices to show without their name, by name or address, separated by commas", oldHosts.filter((h) => h.private).map((h) => h.match).join(", "));
  const matches = hidden.split(",").map((x) => x.trim()).filter(Boolean);
  answers.hosts = [...oldHosts.map(({ private: _, ...h }) => (matches.includes(h.match) ? { ...h, private: true } : h)).filter((h) => Object.keys(h).length > 1), ...matches.filter((m) => !oldHosts.some((h) => h.match === m)).map((match) => ({ match, private: true }))];
  return answers;
}

async function owners(prompt: Prompt, old: Answers): Promise<Answers> {
  const answers = { ...old };
  if (await prompt.yes("May I fetch a list of who owns which internet address, once a month (7 MB from db-ip.com)? It groups internet hosts by company. Nothing about your network is sent.", old.owners !== false)) delete answers.owners; else answers.owners = false;
  return answers;
}

/** Who may open the page, and how. */
async function page(prompt: Prompt, old: Answers): Promise<Answers> {
  const answers = { ...old };
  const page = (old.page ?? {}) as { address?: string; password?: string; certificate?: string; https?: boolean };
  if (await prompt.yes("Open it from other computers too? That needs a password.", !!page.password)) {
    let password = "";
    for (;;) {
      password = await prompt.secret(page.password ? "New password, or nothing to keep the old one" : "Password for the page");
      if (!password && page.password) break;
      if (password.length >= 8) break;
      prompt.say("Please use at least 8 characters.");
    }
    answers.page = { ...page, address: page.address && !["127.0.0.1", "::1", "localhost"].includes(page.address) ? page.address : "0.0.0.0", password: password ? hashPassword(password) : page.password };
    if (!page.certificate) {
      const https = await prompt.yes("Encrypt it, with a certificate made here? The browser warns you once, because nobody else vouches for it. Without it, the password can be read on the way.", page.https !== false);
      if (https) (answers.page as typeof page).https = true; else (answers.page as typeof page).https = false;
    }
  } else {
    const { address: _, password: __, https: ___, ...rest } = page;
    answers.page = rest;
  }
  return answers;
}

async function together(prompt: Prompt, old: Answers): Promise<Answers> {
  const { together: before, ...page } = (old.page ?? {}) as { together?: boolean };
  const yes = await prompt.yes("Shall people who look at the page at the same time see each other in it, as small balls with a name?", !!before);
  return { ...old, page: { ...page, ...(yes && { together: true }) } };
}

/** The first time: one question after the other. */
export async function setup(prompt: Prompt, net: Net, modules: InputModule[], old: Answers = {}): Promise<Answers> {
  prompt.say("\n1 of 5: your network");
  await sameNetwork(prompt, net, old);
  let answers = await network(prompt, net, old);
  prompt.say("\n2 of 5: listening\nDevices announce themselves all the time. Listening to that sends nothing.");
  const before = discovery(old), ear = await listen(prompt, net, direct(answers), net.router().virtual, before?.ear);
  prompt.say("\n3 of 5: where the data comes from");
  // Only Enter never turns an earlier no into a yes.
  const seen = await look(prompt, net, modules, answers, ear, old.inputs ? !!before?.ask : true, routerOf(answers));
  answers = await sources(prompt, modules, seen.answers, seen.found, net.tools);
  prompt.say("\n4 of 5: the devices");
  answers = await owners(prompt, await people(prompt, answers, seen.devices));
  prompt.say("\n5 of 5: the page");
  answers = await page(prompt, answers);
  return (answers.page as { password?: string }).password ? together(prompt, answers) : answers;
}

/** Later: a list of what can be changed, with how it is now. Without a result, nothing is to be saved. `known` are devices that were seen before. */
export async function change(prompt: Prompt, net: Net, modules: InputModule[], old: Answers, known: Device[] = []): Promise<Answers | undefined> {
  await sameNetwork(prompt, net, old);
  const { mac, virtual } = net.router();
  let answers: Answers = { ...old, ...(mac && { network: { ...old.network, router: mac } }) }, devices = known, found: Seen["found"] = new Map();
  const start = answers;
  const steps: Record<string, () => Promise<void>> = {
    async page() {
      answers = await page(prompt, answers);
      const now = answers.page as { port?: number };
      for (;;) {
        const said = Number(await prompt.text("Port", String(now.port ?? 8420)));
        if (Number.isInteger(said) && said > 0 && said < 65536) { answers.page = { ...now, ...((now.port || said !== 8420) && { port: said }) }; return; }
        prompt.say("A port is a number from 1 to 65535.");
      }
    },
    async together() { answers = await together(prompt, answers); },
    async sources() { answers = await sources(prompt, modules, answers, found, net.tools); },
    async devices() {
      if (!devices.length) prompt.say("  No devices are known yet. Look for them first, or give names to hide.");
      answers = await people(prompt, answers, devices);
    },
    async look() {
      const seen = await look(prompt, net, modules, answers, discovery(answers)?.ear, !!discovery(answers)?.ask, routerOf(answers));
      devices = [...seen.devices, ...devices.filter((d) => !seen.devices.some((x) => (d.mac && x.mac === d.mac) || (d.address && x.address === d.address)))];
      if (!seen.yes) return; // what it may do while it runs is another question
      answers = seen.answers; found = seen.found;
      if ([...found.values()].flat().length) answers = await sources(prompt, modules, answers, found, net.tools);
    },
    async find() {
      const near = direct(answers), ear = await listen(prompt, net, near, virtual, discovery(answers)?.ear);
      const ask = await prompt.yes(`May localnet3d also ask the devices on ${near.join(" and ")} what they are, while it runs? At most 50 packets a second. Only do this on a network you are allowed to test.`, !!discovery(answers)?.ask);
      answers = { ...answers, inputs: withDiscovery(answers.inputs ?? [], near, ear, ask) };
    },
    async network() {
      const before = direct(answers), had = discovery(answers);
      answers = await network(prompt, net, answers);
      const near = direct(answers);
      if (!had || same(before, near)) return;
      // The earlier yes was for other addresses.
      const ask = !!had.ask && (await prompt.yes(`May localnet3d ask the devices on ${near.join(" and ")} what they are, too? Only do this on a network you are allowed to test.`, false));
      answers = { ...answers, inputs: withDiscovery(answers.inputs ?? [], near, had.ear, ask) };
    },
    async owners() { answers = await owners(prompt, answers); },
    async all() { answers = await setup(prompt, net, modules, answers); },
  };
  if (!answers.groups?.some((g) => g.direct) || !answers.hosts?.some((h) => h.kind === "router")) { prompt.say("These settings don't say yet what your network is."); await steps.network!(); }
  for (;;) {
    const { page: p = {}, inputs = [], hosts = [], groups = [] } = answers, now = p as { password?: string; https?: boolean; certificate?: string; port?: number; together?: boolean }, d = discovery(answers), own = inputs.filter((i) => i.type !== "discover"), hidden = hosts.filter((h) => h.private).length, corrected = hosts.filter((h) => h.kind !== "router").length;
    const pick = await prompt.choose<string>(same(answers, start) ? "What would you like to change?" : "What else? Nothing is saved yet", [
      { name: `The page: ${now.password ? `open to other computers, ${now.https || now.certificate ? "encrypted" : "NOT encrypted"}` : "only for this computer"}, port ${now.port ?? 8420}`, value: "page" },
      { name: `People at the same time: ${now.together ? "see each other" : "don't see each other"}`, value: "together" },
      { name: `Sources: ${own.map((i) => i.id).join(", ") || "none"}`, value: "sources" },
      { name: `Devices: names, kinds and shapes (${corrected} of your own${hidden ? `, ${hidden} hidden` : ""})`, value: "devices" },
      { name: "Look for new devices and sources now", value: "look" },
      { name: `Finding devices while it runs: ${[d?.ear && `listening ${earText(d.ear)}`, d?.ask && "asking them"].filter(Boolean).join(", and ") || "off"}`, value: "find" },
      { name: `Networks: ${groups.map((g) => `${g.name} ${g.ranges.join(" ")}`).join(", ")}`, value: "network" },
      { name: `Owners of internet addresses: ${answers.owners === false ? "not fetched" : "fetched once a month"}`, value: "owners" },
      { name: "Everything, step by step", value: "all" },
      { name: "Done, save it", value: "done" },
      { name: "Leave without saving", value: "leave" },
    ]);
    if (pick === "done") return same(answers, old) ? undefined : answers;
    if (pick === "leave") return undefined;
    await steps[pick]!();
  }
}

/** Asks for one source and tries it, until it works or the person gives up. */
async function add(prompt: Prompt, m: InputModule, start: object, answers: Answers, tools: Tools | undefined, /** the one it takes the place of */ instead?: { id: string; type: string }): Promise<boolean> {
  for (;;) {
    let settings: any, result: { ok: boolean; text: string };
    try {
      settings = await m.setup.ask(prompt, start, tools);
      result = await m.setup.test(settings);
    } catch (e) {
      const issues = (e as { issues?: { path: PropertyKey[]; message: string }[] }).issues;
      result = { ok: false, text: issues ? issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(", ") : (e as Error).message };
    }
    prompt.say(result.ok ? `  ${m.title} works: ${result.text}` : `  ${m.title} doesn't work yet: ${result.text}`);
    if (!result.ok) {
      const next = await prompt.choose("What now?", [{ name: "Try again", value: "again" }, { name: instead ? "Leave it as it was" : "Leave it out", value: "skip" }, ...(settings ? [{ name: "Keep it anyway, it may be off right now", value: "keep" }] : [])]);
      if (next === "again") { start = { ...start, ...without(settings, m.secrets) }; continue; }
      if (next === "skip") return false;
    }
    if (instead) {
      // What setup never asks for was set by hand, and stays.
      const by = Object.fromEntries(Object.entries(instead).filter(([k]) => ["title", "seconds", "look", "sampling"].includes(k)));
      answers.inputs = answers.inputs!.map((i) => (i === instead ? { ...settings, ...by, id: instead.id, type: instead.type } : i));
      return true;
    }
    const taken = new Set(answers.inputs!.map((i) => i.id));
    let id = m.type, n = 2;
    while (taken.has(id)) id = `${m.type}-${n++}`;
    answers.inputs!.push({ id, type: m.type, ...settings });
    return true;
  }
}
/** Only when the number is another one. */
const changes = (tell: (n: number) => void) => { let last = 0; return (n: number) => { if (n !== last) tell((last = n)); }; };
const usual = (list: string[]) => { const n = new Map<string, number>(); for (const x of list) n.set(x, (n.get(x) ?? 0) + 1); return [...n].sort((a, b) => b[1] - a[1])[0]?.[0]; };
const without = (o: Record<string, unknown> | undefined, keys: string[]) => Object.fromEntries(Object.entries(o ?? {}).filter(([k]) => !keys.includes(k)));

/** The discovery input goes first, so that its kinds count. Without an ear or permission there is nothing for it to do. */
function withDiscovery(inputs: NonNullable<Answers["inputs"]>, ranges: string[], ear: EarSettings | undefined, ask: boolean): NonNullable<Answers["inputs"]> {
  const old = inputs.find((i) => i.type === "discover"), rest = inputs.filter((i) => i !== old), { ear: _, ...kept } = old ?? { id: "discover", type: "discover" };
  return ear || ask ? [{ ...kept, id: kept.id, type: kept.type, ranges, ...(ear && { ear }), ask }, ...rest] : rest;
}

const earText = (e: EarSettings) => (e.ssh ? `through ${e.ssh}${e.interface ? `, port ${e.interface}` : ""}` : `on ${e.interface}`);

async function listen(prompt: Prompt, net: Net, ranges: string[], virtual: boolean, old: EarSettings | undefined): Promise<EarSettings | undefined> {
  for (;;) {
    const own = virtual ? [] : net.ports(), pick = await prompt.choose<EarSettings | "ssh" | undefined>("How may I listen?", [
      ...(old ? [{ name: `As before, ${earText(old)}`, value: old }] : []), ...own.map((p) => ({ name: `On this computer's network port ${p}`, value: { interface: p } })),
      { name: "Through another computer on that network, over SSH", value: "ssh" as const }, { name: "Not at all", value: undefined }]);
    if (!pick) return undefined;
    let ear: EarSettings;
    if (pick === "ssh") {
      if (virtual) prompt.say("Your router is a good choice, if you can log in to it and it has tcpdump.");
      const parts = earSettings.safeParse({ ssh: (await prompt.text("Its login, such as root@router", old?.ssh ?? "")).trim(), interface: (await prompt.text("Its network port on your network, such as eth0", old?.interface ?? "")).trim() });
      if (!parts.success) { prompt.say(`  ${parts.error.issues[0]!.message}`); continue; }
      ear = parts.data;
      const { key, line } = await net.key(ear.interface!), at = ear.ssh!.split("@");
      prompt.say(`\nThis key can only run tcpdump there, and only hears devices announcing themselves, as long as this whole line, from its first word on, is in ~/.ssh/authorized_keys of ${at.at(-2) ?? "that user"} on ${at.at(-1)}:\n\n${line}\n\nIn another window, in this folder, this command puts it there:\n\n${installCommand(ear, line.slice(line.lastIndexOf("ssh-ed25519")))}\n`);
      if (!(await prompt.yes("Is it there?", true))) continue;
      ear = { ...ear, key };
    } else ear = pick;
    prompt.say("  Listening for 12 seconds ...");
    const r = await net.hear(ear, ranges).catch((e: Error) => ({ ok: false, text: e.message }));
    prompt.say(`  ${r.text}`);
    if (r.ok) return ear;
    const next = await prompt.choose("What now?", [{ name: "Try again", value: "again" }, { name: "Keep it anyway", value: "keep" }, { name: "Go on without listening", value: "skip" }]);
    if (next === "keep") return ear;
    if (next === "skip") return undefined;
  }
}

/** Shows what was found, and lets the person correct guesses. */
async function correct(prompt: Prompt, devices: Device[], hosts: HostAnswer[], shapes: Record<string, string>): Promise<void> {
  const setting = (d: Device) => hosts.find((h) => [d.mac, d.address, d.name?.toLowerCase(), d.name?.toLowerCase().split(".")[0]].includes(h.match.toLowerCase()));
  const line = (d: Device) => { const s = setting(d); return `${(d.address ?? "").padEnd(15)} ${(s?.name ?? d.name ?? "(no name)").slice(0, 28).padEnd(28)} ${(s?.kind ?? d.kind ?? "?").padEnd(9)}${s?.private ? " name hidden" : ` ${d.maker ?? ""}`}`; };
  const usual = (kind: string | undefined) => shapes[kind ?? "unknown"] ?? USUAL[(kind ?? "unknown") as HostKind];
  while (devices.length) {
    const d = await prompt.choose<Device | "shape" | undefined>("Is anything wrong or missing?", [{ name: "Done, continue", value: undefined }, ...devices.map((x) => ({ name: line(x), value: x })), { name: "Change the shape of a kind", value: "shape" }]);
    if (!d) return;
    if (d === "shape") {
      const kind = await prompt.choose<HostKind>("Which kind?", HOST_KINDS.map((k) => ({ name: `${KIND_WORDS[k]} (${usual(k)})`, value: k })));
      const shape = await prompt.choose<string | undefined>("Which shape?", [{ name: `${USUAL[kind]}, as usual`, value: undefined }, ...SHAPE_NAMES.filter((x) => x !== USUAL[kind]).map((x) => ({ name: x, value: x as string }))]);
      if (shape) shapes[kind] = shape; else delete shapes[kind];
      continue;
    }
    if (d.why) prompt.say(`  Taken for ${d.kind ?? "unknown"} because ${d.why}`);
    let s = setting(d);
    if (!s) hosts.push((s = { match: d.mac ?? d.address! })); // the hardware address stays when the other one changes
    const name = (await prompt.text("Its name", s.name ?? d.name ?? "")).trim(), kind = await prompt.choose<string | undefined>("What is it?", [...(s.kind ? [{ name: `As before (${s.kind})`, value: s.kind }] : []), { name: `As guessed (${d.kind ?? "unknown"})`, value: undefined }, ...HOST_KINDS.filter((k) => k !== "internet").map((k) => ({ name: KIND_WORDS[k], value: k as string }))]);
    const own = usual(kind ?? d.kind), shape = await prompt.choose<string | undefined>("Its shape?", [...(s.shape ? [{ name: `As before (${s.shape})`, value: s.shape }] : []), { name: `Like others of its kind (${own})`, value: undefined }, ...SHAPE_NAMES.filter((x) => x !== own).map((x) => ({ name: x, value: x as string }))]);
    if (shape) s.shape = shape; else delete s.shape;
    if (name && name !== d.name) s.name = name; else if (name) delete s.name;
    if (kind) s.kind = kind; else delete s.kind;
    if (await prompt.yes("Hide its name, because it is somebody's own device?", !!s.private)) s.private = true; else delete s.private;
    if (Object.keys(s).length === 1) hosts.splice(hosts.indexOf(s), 1);
  }
}
