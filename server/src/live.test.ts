import { describe, expect, test } from "vitest";
import type { Scene } from "../../engine/src/scene.ts";
import { follow, up, wait } from "./testing.ts";

describe("live connection", () => {
  test("changes always add up to the present scene", async () => {
    const s = await up(), page = follow(s.live, { origin: s.url });
    await wait(3400);
    s.runner.control("host-down", true);
    s.runner.control("new-device", true);
    await wait(3200);
    const late = follow(s.live, { origin: s.url });
    await wait(700);
    const now = s.runner.scene(), strip = (x: Scene) => JSON.parse(JSON.stringify({ ...x, at: 0, hosts: Object.fromEntries(Object.entries(x.hosts).map(([k, h]) => [k, { ...h, last: 0, sources: {} }])), tunnels: Object.keys(x.tunnels).sort() }));
    expect(page.got.length).toBeGreaterThan(2);
    expect(page.got.filter((m) => m.type === "scene")).toHaveLength(1);
    expect(strip(page.scene!)).toEqual(strip(now));
    expect(strip(late.scene!)).toEqual(strip(now));
    expect(page.scene!.troubles.filter((t) => t.type !== "new").map((t) => t.text)).toEqual(["queue is down: no answer to ping"]);
    expect(Object.keys(page.scene!.places).filter((id) => !id.startsWith("@")).sort()).toEqual(Object.keys(page.scene!.hosts).sort());
  }, 12_000);

  test("a page that asks again gets everything", async () => {
    const s = await up(), page = follow(s.live, { origin: s.url });
    await wait(300);
    page.ws.send(JSON.stringify({ type: "again" }));
    page.ws.send("nonsense");
    await wait(300);
    expect(page.got.filter((m) => m.type === "scene")).toHaveLength(2);
  });

  test("the details of watched lines, until they aren't watched any more", async () => {
    const s = await up(), page = follow(s.live, { origin: s.url }), details = () => page.got.filter((m: any) => m.type === "detail") as any[];
    await wait(300);
    const line = Object.values(page.scene!.tunnels).find((t) => t.kind === "files" || t.kind === "other" || t.count > 0)!.id;
    page.ws.send(JSON.stringify({ type: "watch", lines: [line, "gone|away", 7, null] }));
    page.ws.send(JSON.stringify({ type: "watch", lines: "nonsense" }));
    page.ws.send(JSON.stringify({ type: "watch", lines: Array(500).fill("x|y") }));
    page.ws.send(JSON.stringify({ type: "watch", lines: [line, "gone|away", 7, null] }));
    await wait(300);
    expect(details().find((d) => d.line === line).detail.conversations.length).toBeGreaterThan(0);
    expect(details().find((d) => d.line === "gone|away").detail).toBeUndefined();
    await wait(2600);
    const n = details().filter((d) => d.line === line).length;
    expect(n).toBeGreaterThan(1);
    page.ws.send(JSON.stringify({ type: "watch", lines: [] }));
    await wait(2600);
    expect(details().filter((d) => d.line === line).length).toBeLessThanOrEqual(n + 1);
  }, 12_000);
});
