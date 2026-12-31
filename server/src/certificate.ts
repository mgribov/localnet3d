/** A certificate of its own, so that the password and the map of the network don't travel in the open. Browsers warn once, because nobody else vouches for it. */
import { execFile } from "node:child_process";
import { X509Certificate, createPrivateKey } from "node:crypto";
import { chmod, mkdir, open, readFile, rename } from "node:fs/promises";
import { hostname, networkInterfaces } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const DAY = 86_400_000, VALID = 800, RENEW = 30 * DAY;
export interface Names { host: string; addresses: string[] }
export const ownNames = (): Names => ({ host: hostname(), addresses: Object.entries(networkInterfaces()).filter(([n]) => !/^(docker|br-|veth|virbr)/.test(n)).flatMap(([, l]) => l ?? []).filter((i) => !i.internal && !i.address.startsWith("fe80")).map((i) => i.address) });

/** The one in the folder, or a new one if there is none, it is nearly over, or the computer has another name. */
export async function ownCertificate(folder: string, names: Names, now: number): Promise<{ cert: string; key: string }> {
  const crt = join(folder, "page.crt"), pem = join(folder, "page.key"), host = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i.test(names.host.split(".")[0]!) ? names.host.split(".")[0]!.toLowerCase() : "localnet3d";
  try {
    const cert = await readFile(crt, "utf8"), x = new X509Certificate(cert);
    const key = await readFile(pem, "utf8");
    if (new Date(x.validTo).getTime() - now > RENEW && x.checkPrivateKey(createPrivateKey(key)) && x.subjectAltName?.split(", ").includes(`DNS:${host}`)) return { cert, key };
  } catch { /* none yet, or a damaged one */ }
  const also = [...new Set([host, `${host}.local`, "localhost"])].map((n) => `DNS:${n}`).concat([...new Set(["127.0.0.1", ...names.addresses])].map((a) => `IP:${a}`)).join(",");
  await mkdir(folder, { recursive: true, mode: 0o700 });
  await promisify(execFile)("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", String(VALID), "-subj", `/CN=${host}`, "-addext", `subjectAltName=${also}`, "-addext", "extendedKeyUsage=serverAuth", "-keyout", `${pem}.new`, "-out", `${crt}.new`], { timeout: 30_000 })
    .catch((e) => { throw new Error(e.code === "ENOENT" ? "openssl isn't installed, and the certificate for the page needs it" : `the certificate for the page couldn't be made: ${String(e.stderr ?? e.message).trim().split("\n").at(-1)}`); });
  await chmod(`${pem}.new`, 0o600);
  for (const f of [pem, crt]) { const h = await open(`${f}.new`, "r"); await h.sync(); await h.close(); } // a power cut must not leave one of them empty
  await rename(`${pem}.new`, pem);
  await rename(`${crt}.new`, crt);
  return { cert: await readFile(crt, "utf8"), key: await readFile(pem, "utf8") };
}
