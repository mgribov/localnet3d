/** `localnet3d ear user@host port`: makes a key that can only listen, and prints the line that allows it. */
import { fileURLToPath } from "node:url";
import { earSettings, installCommand, keyLine } from "../../inputs/lib/ear.ts";
import { how } from "../../inputs/lib/how.ts";
import { FOLDER } from "../../server/src/settings.ts";
import { earKey } from "./key.ts";

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [host, port] = process.argv.slice(2), ok = earSettings.safeParse({ ssh: host, interface: port });
  if (!host || !port || !ok.success) { console.error(`usage: ${how("ear USER@HOST NETWORKPORT")}      such as root@router eth0`); process.exit(64); }
  const { line } = await earKey(FOLDER, port);
  console.log(line); // alone, so that it can be sent on
  if (process.stdout.isTTY) console.error(`\nThis belongs as one line, all of it, into ~/.ssh/authorized_keys of ${host.split("@")[0]} on ${host.split("@")[1]}. Then the key can only run tcpdump there, and only hears devices announcing themselves. This command does it:\n\n${installCommand(ok.data, line.slice(line.indexOf("ssh-ed25519")))}`);
}
export { keyLine };
