/** Texts come from strangers: device names, web pages, error messages. */

/** For the terminal: no control characters, which could move the cursor or hide text. Line breaks stay. */
export const printable = (t: string) => t.replace(/[^\P{C}\n\t]/gu, "");

/** Printable, one line, not too long. */
export function clean(raw: string | undefined, most = 63): string | undefined {
  const t = raw?.normalize().replace(/[\p{C}\p{Zl}\p{Zp}]/gu, "").replace(/\s+/g, " ").trim();
  return t ? [...t].slice(0, most).join("") : undefined;
}
