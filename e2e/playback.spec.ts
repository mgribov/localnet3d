import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { gzipSync } from "node:zlib";
import { T, capture } from "./make-capture.ts";

const l3d = <T,>(page: Page, f: (l: any) => T) => page.evaluate(`(${f})(window.l3d)`) as Promise<T>;
const until = (page: Page, f: (l: any) => boolean) => expect.poll(() => l3d(page, f), { timeout: 20_000 }).toBe(true);
const file = (name = "test.pcapng", buffer = Buffer.from(capture())) => ({ name, mimeType: "application/octet-stream", buffer });
const jump = (page: Page, ms: number) => page.evaluate((t) => (window as any).l3d.player.jump(t), T + ms);
let errors: string[] = [];

test.beforeEach(async ({ page }, info) => {
  errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${8432 + info.parallelIndex}/`);
  await until(page, (l) => l?.scene && Object.keys(l.scene.hosts).length > 39);
});
test.afterEach(() => { expect(errors).toEqual([]); });

test("a capture plays, can't be taken for live, and one key leads back", async ({ page }) => {
  const live = await l3d(page, (l) => l.scene.places);
  await page.evaluate(() => { const p = CanvasRenderingContext2D.prototype, write = p.fillText; (window as any).written = []; p.fillText = function (this: CanvasRenderingContext2D, text: string, ...at: [number, number]) { (window as any).written.push(text); return write.call(this, text, ...at); }; });
  await page.setInputFiles("input[type=file]", file());
  await until(page, (l) => l.recorded && l.progress?.done && l.player.playing);
  await expect.poll(() => page.evaluate(() => (window as any).written.join("\n"))).toMatch(/PLAYBACK {2}Mon 2026-06-01/);
  const hosts = await l3d(page, (l) => Object.values(l.scene.hosts).map((h: any) => [h.label, h.state]));
  expect(hosts).toEqual(expect.arrayContaining([["atlas", "unwatched"], ["orion", "unwatched"], ["phone 1", "unwatched"]]));
  const places = await l3d(page, (l) => l.scene.places);
  for (const [id, p] of Object.entries(places)) if (live[id] && (p as number[])[2]! < 80) expect(p).toEqual(live[id]); // here, everybody stands where they always do. The demo has "together" on, so internet hosts get places of their own
  const before = await l3d(page, (l) => l.player.t);
  await page.waitForTimeout(700);
  expect(await l3d(page, (l) => l.player.t)).toBeGreaterThan(before + 300);
  await page.keyboard.press("l");
  await until(page, (l) => !l.recorded && Object.keys(l.scene.hosts).length > 39 && l.player === undefined);
});

test("paused, nothing moves, and everything can be looked at", async ({ page }) => {
  await page.setInputFiles("input[type=file]", file("test.pcapng.gz", gzipSync(capture())));
  await until(page, (l) => l.recorded && l.progress?.done);
  await page.keyboard.press("Space");
  await jump(page, 90_000);
  await until(page, (l) => !l.player.playing && l.scene.at === l.player.t && l.packets > 20 && l.lines.length === 3);
  await page.waitForTimeout(700);
  const clip = { x: 280, y: 90, width: 700, height: 440 }, one = await page.screenshot({ clip });
  await page.waitForTimeout(1200);
  expect((await page.screenshot({ clip })).equals(one)).toBe(true);
  const id = await l3d(page, (l) => l.lines.find((x: any) => x.kind === "files").id), at = await page.evaluate((i) => (window as any).l3d.lineAt(i), id);
  await page.mouse.click(at.x, at.y);
  await until(page, (l) => l.selected && l.listed(l.selected)?.length === 40 && !!l.detail(l.selected));
  await page.keyboard.press("Escape");
  await page.keyboard.press("/"); await page.keyboard.type("orion"); await page.keyboard.press("Enter");
  await until(page, (l) => l.selected === "orion" && !l.flying);
  for (const k of ["2", "3", "4", "1"]) await page.keyboard.press(k);
  expect(await l3d(page, (l) => [l.player.playing, l.scene.at === l.player.t])).toEqual([false, true]);
});

test("the same moment is the same picture, from either side, and single packets can be stepped", async ({ page }) => {
  await page.setInputFiles("input[type=file]", file());
  await until(page, (l) => l.recorded && l.progress?.done);
  await page.keyboard.press("Space");
  const seen: string[] = [];
  for (const t of [30_000, 70_000, 5000, 30_000, 119_000, 30_000, 70_000]) {
    await jump(page, t);
    await until(page, (l) => l.scene.at === l.player.t);
    seen.push(`${t} ${await l3d(page, (l) => JSON.stringify(l.scene))}`);
  }
  expect(new Set(seen).size).toBe(4);
  await page.keyboard.press("Shift+ArrowRight");
  await until(page, (l) => l.scene.at === l.player.t && l.player.t % 1000 !== 0);
  const step = await l3d(page, (l) => l.player.t) - T;
  expect(step).toBeGreaterThan(70_000);
  expect(step).toBeLessThan(70_030);
  await page.keyboard.press("ArrowLeft");
  expect(await l3d(page, (l) => l.player.t) - T).toBeCloseTo(step - 1000, 0);
  const bar = { x: 640, y: 720 - 10 - 104 + 70 }; // the middle of the timeline
  await page.mouse.click(bar.x, bar.y);
  expect(Math.abs(await l3d(page, (l) => l.player.t) - T - 60_000)).toBeLessThan(1500);
});

test("a file that is no capture changes nothing, and says so", async ({ page }) => {
  await page.evaluate(() => { const p = CanvasRenderingContext2D.prototype, write = p.fillText; (window as any).written = []; p.fillText = function (this: CanvasRenderingContext2D, text: string, ...at: [number, number]) { (window as any).written.push(text); return write.call(this, text, ...at); }; });
  await page.setInputFiles("input[type=file]", file("notes.txt", Buffer.from("these are only some notes, and no capture")));
  await expect.poll(() => page.evaluate(() => (window as any).written.join(" "))).toMatch(/notes\.txt: This isn't a capture/);
  expect(await l3d(page, (l) => l.recorded)).toBe(false);
  // Two at once: the last one counts.
  await page.setInputFiles("input[type=file]", file("first.pcapng"));
  await page.setInputFiles("input[type=file]", file("second.pcapng"));
  await until(page, (l) => l.recorded && l.progress?.done && l.scene.layers[0].title === "second.pcapng");
  await page.waitForTimeout(500);
  expect(await l3d(page, (l) => l.scene.layers[0].title)).toBe("second.pcapng");
});

test("a second file takes over without a moment that looks live, and a wrong one changes nothing", async ({ page }) => {
  await page.setInputFiles("input[type=file]", file("first.pcapng"));
  await until(page, (l) => l.recorded && l.progress?.done);
  await page.keyboard.press("Space");
  await jump(page, 50_000);
  await page.setInputFiles("input[type=file]", file("notes.txt", Buffer.from("these are only some notes, and no capture")));
  await page.waitForTimeout(800);
  expect(await l3d(page, (l) => [l.recorded, l.scene.layers[0].title, l.player.t])).toEqual([true, "first.pcapng", T + 50_000]);
  await page.evaluate(() => { const w = window as any; w.odd = 0; w.watching = setInterval(() => { if (!w.l3d.recorded || !w.l3d.player || w.l3d.scene.layers.length !== 1) w.odd++; }, 5); });
  await page.setInputFiles("input[type=file]", file("second.pcapng"));
  await until(page, (l) => l.scene.layers[0]?.title === "second.pcapng");
  expect(await page.evaluate(() => (window as any).odd)).toBe(0);
});

test("an open tunnel shows nothing of another moment, and filters don't follow into live", async ({ page }) => {
  await page.setInputFiles("input[type=file]", file());
  await until(page, (l) => l.recorded && l.progress?.done);
  await page.keyboard.press("Space");
  await jump(page, 90_000);
  await until(page, (l) => l.scene.at === l.player.t && l.lines.length === 3);
  await page.waitForTimeout(1200);
  const id = await l3d(page, (l) => l.lines.map((x: any) => x.id).find((i: string) => i.includes("53:de"))), at = await page.evaluate((i) => (window as any).l3d.lineAt(i), id);
  await page.mouse.click(at.x, at.y);
  await page.waitForTimeout(400);
  await until(page, (l) => l.panels.length === 1 && !!l.detail(l.panels[0].id));
  await jump(page, 5000);
  await until(page, (l) => l.scene.at === l.player.t && l.detail(l.panels[0].id) === undefined);
  await page.keyboard.press("Escape");
  await page.keyboard.press("/"); await page.keyboard.type("445"); await page.keyboard.press("Enter");
  await until(page, (l) => l.filter.port === 445);
  await page.keyboard.press("l");
  await until(page, (l) => !l.recorded && l.filter.port === undefined && l.lines.length > 20);
});

test("a recording survives the loss of the server, also with a login", async ({ page }) => {
  let loads = 0;
  page.on("load", () => loads++);
  await page.setInputFiles("input[type=file]", file());
  await until(page, (l) => l.recorded && l.progress?.done);
  await page.route("**/session", (r) => r.fulfill({ status: 401, body: "" }));
  await page.evaluate(() => (window as any).l3d.hangUp());
  await page.waitForTimeout(1500);
  expect([loads, await l3d(page, (l) => l.recorded)]).toEqual([0, true]);
});

test("spikes and new devices are found, marked in time, and N leads from one to the next", async ({ page }) => {
  await page.waitForTimeout(4500); // the demo learns who is known in its first seconds
  await page.setInputFiles("input[type=file]", file("busy.pcapng", Buffer.from(capture(true))));
  await until(page, (l) => l.recorded && l.events.length >= 3);
  const events = await l3d(page, (l) => l.events.filter((e: any) => !e.over).map((e: any) => [e.type, e.at, e.text]));
  expect(events.map((e: any) => e[0])).toEqual(["new", "spike", "spike"]);
  expect(events[1]![1]).toBe(events[2]![1]); // at the same moment
  expect(events[0]![1]).toBe(T + 60_000);
  expect(events[1]![2]).toMatch(/^(atlas and orion|orion and atlas): \d+(\.\d+)? Mbit\/s, which is unusual$/);
  await jump(page, 1000);
  await page.keyboard.press("n");
  await until(page, (l) => !l.player.playing && l.selected === "10.0.0.222" && !l.flying && l.scene.at === l.player.t);
  await page.keyboard.press("n");
  await until(page, (l) => l.scene.troubles.some((t: any) => t.type === "spike") && l.panels[0]?.type === "line" && !l.flying);
  await page.screenshot({ path: "test-results/spike.png" });
  const first = await l3d(page, (l) => l.selected);
  await page.keyboard.press("n");
  await expect.poll(() => l3d(page, (l) => l.selected)).not.toBe(first);
  await until(page, (l) => l.panels[0]?.type === "line" && !l.flying);
  await page.keyboard.press("n");
  await until(page, (l) => l.selected === "10.0.0.222" && !l.flying);
  // Through the wiring lens a spike is there, too.
  await page.keyboard.press("3");
  await page.keyboard.press("n");
  await until(page, (l) => l.panels[0]?.type === "line" && !!l.lineAt(l.panels[0].id));
  await page.keyboard.press("1");
  await page.keyboard.press("n"); await page.keyboard.press("l");
  await until(page, (l) => !l.recorded && !l.scene.troubles.some((t: any) => t.type === "spike"));
  await page.setInputFiles("input[type=file]", file()); // the flight that was left doesn't stop the next one
  await until(page, (l) => l.recorded && l.player.playing && l.progress?.done);
});
