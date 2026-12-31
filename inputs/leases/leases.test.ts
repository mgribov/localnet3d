import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { testContract } from "../testing/contract.ts";
import leases, { parseLeases } from "./index.ts";

const lease = (address: string, mac: string, state: string, name?: string) =>
  `lease ${address} {\n  starts 4 2026/12/31 01:16:59;\n  binding state ${state};\n  next binding state free;\n  hardware ethernet ${mac};\n  uid "\\001}\\253";\n${name ? `  client-hostname "${name}";\n` : ""}}\n`;
const TEXT = "# The format of this file is documented in the dhcpd.leases(5) manual page.\nauthoring-byte-order little-endian;\n\n" + lease("10.0.0.5", "00:00:5e:00:53:0a", "active", "old-name") +
  lease("10.0.0.6", "00:00:5e:00:53:0b", "active", "gone") + lease("10.0.0.5", "00:00:5e:00:53:0c", "active", "new-name") + lease("10.0.0.6", "00:00:5e:00:53:0b", "free") + lease("10.0.0.7", "00:00:5e:00:53:0D", "active");

test("only active leases, and the newest entry of each address", () => {
  const base = { fact: "host", source: "l", at: 5, sure: true };
  expect(parseLeases(TEXT, "l", 5)).toEqual([{ ...base, address: "10.0.0.5", mac: "00:00:5e:00:53:0c", name: "new-name" }, { ...base, address: "10.0.0.7", mac: "00:00:5e:00:53:0d" }]);
});

test("names with letters beyond English", () => {
  expect(parseLeases(lease("10.0.0.5", "00:00:5e:00:53:0a", "active", "J\\303\\266rg"), "l", 5)[0]!.name).toBe("Jörg");
});

testContract(leases, async () => {
  const dir = await mkdtemp(join(tmpdir(), "leases-")), good = join(dir, "good"), bad = join(dir, "bad");
  await writeFile(good, TEXT);
  await writeFile(bad, "<html>");
  return {
    good: { command: ["cat", good], seconds: 1 },
    bad: [{ settings: {}, field: "file" }, { settings: { file: "a", command: ["b"] }, field: "file" }],
    broken: { refuses: { file: "/nope", seconds: 1 }, nonsense: { file: bad, seconds: 1 }, stalls: { command: ["false"], seconds: 1 } },
  };
});
