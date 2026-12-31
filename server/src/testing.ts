/** For tests: a server on a free port, and a page that follows it. */
import { afterAll } from "vitest";
import WebSocket from "ws";
import { applyChange } from "../../engine/src/scene.ts";
import type { Message, Scene } from "../../engine/src/scene.ts";
import { hashPassword } from "./login.ts";
import { Runner } from "./runner.ts";
import { DEMO, parseSettings } from "./settings.ts";
import { Store } from "./store.ts";
import { startWeb } from "./web.ts";

export const ends: (() => unknown)[] = [];
afterAll(async () => { for (const e of ends) await e(); });
export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A whole server with made-up data. */
export async function up(yaml = DEMO, password?: string, store = new Store(":memory:")) {
  const settings = parseSettings(yaml), logs: string[] = [], runner = new Runner(settings, store, (t) => logs.push(t));
  const web = await startWeb({ runner, page: { ...settings.page, port: 0, ...(password && { password: hashPassword(password) }) }, folder: "/nonexistent", demo: true });
  runner.start();
  ends.push(() => { runner.end(); return web.close(); });
  const { port } = web.server.address() as { port: number };
  return { runner, logs, port, url: `http://127.0.0.1:${port}`, live: `ws://127.0.0.1:${port}/live` };
}
/** Follows the live connection as the page does. */
export function follow(url: string, headers = {}) {
  const ws = new WebSocket(url, { headers }), got: Message[] = [], self = { scene: undefined as Scene | undefined, got, ws, failed: false };
  ws.on("message", (d) => {
    const m = JSON.parse(String(d)) as Message;
    got.push(m);
    if (m.type === "scene") self.scene = m.scene; else if (m.type === "change") self.scene = applyChange(self.scene!, m);
  });
  ws.on("error", () => { self.failed = true; });
  ends.push(() => ws.terminate());
  return self;
}

