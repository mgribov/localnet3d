import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { keyLine } from "../../inputs/lib/ear.ts";
import { packaged } from "../../inputs/lib/how.ts";

/** The key for listening through another computer, made on first use, and the line that allows it there. */
export async function earKey(folder: string, port: string): Promise<{ key: string; line: string }> {
  const key = join(folder, "ear_ed25519");
  await mkdir(folder, { recursive: true, mode: 0o700 });
  if (!existsSync(key)) await promisify(execFile)("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "localnet3d-ear", "-f", key]);
  return { key, line: keyLine(port, await readFile(`${key}.pub`, "utf8")) };
}

/** A key for one source, made on first use. Its line goes over a pipe, because it is long and full of quotes. */
export async function ownKey(folder: string, name: string, line: (publicKey: string) => string, login: string): Promise<{ key: string; line: string; install: string }> {
  const key = join(folder, `${name}_ed25519`), file = join(folder, `${name}_line`);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  if (!existsSync(key)) await promisify(execFile)("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", `localnet3d-${name}`, "-f", key]);
  const publicKey = await readFile(`${key}.pub`, "utf8"), whole = line(publicKey);
  await writeFile(file, `${whole}\n`);
  return { key, line: whole, install: `${packaged() ? "sudo " : ""}cat ${file} | ssh ${login} "cd .ssh && cp authorized_keys authorized_keys.before && grep -vF ${publicKey.trim().split(" ")[1]!.slice(-16)} authorized_keys.before > authorized_keys; cat >> authorized_keys"` };
}
