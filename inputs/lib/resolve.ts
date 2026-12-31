import { lookup } from "node:dns/promises";
import { toNumber } from "../../engine/src/addresses.ts";

/** An address as it is, or that of a name. Undefined if the name isn't known. */
export async function toAddress(text: string): Promise<string | undefined> {
  if (toNumber(text.toLowerCase()) !== undefined) return text.toLowerCase();
  return lookup(text).then((r) => r.address.toLowerCase(), () => undefined);
}
