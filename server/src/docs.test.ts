/** The documentation must not promise what isn't there, nor leave out what is. */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { INPUTS } from "../../inputs/index.ts";
import { HOST_KINDS } from "../../engine/src/facts.ts";
import { SHAPE_NAMES } from "../../engine/src/shapes.ts";
import { parseSettings, settingNames } from "./settings.ts";

const root = fileURLToPath(new URL("../..", import.meta.url)), read = (f: string) => readFileSync(join(root, f), "utf8");
const docs = ["README.md", "CLAUDE.md", "THIRD_PARTY.md", ...readdirSync(join(root, "docs")).filter((f) => f.endsWith(".md")).map((f) => `docs/${f}`)];
const anchor = (title: string) => title.toLowerCase().replace(/[^\w\s-]/g, "").trim().replace(/\s/g, "-");

describe.each(docs)("%s", (file) => {
  const text = read(file);
  test("links lead somewhere", () => {
    for (const [, to] of text.matchAll(/\]\((?!https?:)([^)]+)\)/g)) {
      const [path, title] = to!.split("#"), target = path ? join(dirname(file), path) : file;
      expect(existsSync(join(root, target)), to).toBe(true);
      if (title) expect([...read(target).matchAll(/^#+ (.+)$/gm)].map((m) => anchor(m[1]!)), to).toContain(title);
    }
  });
  test("commands exist", () => {
    const { scripts } = JSON.parse(read("package.json"));
    for (const [, name] of text.matchAll(/npm run (?:-s )?([\w:]+)/g)) expect(Object.keys(scripts)).toContain(name);
    for (const [, name] of text.matchAll(/node (scripts\/[\w.]+)/g)) expect(existsSync(join(root, name!)), name).toBe(true);
    const own = /\n {2}((?:\w+\|)+\w+)\) ;;/.exec(read("deploy/debian/localnet3d"))![1]!.split("|");
    for (const [, name] of text.matchAll(/^(?: {4}|.*`)(?:sudo )localnet3d ([a-z]+)/gm)) expect(own).toContain(name);
  });
  test("examples of settings are valid", () => {
    for (const [, yaml] of text.matchAll(/```yaml\n([\s\S]*?)```/g)) expect(() => parseSettings(yaml!), yaml).not.toThrow();
  });
});

test("every setting is described", () => {
  const text = read("docs/configuration.md"), part = (title: string) => text.split(/^(?=##+ )/m).find((p) => p.startsWith(title)) ?? "";
  const settings = Object.entries(settingNames());
  expect(settings.map(([s]) => s)).toEqual(expect.arrayContaining(["network", "page", "groups", "hosts", "limits"]));
  for (const [section, names] of settings) for (const n of names) expect(part(`## ${section}`), `${section}.${n}`).toContain(`\`${n}\``);
  for (const [type, m] of Object.entries(INPUTS)) if (type !== "demo") {
    const shape = (m.settings as any).shape ?? (m.settings as any).def?.shape;
    expect(Object.keys(shape).length, type).toBeGreaterThan(0);
    for (const n of Object.keys(shape)) expect(part(`### ${type}:`), `${type}.${n}`).toContain(`\`${n}\``);
  }
  for (const k of [...HOST_KINDS, ...SHAPE_NAMES]) expect(part("## Shapes")).toContain(`\`${k}\``);
  for (const n of ["page", "groups", "hosts", "limits", "owners", "network", "inputs"]) expect(part(`## ${n}`), n).not.toBe("");
});
