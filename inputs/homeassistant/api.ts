/** The live interface of Home Assistant. It only ever asks these questions: a token could also switch things, and nothing here may. */
import WebSocket from "ws";

const QUESTIONS = ["config/device_registry/list", "config/entity_registry/list", "config/area_registry/list", "get_states"] as const;
export type Question = (typeof QUESTIONS)[number];
const PATIENCE = 8_000;

export class Talk {
  private ws: WebSocket;
  private n = 0;
  private waiting = new Map<number, { done(x: unknown): void; fail(e: Error): void }>();
  private ended: Error | undefined;
  private where: string;
  private constructor(ws: WebSocket, where: string) {
    this.ws = ws; this.where = where;
    ws.on("message", (d) => { let m: any; try { m = JSON.parse(String(d)); } catch { return this.end(new Error(`${where} answered, but not like Home Assistant`)); } const w = this.waiting.get(m?.id); if (!w || m.type !== "result") return; this.waiting.delete(m.id); if (m.success) w.done(m.result); else w.fail(new Error(m.error?.code === "unauthorized" ? `this user of ${where} may not see its devices` : `${where} can't answer: ${String(m.error?.code ?? "no reason").slice(0, 60)}`)); });
    ws.on("close", () => this.end(new Error(`${where} ended the connection`)));
    ws.on("error", () => this.end(new Error(`no connection to ${where}`)));
  }
  private end(e: Error): void { this.ended ??= e; for (const w of this.waiting.values()) w.fail(this.ended); this.waiting.clear(); this.ws.terminate(); }
  close(): void { this.end(new Error("stopped")); }

  static open(url: string, token: string, stop?: AbortSignal): Promise<Talk> {
    const where = new URL(url).host;
    return new Promise((done, fail) => {
      const ws = new WebSocket(`${url.replace(/^http/, "ws")}/api/websocket`, { handshakeTimeout: PATIENCE, maxPayload: 50_000_000 });
      const over = (e?: Error) => { clearTimeout(timer); stop?.removeEventListener("abort", aborted); ws.removeAllListeners(); ws.on("error", () => {}); if (e) { ws.terminate(); fail(e); } else done(new Talk(ws, where)); }, aborted = () => over(new Error("stopped")), timer = setTimeout(() => over(new Error(`${where} doesn't answer in time`)), PATIENCE);
      if (stop?.aborted) return over(new Error("stopped"));
      stop?.addEventListener("abort", aborted);
      ws.on("error", (e: NodeJS.ErrnoException) => over(new Error(e.code === "ECONNREFUSED" ? `nothing answers at ${where}` : e.code === "ENOTFOUND" || e.code === "EAI_AGAIN" ? `can't find ${where}` : /CERT|SELF_SIGNED|ISSUER/.test(e.code ?? "") ? `the certificate of ${where} isn't valid` : /Unexpected server response|socket hang up/.test(e.message) ? `${where} answered, but not like Home Assistant` : `no connection to ${where}${e.code ? ` (${e.code})` : ""}`)));
      ws.on("close", () => over(new Error(`${where} ended the connection`)));
      ws.on("message", (d) => {
        let m: any; try { m = JSON.parse(String(d)); } catch { m = undefined; }
        if (m?.type === "auth_required") ws.send(JSON.stringify({ type: "auth", access_token: token }));
        else if (m?.type === "auth_ok") over();
        else if (m?.type === "auth_invalid") over(new Error(`${where} refused the token`));
        else over(new Error(`${where} answered, but not like Home Assistant`));
      });
    });
  }
  ask(type: Question): Promise<unknown> {
    if (!QUESTIONS.includes(type)) return Promise.reject(new Error("that isn't a question"));
    if (this.ended) return Promise.reject(this.ended);
    const id = ++this.n;
    return new Promise((done, fail) => {
      const timer = setTimeout(() => this.end(new Error(`${this.where} doesn't answer in time`)), PATIENCE), off = <T,>(f: (x: T) => void) => (x: T) => { clearTimeout(timer); f(x); };
      this.waiting.set(id, { done: off(done), fail: off(fail) });
      this.ws.send(JSON.stringify({ id, type }));
    });
  }
}
