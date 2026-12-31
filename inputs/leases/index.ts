import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { z } from "zod";
import type { HostFact } from "../../engine/src/facts.ts";
import { defineInput, every } from "../../engine/src/input.ts";

const settings = z.strictObject({
  /** ISC dhcpd's lease file */
  file: z.string().min(1).optional(),
  /** or a program that prints it, such as ["ssh", "router", "cat", "/var/db/dhcpd/dhcpd.leases"] */
  command: z.array(z.string()).min(1).optional(),
  seconds: z.number().min(1).max(3600).default(300),
}).refine((s) => !!s.file !== !!s.command, { error: "needs either file or command", path: ["file"] });
type Settings = z.infer<typeof settings>;

/** Letters beyond English are written as bytes in octal, such as \303\266 for ö. */
const unescape = (text: string | undefined) => text && Buffer.from(text.replace(/\\([0-3][0-7]{2})/g, (_, o) => String.fromCharCode(parseInt(o, 8))), "latin1").toString("utf8");

export function parseLeases(text: string, source: string, at: number): HostFact[] {
  const newest = new Map<string, HostFact | undefined>();
  for (const [, address, body] of text.matchAll(/^lease (\S+) \{\n([\s\S]*?)^\}/gm)) {
    const field = (r: RegExp) => body!.match(r)?.[1];
    const mac = field(/^\s*hardware ethernet ([0-9a-f:]{17});/im)?.toLowerCase(), name = unescape(field(/^\s*client-hostname "([^"]+)";/m));
    // Later entries replace earlier ones, also when the lease has ended.
    newest.set(address!, field(/^\s*binding state (\w+);/m) === "active" && mac ? { fact: "host", source, at, address: address!, mac, sure: true, ...(name && { name }) } : undefined);
  }
  return [...newest.values()].filter((f) => f !== undefined);
}

async function read(s: Settings): Promise<string> {
  if (s.command) {
    const [program, ...rest] = s.command;
    const r = await promisify(execFile)(program!, rest, { timeout: 15_000, maxBuffer: 32e6 }).catch((e) => {
      throw new Error(e.code === "ENOENT" ? `${program} isn't installed` : e.killed ? `${program} took too long` : `${program} failed: ${String(e.stderr).trim().split("\n").at(-1)}`);
    });
    return r.stdout;
  }
  return readFile(s.file!, "utf8").catch((e) => { throw new Error(`can't read ${s.file}: ${e.code === "ENOENT" ? "no such file" : e.code === "EACCES" ? "not allowed" : e.code}`); });
}
async function leases(s: Settings, source: string, at: number): Promise<HostFact[]> {
  const text = await read(s);
  if (text.trim() && !/^(lease |#|authoring|server-duid|host )/m.test(text)) throw new Error("this isn't a lease file of ISC dhcpd");
  return parseLeases(text, source, at);
}

export default defineInput<Settings>({
  type: "leases",
  title: "DHCP leases",
  provides: ["host"],
  mode: "live",
  staleAfter: 900_000,
  settings: settings as unknown as z.ZodType<Settings>,
  secrets: [],
  setup: {
    async ask(prompt, start) {
      const line = await prompt.text("Lease file, or a command that prints it", start.file ?? start.command?.join(" ") ?? "/var/lib/dhcp/dhcpd.leases");
      return settings.parse(/\s/.test(line.trim()) ? { command: line.trim().split(/\s+/) } : { file: line.trim() });
    },
    test: async (s) => ({ ok: true, text: `${(await leases(s, "test", 0)).length} active leases` }),
  },
  create: (s, { id, now }) => ({ run: (emit, stop) => every(s.seconds * 1000, stop, async () => emit(await leases(s, id, now()))) }),
});
