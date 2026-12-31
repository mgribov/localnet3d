/** The settings of an earlier run, or an answers file. */
import { readFile } from "node:fs/promises";
import { parse } from "yaml";
import { SettingsError, parseSettings } from "../../server/src/settings.ts";
import type { Answers } from "./setup.ts";

/** Checked first by the settings' own reader, whose messages never quote a line, because it could hold a password. */
export async function readAnswers(file: string, needed = false, pipe: AsyncIterable<unknown> = process.stdin): Promise<Answers> {
  let text = "";
  try { if (file === "-") for await (const part of pipe) text += String(part); else text = await readFile(file, "utf8"); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT" && !needed) return {};
    throw new SettingsError(`can't read ${file}: ${(e as NodeJS.ErrnoException).code}`); // starting empty would overwrite it
  }
  parseSettings(text, file);
  return parse(text) ?? {};
}
