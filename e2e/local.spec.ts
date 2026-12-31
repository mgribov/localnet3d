import { expect, test as base } from "@playwright/test";
import type { Page } from "@playwright/test";

const ALL = ["check-critical", "check-warning", "host-down", "new-device", "slow-link", "input-stops"];
const l3d = <T,>(page: Page, f: (l: any) => T) => page.evaluate(`(${f})(window.l3d)`) as Promise<T>;
const until = (page: Page, f: (l: any) => boolean) => expect.poll(() => l3d(page, f), { timeout: 20_000 }).toBe(true);
const trouble = (page: Page, name: string, on = true) => page.evaluate(([n, o]) => (window as any).l3d.trouble(n, o), [name, on] as const);

const test = base.extend<{ page: Page }>({
  page: async ({ page }, use, info) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    await page.goto(`http://127.0.0.1:${8432 + info.parallelIndex}/`);
    for (const t of ALL) await trouble(page, t, false).catch(() => {});
    await until(page, (l) => l?.scene && Object.keys(l.scene.hosts).length > 39 && l.stats().labels > 5);
    for (const t of ALL) await trouble(page, t, false);
    await until(page, (l) => (l.know(), l.scene.troubles.length === 0));
    await use(page);
    for (const t of ALL) await trouble(page, t, false);
    expect(errors).toEqual([]);
  },
});

test("each trouble shows, and N reaches every one of them", async ({ page }) => {
  for (const t of ["check-critical", "check-warning", "host-down", "slow-link"]) await trouble(page, t);
  await until(page, (l) => l.scene.troubles.length === 4);
  const reached: string[] = [];
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press("n");
    await until(page, (l) => !l.flying);
    const who = await l3d(page, (l) => l.selected);
    reached.push(who);
    expect(await page.evaluate((w) => (window as any).l3d.facing(w), who)).toBeGreaterThan(0.99);
  }
  expect(reached.sort()).toEqual(["app", "atlas", "orion", "queue"]);
  await page.screenshot({ path: "test-results/trouble.png" });
});

test("search finds a host and flies there", async ({ page }) => {
  await page.screenshot({ path: "test-results/home.png" });
  await page.keyboard.press("/");
  await page.keyboard.type("10.0.5.10");
  await page.keyboard.press("Enter");
  await until(page, (l) => l.selected === "db" && !l.flying);
  expect(await l3d(page, (l) => l.facing("db"))).toBeGreaterThan(0.99);
  await page.screenshot({ path: "test-results/host.png" });
  await page.keyboard.press("Backspace");
  await until(page, (l) => !l.flying && l.pose.at[1] > 25);
});

test("a click selects, a click on nothing lets go, and keys fly", async ({ page }) => {
  const at = await page.evaluate(() => (window as any).l3d.screen("router"));
  await page.mouse.click(at.x, at.y);
  await until(page, (l) => l.selected === "router");
  await page.waitForTimeout(400);
  await page.mouse.click(1150, 130); // sky, clear of the panel and the boards
  await until(page, (l) => l.selected === undefined);
  const before = await l3d(page, (l) => l.pose.at);
  await page.keyboard.down("w");
  await page.waitForTimeout(600);
  await page.keyboard.up("w");
  // Speed builds up, and it glides on.
  await expect.poll(async () => { const after = await l3d(page, (l) => l.pose.at); return Math.hypot(...before.map((v: number, i: number) => v - after[i])); }).toBeGreaterThan(4);
});

test("private devices show a neutral label only", async ({ page }) => {
  const labels = await l3d(page, (l) => Object.values(l.scene.hosts).map((h: any) => h.label));
  expect(labels).toEqual(expect.arrayContaining(["phone 1", "phone 2", "phone-3"]));
  expect(labels).not.toContain("phone-1");
});

test("reloading keeps every place, and a new device gets one of its own", async ({ page }) => {
  await page.waitForTimeout(4000); // in its first seconds the demo learns who is known, and this one must stay a stranger
  const before = await l3d(page, (l) => l.scene.places);
  await trouble(page, "new-device");
  await until(page, (l) => Object.values(l.scene.hosts).some((h: any) => h.addresses.includes("10.0.0.199")));
  await page.reload();
  await until(page, (l) => !!l?.scene);
  const after = await l3d(page, (l) => l.scene.places), local = await l3d(page, (l) => Object.values(l.scene.hosts).filter((h: any) => h.group !== "Internet").map((h: any) => h.id));
  for (const id of local) if (before[id]) expect(after[id]).toEqual(before[id]);
});

test("a source that stops turns gray, and the strip names it", async ({ page }) => {
  await trouble(page, "input-stops");
  await until(page, (l) => l.scene.troubles.filter((t: any) => t.type === "input").length === 3);
  expect(await l3d(page, (l) => Object.values(l.scene.hosts).filter((h: any) => h.checks.length).every((h: any) => h.stale))).toBe(true);
  await page.screenshot({ path: "test-results/stopped.png" });
});

test("few draw calls", async ({ page }) => {
  for (const t of ["check-critical", "check-warning", "host-down"]) await trouble(page, t);
  await until(page, (l) => l.scene.troubles.length === 3);
  await page.keyboard.press("n");
  await until(page, (l) => !l.flying && l.stats().draws > 10);
  expect(await l3d(page, (l) => l.stats().draws)).toBeLessThanOrEqual(60);
});

test("the strip stays at the top when only the height changes", async ({ page }) => {
  // The strip is the only thing at the top that reacts to a click there: it flies to the next problem.
  await trouble(page, "check-critical");
  await until(page, (l) => l.scene.troubles.length === 1);
  for (const height of [500, 900]) {
    await page.setViewportSize({ width: 1280, height });
    await page.keyboard.press("Escape");
    await page.waitForTimeout(500);
    await page.mouse.click(640, 30);
    await until(page, (l) => l.selected === "atlas" && !l.flying);
  }
});

test("the panel says why a host is taken for a printer", async ({ page }) => {
  // The panel is drawn on a canvas, so what it writes there is what a person reads.
  await page.evaluate(() => {
    const p = CanvasRenderingContext2D.prototype, write = p.fillText, seen = ((window as any).written = [] as string[]);
    p.fillText = function (this: CanvasRenderingContext2D, text: string, ...at: [number, number, number?]) { seen.push(text); return write.call(this, text, ...at); };
  });
  await page.keyboard.press("/");
  await page.keyboard.type("printer");
  await page.keyboard.press("Enter");
  await until(page, (l) => l.selected === "printer" && !l.flying);
  await expect.poll(() => page.evaluate(() => (window as any).written.join("\n")), { timeout: 10_000 }).toMatch(/Printer, not monitored[\s\S]*Known by\nit offers printing/);
  await page.screenshot({ path: "test-results/why.png" });
});

/** Everything a board writes from now on. Boards are drawn on canvases, so this is what a person reads. */
const listen = (page: Page) => page.evaluate(() => {
  const p = CanvasRenderingContext2D.prototype as any, write = p.real ?? (p.real = p.fillText);
  (window as any).written = [];
  p.fillText = function (text: string, ...at: number[]) { (window as any).written.push(text); return write.call(this, text, ...at); };
});
const read = (page: Page) => page.evaluate(() => (window as any).written.join("\n") as string);

test("a click on a tunnel opens it, with its conversations", async ({ page }) => {
  await until(page, (l) => l.lines.length > 20);
  await page.waitForTimeout(1500);
  await listen(page);
  const id = await l3d(page, (l) => l.lines.map((x: any) => x.id).find((i: string) => !i.endsWith("@internet") && l.lineAt(i)));
  const at = await page.evaluate((i) => (window as any).l3d.lineAt(i), id);
  await page.mouse.click(at.x, at.y);
  await until(page, (l) => l.panels.length === 1 && l.panels[0].type === "line" && !!l.detail(l.panels[0].id));
  await expect.poll(() => read(page)).toMatch(/10 minutes ago[\s\S]*Conversations: \d+/);
  expect(await l3d(page, (l) => l.selected)).toBe(id);
  await page.keyboard.press("Escape");
  await until(page, (l) => l.panels.length === 0);
});

test("the gate, and what one host does behind it", async ({ page }) => {
  await until(page, (l) => l.lines.some((x: any) => x.b === "@internet"));
  await page.waitForTimeout(1500);
  await listen(page);
  const id = await l3d(page, (l) => l.lines.map((x: any) => x.id).find((i: string) => i.endsWith("@internet") && l.lineAt(i)));
  const at = await page.evaluate((i) => (window as any).l3d.lineAt(i), id);
  await page.mouse.click(at.x, at.y);
  await expect.poll(() => read(page)).toMatch(/Partners on the internet: \d[\s\S]*(203\.0\.113|198\.51\.100|192\.0\.2)\./);
});

test("a filter hides other tunnels, but no trouble, and one key brings all back", async ({ page }) => {
  await trouble(page, "host-down");
  await until(page, (l) => l.scene.troubles.length === 1 && l.lines.length > 20);
  await listen(page);
  await page.keyboard.press("/");
  await page.keyboard.type("554");
  await page.keyboard.press("Enter");
  await until(page, (l) => l.filter.port === 554 && l.lines.length === 2);
  await expect.poll(() => read(page)).toMatch(/Showing only port 554[\s\S]*Show everything/);
  await page.keyboard.press("n");
  await until(page, (l) => l.selected === "queue");
  await page.keyboard.press("f");
  await until(page, (l) => l.filter.host !== undefined && l.lines.length === 0);
  await expect.poll(() => read(page)).toMatch(/Nothing matches/);
  await page.keyboard.press("c");
  await until(page, (l) => l.lines.length > 20);
});

test("each lens, and nothing moves", async ({ page }) => {
  const before = await l3d(page, (l) => l.scene.places);
  await listen(page);
  await page.keyboard.press("2");
  await expect.poll(() => read(page)).toMatch(/DNS 53/);
  await page.keyboard.press("3");
  await expect.poll(() => read(page)).toMatch(/port 2, 1 Gbit\/s/);
  await until(page, (l) => l.stats().tunnels > 10);
  await page.keyboard.press("4");
  await until(page, (l) => l.lens === "health");
  expect(await l3d(page, (l) => l.stats().draws)).toBeLessThanOrEqual(60);
  await page.keyboard.press("1");
  const after = await l3d(page, (l) => l.scene.places);
  for (const id of Object.keys(before)) if (after[id]) expect(after[id]).toEqual(before[id]);
});

test("a pinned panel stays, can be moved, and another one opens beside it", async ({ page }) => {
  const go = async (name: string) => { await page.keyboard.press("/"); await page.keyboard.type(name); await page.keyboard.press("Enter"); await page.waitForTimeout(200); await until(page, (l) => !l.flying); };
  await go("switch");
  await page.keyboard.press("p");
  await until(page, (l) => l.panels[0].pinned);
  const at = await l3d(page, (l) => l.panels[0]);
  await page.mouse.move(at.x + 60, at.y + 20);
  await page.mouse.down();
  await page.mouse.move(at.x + 20, at.y + 60, { steps: 4 });
  await page.mouse.up();
  await go("atlas");
  const both = await l3d(page, (l) => l.panels);
  expect(both).toHaveLength(2);
  expect([both[0].x, both[0].y]).toEqual([at.x - 40, at.y + 40]);
  await page.keyboard.press("Escape");
  await until(page, (l) => l.panels.length === 1);
});

test("in a low window the filter and the way out stay in sight", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 560 });
  await until(page, (l) => l.lines.length > 20);
  await listen(page);
  await page.keyboard.press("/");
  await page.keyboard.type("443");
  await page.keyboard.press("Enter");
  await until(page, (l) => l.filter.port === 443);
  await expect.poll(() => read(page)).toMatch(/Showing only port 443[\s\S]*Show everything/);
  // Its button is at the lower end of the board on the left.
  await page.mouse.click(60, 560 - 54 - 20);
  await until(page, (l) => l.filter.port === undefined);
});

test("stopped sources look old everywhere, and private devices give no address in the search", async ({ page }) => {
  await listen(page);
  await trouble(page, "input-stops");
  await until(page, (l) => l.lines.length > 0 && l.lines.every((x: any) => x.stale));
  await page.keyboard.press("2");
  await expect.poll(() => read(page)).toMatch(/Internet, old/);
  expect(await read(page)).toMatch(/\nold(\n|$)/);
  await listen(page);
  await page.keyboard.press("/");
  await page.keyboard.type("phone 1");
  await expect.poll(() => read(page)).toMatch(/phone 1/);
  expect(await read(page)).not.toMatch(/10\.0\.0\.50/);
  await page.keyboard.press("Escape");
});

test("a new device is told, stays marked until somebody knows it, and is in the log", async ({ page }) => {
  await page.waitForTimeout(2500); // the demo learns who is known in its first seconds
  await trouble(page, "new-device");
  await until(page, (l) => l.scene.troubles.some((t: any) => t.type === "new"));
  await until(page, (l) => l.events.at(-1)?.text === "10.0.0.199 is new here");
  await listen(page);
  await page.keyboard.press("n");
  await until(page, (l) => l.selected === "10.0.0.199" && !l.flying);
  await expect.poll(() => read(page)).toMatch(/It makes[\s\S]*I know this one/);
  await page.keyboard.press("h");
  await until(page, (l) => l.log.open);
  await expect.poll(() => read(page)).toMatch(/Today[\s\S]*10\.0\.0\.199 is new here/);
  await page.screenshot({ path: "test-results/log.png" });
  await page.evaluate(() => (window as any).l3d.know());
  await until(page, (l) => l.scene.troubles.length === 0);
});

test("what happened since the last visit is marked, and an event leads to its host", async ({ page }) => {
  await until(page, (l) => l.scene.at > 0);
  await page.waitForTimeout(5500); // now this visit is remembered
  await page.goto("about:blank");
  const other = await page.context().newPage();
  await other.goto(`http://127.0.0.1:${8432 + test.info().parallelIndex}/health`);
  await other.close();
  await page.goBack();
  await until(page, (l) => l?.scene && l.lastVisit > 0);
  await trouble(page, "check-critical");
  await until(page, (l) => l.events.at(-1)?.type === "critical" && l.events.at(-1).at > l.lastVisit);
  await listen(page);
  await page.keyboard.press("h");
  await expect.poll(() => read(page)).toMatch(/atlas, disk: \/ is/);
  const log = await l3d(page, (l) => l.log);
  await page.mouse.click(log.x + 100, log.y + 32 + 26 + 24);
  await until(page, (l) => l.selected === "atlas" && !l.flying);
});

test("hosts of one kind stand together, with their number", async ({ page }) => {
  await until(page, (l) => l.crowds.length > 5);
  const [crowds, hosts] = await l3d(page, (l) => [l.crowds, Object.values(l.scene.hosts).filter((h: any) => h.group !== "Internet").length]);
  expect(crowds.reduce((n: number, t: string) => n + Number(/, (\d+)( \(.*\))?$/.exec(t)![1]), 0)).toBe(hosts - 1); // the router is in the middle, on its own
  expect(crowds.join("\n")).toMatch(/Servers, \d+ \(Servers\)[\s\S]*Smart home, \d+$/m);
});

test("a host can be dragged elsewhere, stays there, and the button puts it back", async ({ page, context }) => {
  const at = (who = "printer") => page.evaluate((w) => { const l = (window as any).l3d, h: any = Object.values(l.scene.hosts).find((x: any) => x.label === w); return l.scene.places[h.id] as number[]; }, who);
  const on = async () => (await page.evaluate(() => (window as any).l3d.screen("printer"))) as { x: number; y: number };
  await page.waitForTimeout(1000);
  const before = await at(), pose = await l3d(page, (l) => l.pose), p = await on(), to = { x: p.x + 90, y: p.y - 25 };
  const drag = async () => { await page.mouse.move(p.x, p.y); await page.mouse.down(); await page.mouse.move(to.x, to.y, { steps: 6 }); };
  await drag();
  await expect.poll(async () => { const q = await on(); return Math.hypot(q.x - to.x, q.y - to.y); }).toBeLessThan(3);
  await page.keyboard.press("Escape"); // thought better of it
  await page.mouse.up();
  await expect.poll(at).toEqual(before);
  await drag();
  await page.mouse.up();
  await page.waitForTimeout(7000); // the server agrees, or it would have gone back by now
  const after = await at();
  expect(Math.hypot(after[0]! - before[0]!, after[2]! - before[2]!)).toBeGreaterThan(4);
  expect(after[1]).toBeCloseTo(before[1]!, 1);
  expect(await l3d(page, (l) => l.pose)).toEqual(pose); // the view didn't turn
  expect(await l3d(page, (l) => l.selected)).toBeUndefined();
  await page.screenshot({ path: "test-results/dragged.png" });
  const other = await context.newPage();
  await other.goto(page.url());
  await until(other, (l) => !!l?.scene);
  expect(await other.evaluate(() => { const l = (window as any).l3d, h: any = Object.values(l.scene.hosts).find((x: any) => x.label === "printer"); return l.scene.places[h.id]; })).toEqual(after);
  await other.close();
  const b = await l3d(page, (l) => l.button());
  await page.mouse.click(b.x, b.y);
  await expect.poll(at).toEqual(before);
});

test("the view turns the way one drags, with every button", async ({ page }) => {
  for (const button of ["left", "middle", "right"] as const) {
    const before = await l3d(page, (l) => l.pose.yaw);
    await page.mouse.move(800, 120); await page.mouse.down({ button }); await page.mouse.move(900, 120, { steps: 4 }); await page.mouse.up({ button });
    expect(await l3d(page, (l) => l.pose.yaw)).toBeGreaterThan(before + 0.2);
    await page.mouse.move(900, 120); await page.mouse.down({ button }); await page.mouse.move(800, 120, { steps: 4 }); await page.mouse.up({ button });
    expect(await l3d(page, (l) => l.pose.yaw)).toBeCloseTo(before, 3);
    const level = await l3d(page, (l) => l.pose.pitch); // grows downward
    await page.mouse.move(800, 120); await page.mouse.down({ button }); await page.mouse.move(800, 200, { steps: 4 }); await page.mouse.up({ button });
    expect(await l3d(page, (l) => l.pose.pitch)).toBeGreaterThan(level + 0.15);
    await page.mouse.move(800, 200); await page.mouse.down({ button }); await page.mouse.move(800, 120, { steps: 4 }); await page.mouse.up({ button });
    expect(await l3d(page, (l) => l.pose.pitch)).toBeCloseTo(level, 3);
  }
});

/** A simulated Logitech Attack 3. The lever is empty at 1. */
const joystick = async (page: Page) => {
  await page.evaluate(() => { const pad = { id: "Logitech Attack 3 (Vendor: 046d Product: c214)", mapping: "", axes: [0, 0, 1], buttons: Array.from({ length: 11 }, () => ({ pressed: false })) }; (window as any).pad = pad; Object.defineProperty(navigator, "getGamepads", { value: () => [null, pad] }); });
  const set = (axes: number[], ...down: number[]) => page.evaluate(([a, d]) => { const p = (window as any).pad; p.axes = a; p.buttons.forEach((b: any, i: number) => (b.pressed = d!.includes(i + 1))); }, [axes, down] as const);
  const rest = async () => { await set([0, 0, 1]); await page.waitForTimeout(400); }, press = async (n: number) => { await set([0, 0, 1], n); await page.waitForTimeout(400); await rest(); };
  await rest();
  return { set, rest, press };
};
/** Flies to the printer, which is then in the cross. */
const toPrinter = async (page: Page, { set, rest }: Awaited<ReturnType<typeof joystick>>) => {
  await page.keyboard.press("/"); await page.keyboard.type("printer"); await page.keyboard.press("Enter");
  await until(page, (l) => l.selected === "printer" && !l.flying);
  await page.keyboard.press("Escape"); await until(page, (l) => l.panels.length === 0);
  await set([0.13, 0, 1]); await page.waitForTimeout(200); await rest();
  await until(page, (l) => l.pointed?.type === "host" && l.scene.hosts[l.pointed.id].label === "printer");
};

test("a joystick flies, points and opens", async ({ page }) => {
  test.setTimeout(90_000);
  const stick = await joystick(page), { set, rest, press } = stick, start = await l3d(page, (l) => l.pose);
  await set([1, 0, 1]); await until(page, (l) => l.joystick.cross); await page.waitForTimeout(500); await rest();
  const turned = await l3d(page, (l) => l.pose);
  expect(turned.yaw).toBeGreaterThan(start.yaw + 0.1);
  await set([0, 0, -1]); await page.waitForTimeout(700); await rest();
  const moved = await l3d(page, (l) => l.pose.at);
  expect(Math.hypot(...moved.map((v: number, i: number) => v - turned.at[i]))).toBeGreaterThan(3);
  await toPrinter(page, stick);
  await set([0, 0, 1], 1); await page.waitForTimeout(150); await rest();
  await until(page, (l) => l.selected === "printer");
  await press(2); await until(page, (l) => l.panels.length === 0); // it was opened last
  // A pinned one only goes when it is in the cross.
  await set([0, 0, 1], 1); await page.waitForTimeout(150); await rest();
  await until(page, (l) => l.panels.length === 1);
  await page.keyboard.press("p"); await until(page, (l) => l.panels[0].pinned);
  const p = await l3d(page, (l) => l.panels[0]);
  await page.mouse.move(p.x + 200, p.y + 12); await page.mouse.down(); await page.mouse.move(p.x + 200 + (900 - p.x), p.y + 12, { steps: 4 }); await page.mouse.up();
  await press(2); expect(await l3d(page, (l) => l.panels.length)).toBe(1);
  const q = await l3d(page, (l) => l.panels[0]);
  await page.mouse.move(q.x + 200, q.y + 12); await page.mouse.down(); await page.mouse.move(640, 300, { steps: 4 }); await page.mouse.up();
  await press(2); await until(page, (l) => l.panels.length === 0);
  await press(8); await until(page, (l) => l.lens === "services");
  await press(11); await until(page, (l) => l.joystick.board);
  const lever = (await l3d(page, (l) => l.joystick.regions))[1]; await page.mouse.move(700, 300); await page.mouse.move(lever.x, lever.y, { steps: 3 }); await page.mouse.click(lever.x, lever.y);
  expect(await page.evaluate(() => localStorage.getItem("localnet3d joystick"))).toBe('{"pitch":false,"lever":true}');
  await page.keyboard.press("j"); await until(page, (l) => !l.joystick.board && !l.joystick.cross);
});

test("the keys are thrusters: one glides on, also while looking around, and X brakes", async ({ page }) => {
  const at = () => l3d(page, (l) => l.pose.at as number[]), gone = (a: number[], b: number[]) => Math.hypot(...a.map((v, i) => v - b[i]!));
  await page.keyboard.down("w"); await page.waitForTimeout(900); await page.keyboard.up("w");
  const let1 = await at(); await page.mouse.move(800, 120); await page.mouse.down(); await page.mouse.move(860, 120, { steps: 3 }); await page.mouse.up(); await page.waitForTimeout(500);
  expect(gone(await at(), let1)).toBeGreaterThan(1.5);
  await page.keyboard.down("x"); await page.waitForTimeout(2500); await page.keyboard.up("x");
  const stood = await at(); await page.waitForTimeout(500);
  expect(gone(await at(), stood)).toBeLessThan(0.5);
});

test("a joystick carries a host", async ({ page }) => {
  const stick = await joystick(page), { set, rest } = stick;
  await toPrinter(page, stick);
  const at = () => l3d(page, (l) => { const h: any = Object.values(l.scene.hosts).find((x: any) => x.label === "printer"); return l.scene.places[h.id] as number[]; }), before = await at();
  await set([0, 0, 1], 1); await page.waitForTimeout(700); await set([0.7, 0, 1], 1);
  await expect.poll(async () => { const now = await at(); return Math.hypot(...now.map((v, i) => v - before[i]!)); }, { timeout: 15_000 }).toBeGreaterThan(3); // it turns slower on a busy computer
  await rest();
  await page.waitForTimeout(6500); // the server agrees, or it would have gone back
  const after = await at();
  expect(Math.hypot(...after.map((v, i) => v - before[i]!))).toBeGreaterThan(2);
  const b = await l3d(page, (l) => l.button()); await page.mouse.click(b.x, b.y);
  await expect.poll(at).toEqual(before);
});
