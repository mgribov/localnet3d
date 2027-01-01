import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const l3d = <T,>(page: Page, f: (l: any) => T) => page.evaluate(`(${f})(window.l3d)`) as Promise<T>;
const until = (page: Page, f: (l: any) => boolean) => expect.poll(() => l3d(page, f), { timeout: 20_000 }).toBe(true);

test("Bluetooth has a view of its own, leads to the network, and back", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${8432 + test.info().parallelIndex}/`);
  await until(page, (l) => l?.scene && Object.keys(l.scene.nearby).length > 8);
  await until(page, (l) => !!l.airButton());
  const pose = await l3d(page, (l) => l.pose), b = await l3d(page, (l) => l.airButton());
  await page.mouse.click(b.x, b.y);
  await until(page, (l) => l.air && Object.values(l.scene.hosts).some((h: any) => h.label === "thermometer")); await until(page, (l) => l.stats().labels > 5);
  expect(await l3d(page, (l) => Object.values(l.scene.hosts).some((h: any) => h.label === "router"))).toBe(false); expect(await l3d(page, (l) => l.crowds)).toEqual(expect.arrayContaining(["strong", "Trackers, 2"]));
  await page.screenshot({ path: "test-results/bluetooth.png" });
  await page.keyboard.press("Tab"); expect(await l3d(page, (l) => l.far)).toBe(false); // there is no internet here
  await page.keyboard.press("/"); await page.keyboard.type("livingroom-tv"); await page.keyboard.press("Enter"); await until(page, (l) => l.selected === "livingroom-tv" && !l.flying); await page.waitForTimeout(600);
  await page.screenshot({ path: "test-results/bluetooth-panel.png" });
  await page.keyboard.press("b"); await until(page, (l) => !l.air && Object.values(l.scene.hosts).some((h: any) => h.label === "router")); expect(await l3d(page, (l) => l.pose)).toEqual(pose);
  const tv = await l3d(page, (l) => Object.values(l.scene.hosts).find((h: any) => h.label === "livingroom-tv") as any); expect(JSON.stringify(tv.about)).toMatch(/Heard by.*hall/);
  // A problem on the network leads out of it.
  await page.keyboard.press("b"); await until(page, (l) => l.air); await page.evaluate(() => (window as any).l3d.trouble("check-critical", true)); await until(page, (l) => l.scene.troubles.length > 0);
  await page.keyboard.press("n"); await until(page, (l) => !l.air && l.selected === "atlas"); await page.evaluate(() => (window as any).l3d.trouble("check-critical", false));
  expect(errors).toEqual([]);
});
