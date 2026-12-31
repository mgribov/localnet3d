import { expect, test } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ownCertificate, ownNames } from "../server/src/certificate.ts";
import { hashPassword } from "../server/src/login.ts";
import { Runner } from "../server/src/runner.ts";
import { DEMO, parseSettings } from "../server/src/settings.ts";
import { Store } from "../server/src/store.ts";
import { startWeb } from "../server/src/web.ts";
import { fileURLToPath } from "node:url";

test.use({ ignoreHTTPSErrors: true });
for (const https of [false, true]) test(`a person logs in with the form, ${https ? "encrypted" : "without encryption"}`, async ({ page }) => {
  const s = parseSettings(DEMO), folder = process.env.LOCALNET3D_PAGE ?? fileURLToPath(new URL("../web/dist", import.meta.url));
  const web = await startWeb({ runner: new Runner(s, new Store(":memory:"), () => {}), page: { ...s.page, port: 0, password: hashPassword("open sesame") }, folder, ...(https && { tls: await ownCertificate(mkdtempSync(join(tmpdir(), "l3d-")), ownNames(), Date.now()) }) });
  try {
    await page.goto(`http${https ? "s" : ""}://127.0.0.1:${(web.server.address() as { port: number }).port}/`);
    await page.fill("input[type=password]", "wrong"); await page.click("button");
    await expect(page.getByRole("alert")).toHaveText("That's not the password.");
    await page.fill("input[type=password]", "open sesame"); await page.click("button");
    await page.waitForFunction(() => !!(window as any).l3d?.scene, null, { timeout: 20_000 });
  } finally { await web.close(); }
});
