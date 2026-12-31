import { expect, test } from "vitest";
import { testContract } from "../testing/contract.ts";
import { httpSource } from "../testing/http-source.ts";
import ntopng from "./index.ts";
import { FlowReader, cleanName, device } from "./parse.ts";
import type { Flow } from "./parse.ts";

const T = 1_800_000_000_000;
const flow = (f: Partial<Flow> = {}): Flow => ({
  key: "1234567890", hash_id: "1001", bytes: 1000, first_seen: T / 1000 - 100, last_seen: T / 1000, breakdown: { cli2srv: 10, srv2cli: 90 },
  client: { ip: "10.0.0.5", port: 57800, name: "box" }, server: { ip: "203.0.113.9", port: 443, name: "www.example.com" }, protocol: { l4: "TCP", l7: "TLS.Amazon" }, ...f,
});

test("totals become amounts since the last reading", () => {
  const r = new FlowReader();
  expect(r.read([flow()], "n", T)).toEqual([]);
  expect(r.read([flow({ bytes: 6000 })], "n", T + 5000)).toEqual([{
    fact: "traffic", source: "n", at: T + 5000, id: "1234567890-1001", from: T, to: T + 5000, opener: "a", a: { address: "10.0.0.5", port: 57800 }, b: { address: "203.0.113.9", port: 443 },
    protocol: "TLS.Amazon", transport: "tcp", bytesAB: 500, bytesBA: 4500,
  }]);
  expect(r.read([flow({ bytes: 6000 })], "n", T + 10_000)).toEqual([]);
});

test("a new conversation counts from its start, an old one seen late doesn't", () => {
  const r = new FlowReader();
  r.read([], "n", T);
  const [a, ...rest] = r.read([flow({ first_seen: T / 1000 + 2 }), flow({ hash_id: "2", first_seen: T / 1000 - 900, bytes: 9e9 })], "n", T + 5000);
  expect(a!.bytesAB + a!.bytesBA).toBe(1000);
  expect(rest).toEqual([]);
});

test("what ntopng hasn't recognized yet goes by its port, and is no protocol", () => {
  const l7 = (name: string, port: number, l4 = "TCP", bytes = 2000) => { const r = new FlowReader(); r.read([], "n", T); return r.read([flow({ bytes, first_seen: T / 1000 + 1, hash_id: `${name}${port}${l4}`, server: { ip: "203.0.113.9", port }, protocol: { l4, l7: name } })], "n", T + 5000)[0]!.protocol; };
  expect([l7("TooEarly", 443), l7("TooEarly", 443, "UDP"), l7("Too Early", 2350), l7("Unknown", 22), l7("", 2350), l7("TLS.Amazon", 2350)]).toEqual(["TLS", "QUIC", "Unknown", "SSH", "Unknown", "TLS.Amazon"]);
});

test("an id used again is a new conversation", () => {
  const r = new FlowReader();
  r.read([flow({ bytes: 1e9 })], "n", T);
  expect(r.read([flow({ bytes: 300, first_seen: T / 1000 + 3 })], "n", T + 5000)[0]!.bytesBA).toBe(270);
});

test("traffic without ports has none", () => {
  const r = new FlowReader();
  r.read([], "n", T);
  const [f] = r.read([flow({ first_seen: T / 1000 + 1, client: { ip: "FE80::1", port: 0 }, protocol: { l4: "IPv6-ICMP", l7: "ICMPV6" } })], "n", T + 5000);
  expect(f).toMatchObject({ a: { address: "fe80::1" }, transport: "icmp" });
  expect(f!.a).not.toHaveProperty("port");
});

test("names worth showing", () => {
  expect(["box.example.com", "printer1 series 2 [IPv6] [printer1 series 2 [I…]", "roku tv [IPv6]"].map(cleanName)).toEqual(["box.example.com", "printer1 series 2", "roku tv"]);
  for (const n of ["a-very-long-na…", "!0123456789abcdef-fedcba9876543210", "10.0.0.5", "fe80::1", "", undefined, "AA:BB:CC:DD:EE:FF", "01234567-89ab-4cde-8f01-23456789abcd"]) expect(cleanName(n)).toBeUndefined();
});

const row = (r = {}) => ({
  column_mac: "<A HREF='/lua/mac_details.lua?host=00:00:5E:00:53:0A' title='00:00:5E:00:53:0A'>00:00:5E:00:53:0A</A>", column_manufacturer: "Seiko Epson Corporation [ ET-1 ]",
  column_device_type: 'Printer <i class="fas fa-print fa-lg devtype-icon" aria-hidden="true"></i>', column_name: "epson0a", ...r,
});

test("HTML in the device list is removed", () => {
  expect(device(row(), "n", T)).toEqual({ fact: "host", source: "n", at: T, mac: "00:00:5e:00:53:0a", name: "epson0a", maker: "Seiko Epson Corporation", kind: "printer", why: "ntopng takes it for: Printer" });
  expect(device(row({ column_manufacturer: "n/a", column_device_type: "Unknown ", column_name: "00:00:5E:00:53:0A" }), "n", T)).toEqual({ fact: "host", source: "n", at: T, mac: "00:00:5e:00:53:0a" });
  expect(device({ column_mac: "nonsense" }, "n", T)).toBeUndefined();
});

/** A made-up ntopng whose conversation grows with every request. */
const fake = (how: "good" | "stall" | "html" | "login" | "many" = "good") => {
  let bytes = 0;
  const start = Math.floor(Date.now() / 1000) - 60;
  return httpSource((path, login) => {
    if (how === "stall") return "stall";
    if (how === "html") return "<html>hello</html>";
    if (login !== "viewer:s3cret") return { status: 302, headers: { location: "/lua/login.lua" } };
    if (path.includes("flow/active")) {
      bytes += 1e6;
      if (how === "many") {
        const page = Number(path.match(/currentPage=(\d+)/)![1]), n = page < 3 ? 500 : 100;
        return JSON.stringify({ rsp: { totalRows: 1100, data: Array.from({ length: n }, (_, i) => flow({ hash_id: `${page}-${i}`, bytes })) } });
      }
      return JSON.stringify({ rsp: { totalRows: 1, data: [flow({ bytes, first_seen: start })] } });
    }
    if (path.includes("get_macs")) return JSON.stringify({ data: [row()] });
    if (path.includes("host/active")) return JSON.stringify({ rsp: { data: [{ ip: "10.0.0.5", name: "box" }] } });
    if (path.includes("host/data")) return JSON.stringify({ rsp: { mac: "00:00:5E:00:53:0B" } });
    if (path.includes("interfaces")) return JSON.stringify({ rsp: [{ ifid: 3, ifname: "lan" }] });
    return undefined;
  });
};
const at = (url: string, more = {}) => ({ url, user: "viewer", password: "s3cret", interface: 3, seconds: 1, ...more });

testContract(ntopng, async () => {
  const good = await fake(), html = await fake("html");
  return {
    good: at(good.url),
    bad: [{ settings: at("ftp://x"), field: "url" }, { settings: { ...at(good.url), interface: "lan" }, field: "interface" }, { settings: { ...at(good.url), user: "" }, field: "user" }],
    broken: { refuses: at(good.url, { password: "wrong-s3cret" }), nonsense: at(html.url) },
    secrets: ["s3cret"],
  };
});

test("reads every page, and learns hardware addresses", async () => {
  const s = await fake("many"), stop = new AbortController(), facts: any[] = [];
  const run = ntopng.create(at(s.url), { id: "n", now: Date.now, log: () => {} }).run((f) => { facts.push(...f); if (facts.filter((x) => x.fact === "traffic").length >= 1100) stop.abort(); }, stop.signal);
  await run;
  expect(facts.filter((f) => f.fact === "traffic")).toHaveLength(1100);
  expect(facts).toContainEqual(expect.objectContaining({ fact: "host", address: "10.0.0.5", mac: "00:00:5e:00:53:0b", name: "box" }));
  expect(s.asked.every((a) => a.startsWith("GET "))).toBe(true);
});

test("goes on without the device page", async () => {
  const good = await fake(), logs: string[] = [], facts: any[] = [], stop = AbortSignal.timeout(3200);
  const s = await httpSource((path, login) => { void login; return path.includes("get_macs") ? { status: 404 } : undefined; });
  s.close();
  let bytes = 0;
  const part = await httpSource((path) => (path.includes("get_macs") ? { status: 404 } : path.includes("flow/active") ? JSON.stringify({ rsp: { totalRows: 1, data: [flow({ bytes: (bytes += 1e6), first_seen: Math.floor(Date.now() / 1000) - 60 })] } }) : undefined));
  await ntopng.create(at(part.url), { id: "n", now: Date.now, log: (t) => logs.push(t) }).run((f) => { facts.push(...f); }, stop);
  expect(facts.some((f) => f.fact === "traffic")).toBe(true);
  expect(logs).toHaveLength(1);
  good.close();
});

test("a login inside the address is refused", () => {
  expect(ntopng.settings.safeParse(at("http://viewer:hunter2@example.com")).error!.issues[0]!.path).toEqual(["url"]);
});

test("says what is wrong", async () => {
  const good = await fake(), closed = await fake();
  closed.close();
  const run = (settings: any) => ntopng.setup.test(settings).then((r) => r.text, (e) => e.message);
  expect(await run(at(good.url))).toBe("sees 1 conversations.");
  expect(await run(at(good.url, { password: "x" }))).toMatch(/asks for a login/);
  expect(await run(at(closed.url))).toMatch(/nothing answers at 127/);
});
