import { X509Certificate, createPrivateKey } from "node:crypto";
import { mkdtempSync, statSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import type { Socket } from "node:net";
import { connect as tlsConnect } from "node:tls";
import { get as plain } from "node:http";
import { request } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { ownCertificate } from "./certificate.ts";
import { Runner } from "./runner.ts";
import { DEMO, parseSettings } from "./settings.ts";
import { Store } from "./store.ts";
import { startWeb } from "./web.ts";

const DAY = 86_400_000, folder = () => mkdtempSync(join(tmpdir(), "cert-")), names = { host: "raspberrypi", addresses: ["192.0.2.7", "2001:db8::7"] };
test("a certificate for the names and addresses of this computer, kept until it nearly expires", async () => {
  const dir = folder(), now = Date.now(), c = await ownCertificate(dir, names, now), x = new X509Certificate(c.cert);
  expect(x.subjectAltName).toBe("DNS:raspberrypi, DNS:raspberrypi.local, DNS:localhost, IP Address:127.0.0.1, IP Address:192.0.2.7, IP Address:2001:DB8:0:0:0:0:0:7");
  expect(new Date(x.validTo).getTime() - now).toBeGreaterThan(700 * DAY);
  expect(new Date(x.validTo).getTime() - now).toBeLessThan(825 * DAY);
  expect(statSync(join(dir, "page.key")).mode & 0o777).toBe(0o600);
  expect((await ownCertificate(dir, { ...names, addresses: ["192.0.2.99"] }, now + 700 * DAY)).cert).toBe(c.cert); // another address is no reason for another warning
  expect((await ownCertificate(dir, names, now + 790 * DAY)).cert).not.toBe(c.cert);
  expect(new X509Certificate((await ownCertificate(dir, { ...names, host: "pi2" }, now)).cert).subjectAltName).toMatch(/DNS:pi2/);
  expect(new X509Certificate((await ownCertificate(folder(), { host: "odd name, with \"signs\"", addresses: [] }, now)).cert).subjectAltName).toBe("DNS:localnet3d, DNS:localnet3d.local, DNS:localhost, IP Address:127.0.0.1");
});
test("the page is encrypted, and somebody who forgets the s is led there", async () => {
  const settings = parseSettings(DEMO), runner = new Runner(settings, new Store(":memory:"), () => {}), web = await startWeb({ runner, page: { ...settings.page, port: 0 }, folder: "/nonexistent", tls: await ownCertificate(folder(), names, Date.now()) }), { port } = web.server.address() as { port: number };
  const secure = await new Promise<number>((done, fail) => request({ host: "127.0.0.1", port, path: "/health", rejectUnauthorized: false }, (r) => done(r.statusCode!)).on("error", fail).end());
  const to = (path: string, host: string) => new Promise<string | undefined>((done, fail) => plain({ host: "127.0.0.1", port, path, headers: { host } }, (r) => done(r.headers.location)).on("error", fail));
  expect([secure, await to("/x?y=1", `localhost:${port}`), await to("/", "odd\"name")]).toEqual([200, `https://localhost:${port}/x?y=1`, undefined]);
  await web.close();
});

test("a key that is empty or belongs to another certificate is made anew", async () => {
  const dir = folder(), now = Date.now(), one = await ownCertificate(dir, names, now);
  for (const bad of ["", (await ownCertificate(folder(), names, now)).key]) { writeFileSync(join(dir, "page.key"), bad); const c = await ownCertificate(dir, names, now); expect(new X509Certificate(c.cert).checkPrivateKey(createPrivateKey(c.key))).toBe(true); expect(c.cert).not.toBe(one.cert); }
});
test("connections that never ask anything are ended", async () => {
  const settings = parseSettings(DEMO), web = await startWeb({ runner: new Runner(settings, new Store(":memory:"), () => {}), page: { ...settings.page, port: 0 }, folder: "/nonexistent", tls: await ownCertificate(folder(), names, Date.now()), patience: 600 }), { port } = web.server.address() as { port: number };
  const lasts = (how: (s: Socket) => void, tls = false) => new Promise<number>((done) => { const start = performance.now(), s: Socket = tls ? tlsConnect({ port, host: "127.0.0.1", rejectUnauthorized: false }, () => how(s)) : connect({ port, host: "127.0.0.1" }, () => how(s)); s.on("error", () => {}); s.on("close", () => done(performance.now() - start)); s.resume(); });
  const all = await Promise.all([lasts(() => {}), lasts((s) => s.write("GET / HTTP/1.1\r\nHost: x\r\n")), lasts((s) => s.write("GET / HTTP/1.1\r\nHost: x\r\n"), true), lasts(() => {}, true)]);
  for (const ms of all) expect(ms).toBeLessThan(3000);
  await web.close();
}, 8000);
