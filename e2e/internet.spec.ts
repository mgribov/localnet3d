import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { T, capture } from "./make-capture.ts";

const l3d = <T,>(page: Page, f: (l: any) => T) => page.evaluate(`(${f})(window.l3d)`) as Promise<T>;
const until = (page: Page, f: (l: any) => boolean) => expect.poll(() => l3d(page, f), { timeout: 20_000 }).toBe(true);
let errors: string[] = [];
test.beforeEach(async ({ page }, info) => {
  errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${8432 + info.parallelIndex}/`);
  await until(page, (l) => l?.scene && l.farLines.length > 20 && l.stats().labels > 5);
});
test.afterEach(() => { expect(errors).toEqual([]); });

test("Tab leads through the ring and back, and each side keeps its last view", async ({ page }) => {
  await page.mouse.move(800, 120); await page.mouse.down(); await page.mouse.move(860, 130, { steps: 3 }); await page.mouse.up(); // look somewhere else first
  const here = await l3d(page, (l) => l.pose);
  await page.keyboard.press("Tab");
  await until(page, (l) => l.far && !l.flying);
  expect(await l3d(page, (l) => l.owners.map((o: any) => o[0]))).toEqual(expect.arrayContaining(["Amazon", "Google"]));
  await page.screenshot({ path: "test-results/internet.png" });
  const there = await l3d(page, (l) => l.pose);
  await page.keyboard.press("Tab");
  await until(page, (l) => !l.far && !l.flying);
  expect(await l3d(page, (l) => l.pose)).toEqual(here);
  await page.keyboard.press("Tab");
  await until(page, (l) => l.far && !l.flying);
  expect(await l3d(page, (l) => l.pose)).toEqual(there);
  await page.keyboard.press("Backspace");
  await until(page, (l) => !l.far && !l.flying);
});

test("an internet host opens, with the hosts here that talk to it", async ({ page }) => {
  await page.keyboard.press("Tab");
  await until(page, (l) => l.far && !l.flying);
  await page.waitForTimeout(1500);
  const id = await l3d(page, (l) => l.farLines.map((x: any) => x.id).find((i: string) => l.lineAt(i))), at = await page.evaluate((i) => (window as any).l3d.lineAt(i), id);
  await page.mouse.click(at.x, at.y);
  await until(page, (l) => l.panels.length === 1 && l.detail(l.panels[0].id)?.partners > 0);
  // Both sides add up to the same.
  const [near, far] = await l3d(page, (l) => [l.lines.filter((x: any) => x.b === "@internet"), l.farLines].map((s: any) => s.reduce((n: number, x: any) => n + x.rateAB + x.rateBA, 0)));
  expect(Math.abs(near! - far!)).toBeLessThan(near! * 0.001 + 100);
});

test("search finds hosts on the other side, by owner too, and a filter means the same there", async ({ page }) => {
  await page.keyboard.press("/"); await page.keyboard.type("amazon"); await page.keyboard.press("Enter");
  await until(page, (l) => l.far && !l.flying && /^203\.0\.113\./.test(l.selected));
  await page.keyboard.press("f");
  await until(page, (l) => l.farLines.length === 1 && l.lines.length >= 1 && l.lines.every((x: any) => x.b === "@internet"));
  await page.keyboard.press("c");
  await page.keyboard.press("/"); await page.keyboard.type("atlas"); await page.keyboard.press("Enter");
  await until(page, (l) => !l.far && !l.flying && l.selected === "atlas");
});

test("by hand, one flies out over the horizon and back", async ({ page }) => {
  await page.keyboard.press("Home");
  await until(page, (l) => !l.flying);
  await page.keyboard.down("Shift"); await page.keyboard.down("w");
  await until(page, (l) => l.far);
  await page.keyboard.up("w");
  await page.keyboard.down("s");
  await until(page, (l) => !l.far);
  await page.keyboard.up("s"); await page.keyboard.up("Shift");
});

test("playback has both sides, too", async ({ page }) => {
  await page.setInputFiles("input[type=file]", { name: "a.pcapng", mimeType: "x", buffer: Buffer.from(capture()) });
  await until(page, (l) => l.recorded && l.progress?.done);
  await page.keyboard.press("Space");
  await page.evaluate((t) => (window as any).l3d.player.jump(t), T + 40_000);
  await page.keyboard.press("Tab");
  await until(page, (l) => l.far && !l.flying && l.farLines.length === 1 && l.scene.at === l.player.t);
  await page.waitForTimeout(500);
  const id = await l3d(page, (l) => l.farLines[0].id), at = await page.evaluate((i) => (window as any).l3d.lineAt(i), id);
  await page.mouse.click(at.x, at.y);
  await until(page, (l) => l.listed(l.selected)?.length > 10);
});

test("Tab in the middle of a flight, and Backspace, end on the right side", async ({ page }) => {
  const settled = async (far: boolean) => { await until(page, far ? (l) => l.far && !l.flying : (l) => !l.far && !l.flying); await page.waitForTimeout(150); expect(await l3d(page, (l) => l.far)).toBe(far); };
  const start = await l3d(page, (l) => l.pose);
  await page.keyboard.press("Tab"); await page.waitForTimeout(400); await page.keyboard.press("Tab");
  await settled(false);
  expect(await l3d(page, (l) => l.pose)).toEqual(start);
  await page.keyboard.press("Tab");
  await settled(true);
  expect(await l3d(page, (l) => l.pose.at[2])).toBeGreaterThan(20);
  const there = await l3d(page, (l) => l.pose);
  await page.keyboard.press("/"); await page.keyboard.type("atlas"); await page.keyboard.press("Enter");
  await settled(false);
  await page.keyboard.press("Backspace");
  await settled(true);
  expect(await l3d(page, (l) => l.pose)).toEqual(there);
});
