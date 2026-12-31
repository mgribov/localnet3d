/** What a conversation is, from its ports, its first bytes and the name of its server. In the words of nDPI, so that captures and ntopng look alike. */
import { nameAt } from "../discover/heard/dns.ts";
import { Cursor, text } from "./packets.ts";

const PORTS = new Map<number, string>(Object.entries({
  20: "FTP_DATA", 21: "FTP_CONTROL", 22: "SSH", 23: "Telnet", 25: "SMTP", 53: "DNS", 67: "DHCP", 68: "DHCP", 69: "TFTP", 80: "HTTP", 88: "Kerberos", 110: "POP3", 123: "NTP", 137: "NetBIOS", 138: "NetBIOS", 139: "NetBIOS", 143: "IMAP", 161: "SNMP", 162: "SNMP",
  389: "LDAP", 443: "TLS", 445: "SMBv23", 465: "SMTPS", 500: "IPSec", 514: "Syslog", 546: "DHCPV6", 547: "DHCPV6", 548: "AFP", 554: "RTSP", 587: "SMTP", 631: "IPP", 636: "LDAP", 853: "DoH_DoT", 873: "RSYNC", 993: "IMAPS", 995: "POPS", 1194: "OpenVPN", 1723: "PPTP", 1883: "MQTT", 1900: "SSDP",
  2049: "NFS", 2055: "NetFlow", 3128: "HTTP_Proxy", 3260: "iSCSI", 3306: "MySQL", 3389: "RDP", 3478: "STUN", 3702: "WSD", 4500: "IPSec", 5060: "SIP", 5353: "MDNS", 5355: "LLMNR", 5432: "PostgreSQL", 5540: "Matter", 5666: "NRPE", 5672: "AMQP", 5900: "VNC", 6379: "Redis", 8080: "HTTP", 8123: "HomeAssistant", 8883: "MQTT",
  9418: "Git", 11211: "Memcached", 11434: "Ollama", 27017: "MongoDB", 51820: "WireGuard",
}).map(([k, v]) => [Number(k), v]));
const OTHER: Record<number, string> = { 1: "ICMP", 2: "IGMP", 41: "IPv6", 47: "GRE", 50: "IPSec", 51: "IPSec", 58: "ICMPV6", 89: "OSPF", 112: "VRRP", 132: "SCTP" };

export function byPorts(transport: number, a: number | undefined, b: number | undefined): string {
  if (OTHER[transport]) return OTHER[transport]!;
  // The lower port is the more likely service, if both are known.
  const name = [a ?? 0, b ?? 0].sort((x, y) => x - y).map((p) => PORTS.get(p)).find((n) => n);
  return name === "TLS" && transport === 17 ? "QUIC" : name ?? "Unknown";
}

const APPS: [RegExp, string][] = ([
  ["YouTube", "googlevideo.com youtube.com ytimg.com youtu.be"], ["NetFlix", "netflix.com nflxvideo.net nflximg.net nflxso.net"], ["Spotify", "spotify.com scdn.co spotifycdn.com"], ["Twitch", "twitch.tv ttvnw.net jtvnw.net"], ["Hulu", "hulu.com hulustream.com"], ["DisneyPlus", "disneyplus.com dssott.com bamgrid.com"], ["AmazonVideo", "aiv-cdn.net primevideo.com pv-cdn.net"],
  ["GMail", "gmail.com mail.google.com"], ["GoogleDrive", "drive.google.com"], ["GoogleMeet", "meet.google.com"], ["Google", "google.com gstatic.com googleapis.com googleusercontent.com gvt1.com gvt2.com ggpht.com google-analytics.com doubleclick.net 1e100.net"],
  ["AppleiCloud", "icloud.com icloud-content.com"], ["ApplePush", "push.apple.com"], ["AppleStore", "itunes.apple.com apps.apple.com"], ["Apple", "apple.com mzstatic.com aaplimg.com apple-dns.net"], ["Teams", "teams.microsoft.com"], ["Outlook", "outlook.com office365.com outlook.office.com"], ["MS_OneDrive", "onedrive.com 1drv.com"], ["WindowsUpdate", "windowsupdate.com update.microsoft.com delivery.mp.microsoft.com"], ["Microsoft", "microsoft.com live.com msftconnecttest.com windows.com office.com azureedge.net msn.com"], ["Xbox", "xboxlive.com xbox.com"],
  ["Playstation", "playstation.net playstation.com sonyentertainmentnetwork.com"], ["Steam", "steampowered.com steamcontent.com steamserver.net steamstatic.com"], ["Roku", "roku.com rokucdn.com"], ["WhatsApp", "whatsapp.net whatsapp.com"], ["Instagram", "instagram.com cdninstagram.com"], ["Facebook", "facebook.com fbcdn.net facebook.net"], ["TikTok", "tiktok.com tiktokcdn.com tiktokv.com ttwstatic.com"], ["Reddit", "reddit.com redd.it redditstatic.com"], ["Twitter", "twitter.com twimg.com x.com"], ["Discord", "discord.com discord.gg discordapp.net discord.media"], ["Slack", "slack.com slack-edge.com"], ["Zoom", "zoom.us"], ["Signal", "signal.org"], ["Telegram", "telegram.org t.me"],
  ["OpenAI", "openai.com chatgpt.com oaiusercontent.com"], ["Anthropic", "anthropic.com claude.ai"], ["Github", "github.com githubusercontent.com githubassets.com"], ["GitLab", "gitlab.com"], ["Dropbox", "dropbox.com dropboxapi.com"], ["AmazonAWS", "amazonaws.com awsstatic.com"], ["AmazonAlexa", "alexa.amazon.com"], ["Amazon", "amazon.com media-amazon.com ssl-images-amazon.com amazon-adsystem.com"], ["Cloudflare", "cloudflare.com cloudflare-dns.com"], ["Tuya", "tuya.com tuyaus.com tuyaeu.com"], ["TPLINK", "tplinkcloud.com tplinknbu.com tp-link.com"], ["Ring", "ring.com"], ["Nest", "nest.com"], ["Wikipedia", "wikipedia.org wikimedia.org"],
] as [string, string][]).map(([app, names]) => [new RegExp(`(^|\\.)(${names.split(" ").map((n) => n.replaceAll(".", "\\.")).join("|")})$`, "i"), app]);
export const appOf = (server: string) => APPS.find(([r]) => r.test(server))?.[1];
/** "TLS" and "YouTube" make "TLS.YouTube". */
export const full = (protocol: string, server: string | undefined) => { const app = server && /^(TLS|QUIC|HTTP|Unknown)$/.test(protocol) ? appOf(server) : undefined; return app ? `${protocol === "Unknown" ? "TLS" : protocol}.${app}` : protocol; };

const HTTP = /^(GET|POST|PUT|HEAD|DELETE|OPTIONS|PATCH|CONNECT) \S{1,2000} HTTP\/1\.[01]\r?\n/;
const NAME = /^(?=.{1,253}$)[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?(\.[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?)+$/i;
const proper = (n: string | undefined) => (n && NAME.test(n) && !/\.\d+$/.test(n) ? n.toLowerCase() : undefined);
/** What the first bytes one side sends say. `line` is a description for the list of packets, never the contents. */
export interface Look { protocol?: string; /** the server's name */ server?: string; line?: string }

export function lookAt(b: Uint8Array): Look {
  if (b.length < 6) return {};
  if (b[0] === 0x16 && b[1] === 3 && b[2]! <= 4) {
    if (b[5] === 1) { const server = proper(serverName(b)); return { protocol: "TLS", ...(server && { server }), line: `TLS client hello${server ? ` for ${server}` : ""}` }; }
    return { protocol: "TLS", line: b[5] === 2 ? "TLS server hello" : "TLS handshake" };
  }
  if (b[0] === 0x17 && b[1] === 3 && b[2]! <= 4) return { protocol: "TLS" };
  if (b[0] === 0x53 && b[1] === 0x53 && b[2] === 0x48 && b[3] === 0x2d) return { protocol: "SSH", line: "SSH greeting" };
  if (b[0]! >= 0x43 && b[0]! <= 0x50) {
    const t = text(b.subarray(0, 2048)), m = t.match(HTTP);
    if (m) { const server = proper(t.match(/\r?\nhost: *([^\s:]{1,253})/i)?.[1]); return { protocol: "HTTP", ...(server && { server }), line: `HTTP ${m[1]}${server ? ` to ${server}` : ""}` }; }
    const a = t.match(/^HTTP\/1\.[01] (\d{3})/);
    if (a) return { protocol: "HTTP", line: `HTTP answer ${a[1]}` };
  }
  return {};
}

/** The name in a TLS client hello. */
function serverName(b: Uint8Array): string | undefined {
  try {
    const c = new Cursor(b, 9);
    c.skip(34);
    c.skip(c.u8());
    c.skip(c.u16());
    c.skip(c.u8());
    const end = Math.min(b.length, c.u16() + c.at);
    while (c.at + 4 <= end) {
      const type = c.u16(), size = c.u16(), next = c.at + size;
      if (type === 0) { c.skip(3); return text(c.take(c.u16())); }
      c.at = next;
    }
  } catch { /* cut short */ }
  return undefined;
}

const TYPES: Record<number, string> = { 1: "A", 2: "NS", 5: "CNAME", 6: "SOA", 12: "PTR", 15: "MX", 16: "TXT", 28: "AAAA", 33: "SRV", 64: "SVCB", 65: "HTTPS" };
const CODES: Record<number, string> = { 2: "failed", 3: "no such name", 5: "refused" };
export function dnsLine(b: Uint8Array): string | undefined {
  try {
    const c = new Cursor(b, 2), flags = c.u16(), questions = c.u16(), answers = c.u16();
    c.skip(4);
    if (!questions) return flags & 0x8000 ? "DNS announcement" : undefined;
    const name = nameAt(c).replace(/[^\x21-\x7e]/g, "?").slice(0, 120), type = c.u16();
    return `DNS ${flags & 0x8000 ? "answer" : "question"}: ${name} ${TYPES[type] ?? `type ${type}`}${flags & 0x8000 ? `, ${CODES[flags & 15] ?? `${answers} found`}` : ""}`;
  } catch { return undefined; }
}
