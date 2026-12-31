/** One password, sessions in a cookie, and patience with wrong guesses. */
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  return `scrypt:${salt.toString("hex")}:${scryptSync(password.normalize(), salt, 32).toString("hex")}`;
}
export function checkPassword(password: string, stored: string): boolean {
  const [kind, salt, hash] = stored.split(":");
  if (kind !== "scrypt" || !salt || !hash) return false;
  const want = Buffer.from(hash, "hex");
  return timingSafeEqual(scryptSync(password.normalize(), Buffer.from(salt, "hex"), want.length), want);
}

const DAYS_30 = 30 * 86_400_000, TRIES = 5, PAUSE = 60_000;

export class Login {
  private sessions = new Map<string, number>();
  private wrong = { count: 0, until: 0 };
  private stored: string | undefined;
  constructor(stored: string | undefined) { this.stored = stored; }

  /** Without a password, the page is only reachable from this computer, and open. */
  allows(cookie: string | undefined, now: number): boolean {
    if (!this.stored) return true;
    const token = cookie?.match(/(?:^|; )localnet3d=([0-9a-f]{64})(?:;|$)/)?.[1], until = token && this.sessions.get(token);
    return !!until && until > now;
  }
  /** A new session, or why not. */
  enter(password: string, now: number): { token: string } | { wait: number } | "wrong" {
    if (this.wrong.until > now) return { wait: Math.ceil((this.wrong.until - now) / 1000) };
    if (!this.stored || !checkPassword(password, this.stored)) {
      if (++this.wrong.count >= TRIES) this.wrong = { count: 0, until: now + PAUSE };
      return "wrong";
    }
    this.wrong = { count: 0, until: 0 };
    for (const [t, until] of this.sessions) if (until < now) this.sessions.delete(t);
    const token = randomBytes(32).toString("hex");
    this.sessions.set(token, now + DAYS_30);
    return { token };
  }
}
