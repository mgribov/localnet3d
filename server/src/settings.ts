/** The settings file: what it may contain, and messages that name the line of a mistake. */
import { chmod, copyFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { LineCounter, isNode, parseDocument, stringify } from "yaml";
import { z } from "zod";
import { toRange } from "../../engine/src/addresses.ts";
import { HOST_KINDS } from "../../engine/src/facts.ts";
import { SHAPE_NAMES } from "../../engine/src/shapes.ts";
import { LIMITS } from "../../engine/src/watch.ts";
import type { InputModule } from "../../engine/src/input.ts";
import { how } from "../../inputs/lib/how.ts";
import { INPUTS } from "../../inputs/index.ts";

export const FOLDER = process.env.LOCALNET3D_HOME ?? join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "localnet3d");
/** In the folder of a network, see profiles.ts. */
export const NAME = "settings.yaml";

const range = z.string().refine((r) => toRange(r) !== undefined, "not a range like 192.168.1.0/24");
const input = z.looseObject({ id: z.string().regex(/^[a-z0-9-]+$/, "use small letters, digits and dashes"), type: z.string(), title: z.string().optional() });
const shape = z.strictObject({
  /** how this network is recognized */
  network: z.strictObject({ router: z.string().regex(/^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/, "not a hardware address").optional() }).optional(),
  page: z.strictObject({
    address: z.string().default("127.0.0.1"), port: z.number().int().min(1).max(65535).default(8420),
    /** made by setup. Without it, the page is only for this computer. */
    password: z.string().regex(/^scrypt:[0-9a-f]+:[0-9a-f]+$/, `only setup can make this. Run: ${how("setup")}`).optional(),
    certificate: z.string().optional(), key: z.string().optional(),
    /** encrypted with a certificate that localnet3d makes itself */
    https: z.boolean().optional(),
    /** people who look at the same time see each other */
    together: z.boolean().optional(),
    /** visitors from the internet get the Bluetooth view, too */
    bluetooth: z.boolean().optional(),
  }).prefault({}),
  groups: z.array(z.strictObject({ name: z.string().min(1), ranges: z.array(range).min(1), direct: z.boolean().optional() })).default([]),
  hosts: z.array(z.strictObject({
    match: z.string().min(1), name: z.string().optional(), kind: z.enum(HOST_KINDS).optional(), private: z.boolean().optional(), sleeper: z.boolean().optional(), link: z.number().positive().optional(), shape: z.enum(SHAPE_NAMES).optional(), gate: z.boolean().optional(), bluetooth: z.string().min(1).max(60).optional(), also: z.array(z.string().min(1)).max(16).optional(),
  })).default([]),
  /** other shapes for kinds than the usual ones */
  shapes: z.partialRecord(z.enum(HOST_KINDS), z.enum(SHAPE_NAMES)).optional(),
  /** when to call traffic a spike, in Mbit/s, and for how many hours every device counts as known */
  limits: z.strictObject({ spike: z.number().positive().default(LIMITS.spike), unknown: z.number().positive().default(LIMITS.unknown), times: z.number().min(1).default(LIMITS.times), learn: z.number().nonnegative().default(LIMITS.learn) }).prefault({}),
  /** false: no monthly list of who owns which internet address */
  owners: z.boolean().default(true),
  inputs: z.array(input).default([]),
}).refine((s) => !s.page.certificate === !s.page.key, { error: "certificate and key go together", path: ["page", "certificate"] })
  .refine((s) => s.page.password || ["127.0.0.1", "::1", "localhost"].includes(s.page.address), { error: "needs a password before the page can be opened from other computers", path: ["page", "address"] });

/** The names in each part of the settings, so that a test can see whether all of them are documented. */
export function settingNames(): Record<string, string[]> {
  const inner = (x: any): any => (x?.shape ? x : x?.def?.innerType ? inner(x.def.innerType) : x?.def?.element ? inner(x.def.element) : undefined);
  return Object.fromEntries(Object.entries(shape.shape).flatMap(([name, x]) => { const s = inner(x)?.shape; return s && name !== "inputs" ? [[name, Object.keys(s)]] : []; }));
}

export interface InputSetting { id: string; title: string; module: InputModule; settings: unknown }
export type Settings = Omit<z.infer<typeof shape>, "inputs"> & { inputs: InputSetting[] };

export class SettingsError extends Error { override name = "SettingsError"; }

/** Never shows the value that is wrong, because it could be a password. */
export function parseSettings(text: string, file = "settings.yaml"): Settings {
  const lines = new LineCounter(), doc = parseDocument(text, { lineCounter: lines });
  const at = (path: PropertyKey[]) => {
    for (let p = [...path]; ; p.pop()) {
      const node = p.length ? doc.getIn(p, true) : doc.contents;
      if (isNode(node) && node.range) return `${file}, line ${lines.linePos(node.range[0]).line}`;
      if (!p.length) return file;
    }
  };
  const [bad] = doc.errors;
  if (bad) throw new SettingsError(`${file}, line ${bad.linePos?.[0].line ?? "?"}: ${bad.code === "TAB_AS_INDENT" ? "use spaces instead of tabs" : "this isn't valid YAML"}`);
  const refuse = (issues: z.core.$ZodIssue[], before: PropertyKey[] = []): never => {
    throw new SettingsError(issues.map((i) => {
      const path = [...before, ...i.path];
      return `${at(path)}: ${path.join(".") || "settings"}: ${i.message}`;
    }).join("\n"));
  };
  let content: unknown;
  try { content = doc.toJS(); } catch { throw new SettingsError(`${file}: a value that starts with * or & needs quotes around it`); }
  const all = shape.safeParse(content ?? {});
  if (!all.success) return refuse(all.error.issues);
  const seen = new Set<string>();
  const inputs = all.data.inputs.map(({ id, type, title, ...rest }, n) => {
    const module = INPUTS[type], path = ["inputs", n];
    if (seen.has(id)) throw new SettingsError(`${at([...path, "id"])}: there are two inputs called ${id}`);
    seen.add(id);
    if (!module) throw new SettingsError(`${at([...path, "type"])}: no such input: ${type}. There are: ${Object.keys(INPUTS).join(", ")}`);
    const own = module.settings.safeParse(rest);
    if (!own.success) return refuse(own.error.issues, path);
    return { id, title: title ?? module.title, module, settings: own.data };
  });
  return { ...all.data, inputs };
}

export async function loadSettings(file: string): Promise<Settings> {
  const text = await readFile(file, "utf8").catch((e) => {
    throw new SettingsError(e.code === "ENOENT" ? `There are no settings yet. Run: ${how("setup")}` : `can't read ${file}: ${e.code}`);
  });
  return parseSettings(text, file);
}

/** Only its owner may read it, because it holds passwords. The one before stays beside it, with any comments written by hand. */
export async function saveSettings(content: object, file: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  await copyFile(file, `${file}.old`).then(() => chmod(`${file}.old`, 0o600), (e) => { if (e.code !== "ENOENT") throw e; });
  // First beside it, so that a full disk or a power cut never leaves half a file.
  await writeFile(`${file}.new`, `# localnet3d. Written by setup, and fine to edit by hand. It holds passwords, so keep it private.\n${stringify(content)}`, { mode: 0o600 });
  await chmod(`${file}.new`, 0o600);
  await rename(`${file}.new`, file);
}

export const DEMO = `
page: { together: true }
limits: { learn: 0.001 }
groups:
  - { name: Home, ranges: [10.0.0.0/24], direct: true }
  - { name: Servers, ranges: [10.0.5.0/24] }
  - { name: Gadgets, ranges: [10.0.9.0/24] }
hosts:
  - { match: phone-1, private: true }
  - { match: phone-2, private: true }
inputs:
  - { id: demo-traffic, type: demo, title: Demo traffic, part: traffic }
  - { id: demo-health, type: demo, title: Demo monitoring, part: health }
  - { id: demo-switch, type: demo, title: Demo switch, part: switch }
`;
