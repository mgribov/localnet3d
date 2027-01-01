/** Serves the page, the login and the live connection. */
import { createReadStream, readFileSync } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage, RequestListener, Server } from "node:http";
import { createServer as createSecureServer } from "node:https";
import type { Server as SecureServer } from "node:https";
import { createServer as createNetServer } from "node:net";
import type { Server as NetServer, Socket } from "node:net";
import { extname, join, normalize } from "node:path";
import { WebSocketServer } from "ws";
import type { WebSocket } from "ws";
import { Differ, isEmpty } from "../../engine/src/scene.ts";
import { ownNames } from "./certificate.ts";
import { Login } from "./login.ts";
import { Together } from "./together.ts";
import { atHome, realAddress } from "./visitors.ts";
import type { Scene } from "../../engine/src/scene.ts";
import { Runner } from "./runner.ts";
import type { Settings } from "./settings.ts";

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".json": "application/json", ".wasm": "application/wasm" };
const SAFE = {
  "content-security-policy": "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  "x-content-type-options": "nosniff", "referrer-policy": "same-origin", // with "no-referrer", browsers send "Origin: null" with the login
};
const loginPage = (note: string) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>localnet3d</title>
<style>body{background:#03070c;color:#9fe8f5;font:16px system-ui;display:grid;place-items:center;height:100vh;margin:0}form{display:grid;gap:12px;width:260px}input,button{font:inherit;padding:10px;background:#07131c;color:inherit;border:1px solid #1d5d6e;border-radius:4px}p{color:#ffb454;margin:0;min-height:1.4em}</style>
<form method="post" action="/login"><b>localnet3d</b><input type="password" name="password" aria-label="Password" placeholder="Password" autofocus required autocomplete="current-password"><button>Enter</button><p role="alert">${note}</p></form></html>`;

export interface WebOptions { runner: Runner; page: Settings["page"]; folder: string; /** lets the page make up trouble, for tests */ demo?: boolean; log?: (text: string) => void; /** a certificate made here */ tls?: { cert: string; key: string }; /** ms in which a connection has to ask something */ patience?: number }

export function startWeb({ runner, page, folder, demo = false, tls, patience = 30_000 }: WebOptions): Promise<{ server: NetServer; renew(tls: { cert: string; key: string }): void; close(): Promise<void> }> {
  const login = new Login(page.password), own = page.certificate && page.key ? { cert: readFileSync(page.certificate), key: readFileSync(page.key) } : tls, secure = !!own;

  /** Refuses pages of other sites, which a browser would let use somebody's session. */
  const ownOrigin = (q: IncomingMessage) => { const o = q.headers.origin; if (o === "null") return q.headers["sec-fetch-site"] === "same-origin"; try { return !o || new URL(o).host === q.headers.host; } catch { return false; } };

  /** Without a password, only this computer may ask, and only by its own names. Another site could otherwise point its name here. */
  const known = (q: IncomingMessage) => {
    if (page.password) return true;
    try { return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(`http://${q.headers.host}`).hostname); } catch { return false; }
  };
  const pathOf = (q: IncomingMessage) => { try { return new URL(q.url ?? "/", "http://x").pathname; } catch { return undefined; } };

  const answer: RequestListener = async (q, r) => {
    const send = (status: number, body: string, headers: Record<string, string> = {}) => void r.writeHead(status, { ...SAFE, "content-type": TYPES[".html"]!, "cache-control": "no-store", ...headers }).end(body);
    try {
      const path = pathOf(q);
      if (path === undefined) return send(400, "bad address");
      if (!known(q)) return send(403, "Open it as localhost, or run setup to choose a password.");
      if (path === "/health") return send(200, JSON.stringify({ ok: true }), { "content-type": TYPES[".json"]! });
      if (path === "/login" && q.method === "POST") {
        if (!ownOrigin(q)) return send(403, "refused");
        let body = "";
        for await (const part of q) { body += part; if (body.length > 2000) return send(413, "too long"); }
        const result = login.enter(new URLSearchParams(body).get("password") ?? "", Date.now());
        if (result === "wrong") return send(401, loginPage("That's not the password."));
        if ("wait" in result) return send(429, loginPage(`Too many tries. Wait ${result.wait} seconds.`));
        return send(303, "", { location: "/", "set-cookie": `localnet3d=${result.token}; Path=/; Max-Age=2592000; HttpOnly; SameSite=Strict${secure ? "; Secure" : ""}` });
      }
      if (q.method !== "GET" && q.method !== "HEAD") return send(405, "not allowed");
      if (path === "/session") return send(login.allows(q.headers.cookie, Date.now()) ? 200 : 401, "");
      if (!login.allows(q.headers.cookie, Date.now())) return path === "/" ? send(200, loginPage("")) : send(401, "log in first");
      const file = join(folder, normalize(path === "/" ? "/index.html" : path));
      if (!file.startsWith(folder) || !(await stat(file).then((s) => s.isFile(), () => false))) return send(404, path === "/" ? "The page isn't built yet. Run: npm run build" : "not found");
      r.writeHead(200, { ...SAFE, "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": path.startsWith("/assets/") ? "max-age=31536000, immutable" : "no-cache" });
      createReadStream(file).pipe(r);
    } catch { if (!r.headersSent) send(500, "error"); }
  };
  const server: Server = own ? createSecureServer({ ...own, handshakeTimeout: patience }, answer) : createServer(answer);
  /** Whoever forgets the s in https is led to the right place, instead of seeing an error. */
  const lead = createServer((q, r) => { const host = q.headers.host ?? "", ok = /^[\w.:[\]-]+$/.test(host) && /^\/[^\s"<>\\]*$/.test(q.url ?? ""); r.writeHead(ok ? 308 : 400, { connection: "close", ...(ok && { location: `https://${host}${q.url}` }) }).end(); });
  const door: NetServer = own ? createNetServer((socket) => {
    socket.setTimeout(Math.min(15_000, patience), () => socket.destroy());
    socket.on("error", () => {});
    socket.once("data", (first) => { socket.pause(); socket.setTimeout(0); socket.unshift(first); (first[0] === 0x16 ? server : lead).emit("connection", socket); process.nextTick(() => socket.resume()); });
  }) : server;

  // Node ends connections that ask nothing only where it listens itself, and here the door does.
  const idle = new Map<Socket, number>(), watchOver = (s: NetServer, event: string) => s.on(event, (c: Socket) => { idle.set(c, Date.now()); c.once("close", () => idle.delete(c)); });
  if (own) {
    watchOver(server, "secureConnection"); watchOver(lead, "connection");
    server.on("request", (q, r) => { idle.delete(q.socket); r.once("close", () => { if (!q.socket.destroyed) idle.set(q.socket, Date.now()); }); });
    server.on("upgrade", (q) => idle.delete(q.socket));
    server.on("tlsClientError", (_, c) => c.destroy());
    door.maxConnections = 500;
  }
  const sweeper = setInterval(() => { for (const [c, since] of idle) if (Date.now() - since > patience) c.destroy(); }, Math.min(5000, patience / 2)).unref();

  const sockets = new WebSocketServer({ noServer: true, maxPayload: 40_000, perMessageDeflate: { threshold: 4096 } });
  server.on("upgrade", (q, socket, head) => {
    socket.on("error", () => {}); // a stranger who hangs up must not end the program
    if (pathOf(q) !== "/live" || !known(q) || !ownOrigin(q) || !login.allows(q.headers.cookie, Date.now())) return void socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
    sockets.handleUpgrade(q, socket, head, (ws) => sockets.emit("connection", ws, q));
  });

  const together = page.together ? new Together() : undefined;
  sockets.on("connection", (ws: WebSocket, q: IncomingMessage) => {
    const all = page.bluetooth || atHome(q.socket.remoteAddress, q.headers["x-real-ip"], q.headers.origin, runner.visitors.local), sceneNow = () => (all ? runner.scene() : Runner.indoors(runner.scene()));
    const gone = runner.visitors.join(realAddress(q.socket.remoteAddress, q.headers["x-real-ip"]));
    let differ = new Differ(), behind = false, sent = 0, watched: string[] = [], told = 0;
    const said = new Map<string, string>();
    const whole = () => { const scene = sceneNow(); differ = new Differ(); differ.next(scene); sent = Date.now(); ws.send(JSON.stringify({ type: "scene", scene })); };
    whole();
    const member = together?.join((m) => ws.send(JSON.stringify(m)), () => ws.bufferedAmount > 1e6);
    let shown = 0;
    /** What happened since the last time, or at first the latest thousand. */
    const news = () => {
      const fresh = runner.events.filter((e) => e.n > shown && runner.tells(e.event)), first = shown === 0;
      if (!fresh.length && !first) return;
      shown = Math.max(shown, runner.events.at(-1)?.n ?? 0) || 0.5;
      ws.send(JSON.stringify({ type: "events", events: fresh.slice(-1000).map((e) => e.event), ...(first && { whole: true }) }));
    };
    news();
    const timer = setInterval(() => {
      // A page that can't keep up, or sleeps, gets the present later instead of every change in between.
      if (ws.bufferedAmount > 2e6) { behind = true; return; }
      if (behind) { behind = false; return whole(); }
      const scene = sceneNow(), change = differ.next(scene);
      // Also without news, so that the page can tell a quiet network from a dead connection.
      if (!isEmpty(change) || Date.now() - sent >= 2000) { sent = Date.now(); ws.send(JSON.stringify(change)); }
      news();
      if (watched.length && Date.now() - told >= 2000) tell(scene);
    }, 500);
    /** The details of what the page has open, when they changed. */
    const tell = (scene: Scene, lines = watched) => {
      told = Date.now();
      for (const line of lines) { const text = JSON.stringify({ type: "detail", line, detail: runner.detail(line, scene) }); if (said.get(line) !== text) { said.set(line, text); ws.send(text); } }
    };
    let alive = true;
    const beat = setInterval(() => { if (!alive) return ws.terminate(); alive = false; ws.ping(); }, 20_000);
    ws.on("pong", () => { alive = true; });
    ws.on("message", (data) => {
      let m: any;
      try { m = JSON.parse(String(data)); } catch { return; }
      try { answerTo(m, String(data).length); } catch { /* an odd message must not end the program for everybody */ }
    });
    const answerTo = (m: any, size: number) => {
      if (m?.type === "me") { if (size < 1500) member?.hear(m); }
      else if (m?.type === "again") whole();
      else if (m?.type === "know" && typeof m.host === "string") runner.know(m.host);
      else if (m?.type === "move" && typeof m.host === "string") runner.move(m.host, m.place);
      else if (m?.type === "arrange") runner.arrange();
      else if (m?.type === "profile") ws.send(JSON.stringify({ type: "profile", profile: runner.profile() }));
      else if (m?.type === "owners" && Array.isArray(m.addresses)) ws.send(JSON.stringify({ type: "owners", ...(typeof m.n === "number" && { n: m.n }), owners: Object.fromEntries(m.addresses.slice(0, 500).flatMap((a: unknown) => { const o = typeof a === "string" && a.length < 46 && runner.owner(a); return o ? [[a, o]] : []; })) }));
      else if (m?.type === "watch" && Array.isArray(m.lines)) {
        const lines: string[] = [...new Set<string>(m.lines.filter((l: unknown) => typeof l === "string" && l.length < 200))].slice(0, 6), fresh = lines.filter((l) => !watched.includes(l));
        for (const l of said.keys()) if (!lines.includes(l) || fresh.includes(l)) said.delete(l);
        watched = lines;
        if (fresh.length) tell(runner.scene(), fresh);
      } else if (m?.type === "links" && typeof m.host === "string") ws.send(JSON.stringify({ type: "links", host: m.host, links: runner.links(m.host) }));
      else if (demo && m?.type === "trouble" && typeof m.name === "string") runner.control(m.name, !!m.on);
    };
    ws.on("close", () => { gone(); member?.leave(); clearInterval(timer); clearInterval(beat); });
    ws.on("error", () => {});
  });

  return new Promise((done, fail) => {
    door.once("error", fail);
    const open = new Set<Socket>();
    door.on("connection", (s: Socket) => { open.add(s); s.once("close", () => open.delete(s)); });
    door.listen(page.port, page.address, () => done({
      server: door, renew: (t) => { if (own) (server as SecureServer).setSecureContext(t); },
      close: () => new Promise((end) => { clearInterval(sweeper); together?.end(); for (const c of sockets.clients) c.terminate(); door.close(() => end()); for (const s of open) s.destroy(); }),
    }));
  });
}

/** Where the page can be opened. */
export function addresses(page: Settings["page"]): string[] {
  const { host, addresses: own } = ownNames(), wide = page.address === "0.0.0.0" || page.address === "::", scheme = page.certificate || page.https ? "https" : "http";
  const names = wide ? [`${host.split(".")[0]}.local`, ...own.filter((a) => !a.includes(":")).slice(0, 3)] : [page.address === "127.0.0.1" || page.address === "::1" ? "localhost" : page.address];
  return names.map((n) => `${scheme}://${n}:${page.port}`);
}
