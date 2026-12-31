/** Starting by itself, as a systemd service of this user. */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { Prompt } from "../../engine/src/input.ts";

export const unit = (node: string, folder: string) => `[Unit]
Description=localnet3d
After=network-online.target

[Service]
WorkingDirectory=${folder}
ExecStart=${node} --disable-warning=ExperimentalWarning server/src/main.ts start
Restart=on-failure
RestartSec=10

[Install]
WantedBy=default.target
`;

export async function offerService(prompt: Prompt, /** a later run only restarts what is there */ first = true): Promise<void> {
  if (!existsSync("/run/systemd/system")) return;
  const folder = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, ""), at = join(homedir(), ".config/systemd/user"), file = join(at, "localnet3d.service"), run = (...a: string[]) => promisify(execFile)("systemctl", ["--user", ...a]);
  if (existsSync(file)) { if (await prompt.yes("Restart the running localnet3d now?", true)) await run("restart", "localnet3d").catch((e) => prompt.say(`  That didn't work: ${e.stderr || e.message}`)); return; }
  if (!first) return;
  if (!(await prompt.yes("Start localnet3d by itself from now on, whenever you are logged in?", false))) return;
  try {
    await mkdir(at, { recursive: true });
    await writeFile(file, unit(process.execPath, folder));
    await run("daemon-reload");
    await run("enable", "--now", "localnet3d");
    prompt.say("  It runs. Stop it for good with: systemctl --user disable --now localnet3d");
  } catch (e) { prompt.say(`  That didn't work: ${(e as Error).message}`); }
}
