/** A small web server that stands in for a source, and can misbehave in the usual ways. */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export interface HttpSource { url: string; host: string; port: number; asked: string[]; close(): void }
export type Answer = string | { status: number; headers?: Record<string, string>; body?: string } | undefined;

export async function httpSource(answer: (path: string, login: string | undefined) => Answer | "stall"): Promise<HttpSource> {
  const asked: string[] = [];
  const server = createServer((q, r) => {
    asked.push(`${q.method} ${q.url}`);
    const auth = q.headers.authorization?.split(" ")[1];
    const a = answer(q.url!, auth && Buffer.from(auth, "base64").toString());
    if (a === "stall") return;
    if (a === undefined) return void r.writeHead(404).end();
    if (typeof a === "string") return void r.end(a);
    r.writeHead(a.status, a.headers).end(a.body);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  server.unref();
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, host: "127.0.0.1", port, asked, close: () => { server.closeAllConnections(); server.close(); } };
}
