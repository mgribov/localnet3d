/** Reading JSON over HTTP, with messages a person can act on. */
import { z } from "zod";

/** The address of a source. A login has fields of its own: inside the address, it would show up in links and messages. */
export const webAddress = z.url({ protocol: /^https?$/, error: "not an address like http://192.168.1.1" })
  .refine((u) => { if (!URL.canParse(u)) return true; const { username, password } = new URL(u); return !username && !password; }, "leave out the login here, it has fields of its own").transform((u) => u.replace(/\/+$/, ""));

export interface Login { user?: string | undefined; password?: string | undefined }

export async function getText(url: string, login: Login, stop?: AbortSignal, patience = 10_000): Promise<string> {
  const where = new URL(url).host;
  const headers: Record<string, string> = {};
  if (login.user) headers.authorization = `Basic ${Buffer.from(`${login.user}:${login.password ?? ""}`).toString("base64")}`;
  const timeout = AbortSignal.timeout(patience);
  let answer: Response;
  try {
    answer = await fetch(url, { headers, redirect: "manual", signal: stop ? AbortSignal.any([stop, timeout]) : timeout });
    if (answer.status === 401 || answer.status === 403) throw new Error(`${where} refused the login`);
    // Both ntopng and Nagios behind a portal send people without a login to another page.
    const to = answer.headers.get("location");
    if (to?.startsWith("https://") && url.startsWith("http://") && new URL(to).hostname === new URL(url).hostname) throw new Error(`${where} wants an address that starts with https://`);
    if (answer.status >= 300 && answer.status < 400) throw new Error(`${where} asks for a login`);
    if (!answer.ok) throw new Error(`${where} answered with error ${answer.status}`);
    return await answer.text();
  } catch (e) {
    if (stop?.aborted) throw new Error("stopped");
    if (timeout.aborted) throw new Error(`${where} doesn't answer in time`);
    const code = (e as { cause?: { code?: string } }).cause?.code;
    if (code === "ECONNREFUSED") throw new Error(`nothing answers at ${where}`);
    if (code === "ENOTFOUND" || code === "EAI_AGAIN") throw new Error(`can't find ${where}`);
    if (code && /CERT|SELF_SIGNED|ISSUER/.test(code)) throw new Error(`the certificate of ${where} isn't valid`);
    if (code) throw new Error(`no connection to ${where} (${code})`);
    throw e;
  }
}

export async function getJson(url: string, login: Login, stop?: AbortSignal, patience?: number): Promise<any> {
  const text = await getText(url, login, stop, patience);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${new URL(url).host} answered, but not with the expected data`);
  }
}
