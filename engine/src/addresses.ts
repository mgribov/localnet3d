/** Plain arithmetic on IP and hardware addresses. */

export const isV6 = (a: string) => a.includes(":");

/** An address as a number, or undefined if it isn't one. */
export function toNumber(address: string): bigint | undefined {
  if (!isV6(address)) {
    const p = address.split(".").map(Number);
    return p.length === 4 && p.every((x) => x >= 0 && x <= 255) ? BigInt(((p[0]! * 256 + p[1]!) * 256 + p[2]!) * 256 + p[3]!) : undefined;
  }
  const v4 = address.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) {
    const n = Number(toNumber(v4[2]!));
    address = `${v4[1]}${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const [head, tail, more] = address.split("::");
  if (more !== undefined) return undefined;
  const h = head ? head.split(":") : [], t = tail ? tail.split(":") : [];
  const gap = 8 - h.length - t.length;
  if (tail === undefined ? gap !== 0 : gap < 0) return undefined;
  const parts = [...h, ...Array(gap).fill("0"), ...t];
  if (!parts.every((x) => /^[0-9a-f]{1,4}$/.test(x))) return undefined;
  return parts.reduce((n, x) => (n << 16n) | BigInt(parseInt(x, 16)), 0n);
}

export interface Range { v6: boolean; first: bigint; last: bigint; bits: number }

export function toRange(text: string): Range | undefined {
  const [address, length] = text.split("/"), v6 = isV6(address!), size = v6 ? 128 : 32;
  const n = toNumber(address!.toLowerCase()), bits = length === undefined ? size : /^\d+$/.test(length) ? Number(length) : -1;
  if (n === undefined || !Number.isInteger(bits) || bits < 0 || bits > size) return undefined;
  const span = 1n << BigInt(size - bits), first = (n / span) * span;
  return { v6, first, last: first + span - 1n, bits };
}

export function inRange(address: string, r: Range): boolean {
  if (isV6(address) !== r.v6) return false;
  const n = toNumber(address);
  return n !== undefined && n >= r.first && n <= r.last;
}

const some = (texts: string[]) => { const rs = texts.map((t) => toRange(t)!); return (a: string) => rs.some((r) => inRange(a, r)); };
export const isPrivate = some(["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "169.254.0.0/16", "127.0.0.0/8", "100.64.0.0/10", "fc00::/7", "fe80::/10", "::1/128"]);
export const isLinkLocal = some(["fe80::/10", "169.254.0.0/16"]);
const notOne = some(["0.0.0.0/8", "224.0.0.0/3", "ff00::/8", "::/128"]);

/** False for multicast, broadcast and empty addresses. */
export function isOneHost(address: string, ranges: Range[]): boolean {
  const n = toNumber(address);
  if (n === undefined || notOne(address)) return false;
  if (isV6(address)) return true;
  const own = ranges.find((r) => inRange(address, r));
  return own ? own.bits >= 31 || (n !== own.last && n !== own.first) : !(isPrivate(address) && address.endsWith(".255"));
}

/** False for broadcast and multicast hardware addresses. */
export const isOneMac = (mac: string) => (parseInt(mac.slice(0, 2), 16) & 1) === 0 && mac !== "00:00:00:00:00:00";
/** Phones make up such addresses for privacy. */
export const isMadeUp = (mac: string) => (parseInt(mac.slice(0, 2), 16) & 2) !== 0;

/** IPv4 first, then IPv6 by reach, for the address to show. */
export function sortAddresses(list: Iterable<string>): string[] {
  const rank = (a: string) => (isV6(a) ? (isLinkLocal(a) ? 2 : 1) : isLinkLocal(a) ? 1.5 : 0);
  return [...list].sort((a, b) => rank(a) - rank(b) || Number((toNumber(a) ?? 0n) - (toNumber(b) ?? 0n)) || a.localeCompare(b));
}
