import { expect, test } from "@playwright/test";
import type { Browser, Page } from "@playwright/test";
import { T, capture } from "./make-capture.ts";

const l3d = <T,>(page: Page, f: (l: any) => T) => page.evaluate(`(${f})(window.l3d)`) as Promise<T>;
const until = (page: Page, f: (l: any) => boolean) => expect.poll(() => l3d(page, f), { timeout: 20_000 }).toBe(true);
const errors: string[] = [];
/** Somebody with a browser of their own. */
const visitor = async (browser: Browser, url: string, name: string, size = { width: 1000, height: 640 }) => {
  const page = await (await browser.newContext({ viewport: size })).newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(url);
  await until(page, (l) => l?.scene && l.company.you !== undefined && l.lines.length > 20);
  await page.evaluate((n) => (window as any).l3d.name(n), name);
  return page;
};
const fly = (page: Page, at: number[], to: number[]) => page.evaluate(([a, b]) => (window as any).l3d.fly(a, b), [at, to]);
test.beforeEach(() => { errors.length = 0; test.setTimeout(100_000); });
test.afterEach(async () => { expect(errors).toEqual([]); });
const url = () => `http://127.0.0.1:${8432 + test.info().parallelIndex}/`;

test("two people see each other, move, point, carry and follow", async ({ browser }) => {
  const a = await visitor(browser, url(), "anna"), b = await visitor(browser, url(), "bob");
  await until(a, (l) => l.company.near.some((p: any) => p.name === "bob")); await until(b, (l) => l.company.near.some((p: any) => p.name === "anna"));
  // Moving.
  await fly(b, [12, 8, -40], [0, 4, 0]);
  await expect.poll(() => l3d(a, (l) => l.company.near[0].at)).toEqual([12, 8, -40]);
  await fly(a, [12, 14, -70], [12, 6, -30]); await a.waitForTimeout(600);
  await a.screenshot({ path: "test-results/together.png" });
  // What somebody opens, and a mark.
  await b.keyboard.press("/"); await b.keyboard.type("printer"); await b.keyboard.press("Enter");
  await until(b, (l) => l.selected === "printer" && !l.flying);
  const id = await l3d(b, (l) => (Object.values(l.scene.hosts).find((h: any) => h.label === "printer") as any).id);
  await expect.poll(() => l3d(a, (l) => l.company.near[0].sel)).toBe(id);
  await b.mouse.move(500, 320); await b.waitForTimeout(300); await b.keyboard.press("m");
  await until(a, (l) => l.company.marks.length === 1); await until(b, (l) => l.company.marks.length === 1);
  // Carrying: it moves for the other while it is still in the hand.
  const place = (p: Page) => p.evaluate((i) => (window as any).l3d.scene.places[i] as number[], id), before = await place(a);
  await b.keyboard.press("Escape"); await b.keyboard.press("Home"); await until(b, (l) => !l.flying); await b.waitForTimeout(300);
  const at = await l3d(b, (l) => l.screen("printer"));
  await b.mouse.move(at.x, at.y); await b.mouse.down(); await b.mouse.move(at.x + 70, at.y - 20, { steps: 8 });
  await expect.poll(async () => { const now = await place(a); return Math.hypot(...now.map((v, i) => v - before[i]!)); }).toBeGreaterThan(3);
  await b.mouse.up(); await b.waitForTimeout(4000);
  const [here, there] = [await place(a), await place(b)]; here.forEach((v, i) => expect(v).toBeCloseTo(there[i]!, 1));
  // Following, until one steers.
  await until(a, (l) => l.company.board.h > 0);
  const board = await l3d(a, (l) => l.company.board); await a.mouse.click(board.x + 30, board.y + 15);
  await until(a, (l) => l.company.board.h > 60); await a.screenshot({ path: "test-results/together-list.png" });
  await a.mouse.click(board.x + board.w - 30, board.y + 73); await until(a, (l) => l.company.following !== null && l.company.following !== undefined && !l.flying);
  await fly(b, [-20, 12, -30], [0, 0, 0]);
  await expect.poll(async () => { const p = await l3d(a, (l) => l.pose.at as number[]); return Math.hypot(p[0]! + 20, p[1]! - 12, p[2]! + 30); }).toBeLessThan(9);
  await a.keyboard.press("w"); await until(a, (l) => l.company.following === undefined);
  // Through the gate, and gone.
  await b.keyboard.press("Tab"); await until(b, (l) => l.far && !l.flying); await until(a, (l) => l.company.near[0].far);
  await b.context().close(); await until(a, (l) => l.company.others.length === 0);
  await a.context().close();
});

test("the same capture is explored together, and nobody else sees into it", async ({ browser }) => {
  const [a, b, c] = await Promise.all(["anna", "bob", "carl"].map((n) => visitor(browser, url(), n, { width: 900, height: 600 }))) as [Page, Page, Page];
  const file = { name: "a.pcapng", mimeType: "x", buffer: Buffer.from(capture()) };
  await a.setInputFiles("input[type=file]", file); await until(a, (l) => l.recorded && l.company.room !== "");
  await a.waitForTimeout(2500); // bob comes later, and under another name of the file
  await b.setInputFiles("input[type=file]", { ...file, name: "other.pcapng" }); await until(b, (l) => l.recorded && l.company.room !== "");
  expect(await l3d(a, (l) => l.company.room)).toBe(await l3d(b, (l) => l.company.room));
  await until(a, (l) => l.company.near.length === 1 && l.company.near[0].name === "bob");
  await expect.poll(async () => (await l3d(a, (l) => l.company.layout)) === (await l3d(b, (l) => l.company.layout)), { timeout: 25_000 }).toBe(true);
  const both = async (f: (l: any) => boolean) => { await until(a, f); await until(b, f); }, times = async () => [await l3d(a, (l) => l.player.t as number), await l3d(b, (l) => l.player.t as number)] as const;
  // One moment: anna pauses, bob jumps, anna goes on.
  await a.locator("canvas").click({ position: { x: 700, y: 120 } });
  if (await l3d(a, (l) => l.player.playing)) await a.keyboard.press("Space");
  await both((l) => !l.player.playing);
  await b.evaluate((t) => (window as any).l3d.player.jump(t), T + 40_000);
  await expect.poll(async () => (await times())[0]).toBe(T + 40_000);
  await until(a, (l) => l.scene.at === l.player.t); await until(b, (l) => l.scene.at === l.player.t);
  const [pa, pb] = [await l3d(a, (l) => l.scene.places), await l3d(b, (l) => l.scene.places)];
  for (const id of Object.keys(pa)) if (!id.startsWith("@")) expect(pb[id], id).toEqual(pa[id]);
  await a.keyboard.press("Space"); await until(b, (l) => l.player.playing);
  await a.waitForTimeout(1500); const [ta, tb] = await times(); expect(Math.abs(ta - tb)).toBeLessThan(1500);
  // Carl looks at the live network, and only knows that they are busy.
  await until(c, (l) => l.company.others.length === 2 && l.company.others.every((o: any) => o.elsewhere === "recording"));
  expect(JSON.stringify(await l3d(c, (l) => l.company.others))).not.toMatch(/"at"|"sel"|pcap/); expect(await l3d(c, (l) => l.company.near.length)).toBe(0);
  await b.screenshot({ path: "test-results/together-capture.png" });
  // Bob leaves the recording and meets carl.
  await b.keyboard.press("l"); await until(c, (l) => l.company.near.length === 1); await until(a, (l) => l.company.near.length === 0);
  for (const p of [a, b, c]) await p.context().close();
});
