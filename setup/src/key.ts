import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { keyLine } from "../../inputs/lib/ear.ts";

/** The key for listening through another computer, made on first use, and the line that allows it there. */
export async function earKey(folder: string, port: string): Promise<{ key: string; line: string }> {
  const key = join(folder, "ear_ed25519");
  await mkdir(folder, { recursive: true, mode: 0o700 });
  if (!existsSync(key)) await promisify(execFile)("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "localnet3d-ear", "-f", key]);
  return { key, line: keyLine(port, await readFile(`${key}.pub`, "utf8")) };
}
