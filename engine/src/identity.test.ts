import { describe, expect, test } from "vitest";
import { Engine } from "./engine.ts";
import { HostBook } from "./identity.ts";
import { MAC, T, engine, flow, host, hostBy, options, say } from "./testing.ts";

const DAY = 86_400_000;
const hosts = (e: Engine) => Object.values(e.picture().hosts);

describe("which addresses are one host", () => {
  test("IPv4 and IPv6 with one hardware address", () => {
    const e = engine();
    say(e, T, host({ address: "192.168.7.5", mac: MAC.a }), host({ address: "fe80::5", mac: MAC.a }), host({ address: "2001:db8::5", mac: MAC.a }));
    expect(hosts(e)).toHaveLength(1);
    expect(hosts(e)[0]!.addresses).toEqual(["192.168.7.5", "2001:db8::5", "fe80::5"]);
  });

  test("an address that moves to another device", () => {
    const e = engine();
    say(e, T, host({ address: "192.168.7.5", mac: MAC.a, name: "old" }));
    const id = hostBy(e, "192.168.7.5")!.id;
    say(e, T, host({ address: "192.168.7.5", mac: MAC.b }));
    expect(hosts(e)).toHaveLength(2);
    expect(hostBy(e, "192.168.7.5")!.id).not.toBe(id);
    expect(e.picture().hosts[id]).toMatchObject({ addresses: [], macs: [MAC.a], label: "old" });
  });

  test("distant addresses behind the router's hardware address stay apart", () => {
    const e = engine();
    say(e, T, host({ address: "192.168.7.1", mac: MAC.router, kind: "router" }), host({ address: "10.77.0.10", mac: MAC.router }),
      host({ address: "203.0.113.7", mac: MAC.router }), host({ address: "2001:db8:9::1", mac: MAC.router }));
    expect(hosts(e)).toHaveLength(4);
  });

  test("a hardware address learned later keeps the host", () => {
    const e = engine();
    say(e, T, flow("192.168.7.5:4000", "192.168.7.6:443"));
    const id = hostBy(e, "192.168.7.5")!.id;
    say(e, T, host({ address: "192.168.7.5", mac: MAC.a }));
    expect(hostBy(e, "192.168.7.5")).toMatchObject({ id, macs: [MAC.a] });
  });

  test("a hardware address already known joins the two, with their traffic", () => {
    const e = engine();
    say(e, T, host({ mac: MAC.a, name: "printer" }), flow("192.168.7.5:4000", "192.168.7.6:443"));
    say(e, T, host({ address: "192.168.7.5", mac: MAC.a }));
    expect(hosts(e)).toHaveLength(2);
    const h = hostBy(e, "192.168.7.5")!;
    expect(h.label).toBe("printer");
    expect(Object.values(e.picture().tunnels).map((t) => [t.a, t.b])).toEqual([[h.id, hostBy(e, "192.168.7.6")!.id].sort()]);
  });

  test("broadcast, multicast and nothing are not hosts", () => {
    const e = engine();
    for (const a of ["255.255.255.255", "192.168.7.255", "224.0.0.251", "239.255.255.250", "0.0.0.0", "ff02::fb", "::"]) say(e, T, host({ address: a }));
    say(e, T, host({ mac: "ff:ff:ff:ff:ff:ff" }), host({ mac: "01:00:5e:00:00:fb" }), host({ mac: "33:33:00:00:00:fb" }));
    expect(hosts(e)).toEqual([]);
  });
});

describe("names, groups and kinds", () => {
  test("the first input in the settings names a host, and a name from the settings wins", () => {
    const e = engine({ hosts: [{ match: MAC.b, name: "my box" }] });
    say(e, T, host({ source: "other", address: "192.168.7.5", name: "second" }), host({ address: "192.168.7.5", name: "first" }), host({ address: "192.168.7.6", mac: MAC.b, name: "x" }));
    expect(hostBy(e, "192.168.7.5")).toMatchObject({ label: "first", names: ["first", "second"] });
    expect(hostBy(e, "192.168.7.6")!.label).toBe("my box");
  });

  test("a local host is shown without its domain, an internet host with it", () => {
    const e = engine();
    say(e, T, host({ address: "192.168.7.5", name: "box.home.example.com" }), host({ address: "203.0.113.7", name: "www.example.com" }), host({ address: "192.168.7.6", name: "Mac mini 2.4" }));
    expect(["192.168.7.5", "203.0.113.7", "192.168.7.6"].map((a) => hostBy(e, a)!.label)).toEqual(["box", "www.example.com", "Mac mini 2.4"]);
    expect(hostBy(e, "192.168.7.5")!.names).toEqual(["box.home.example.com"]);
  });

  test("a host without a name shows its address", () => {
    const e = engine();
    say(e, T, host({ address: "fe80::5", mac: MAC.a }), host({ address: "192.168.7.5", mac: MAC.a }));
    expect(hosts(e)[0]!.label).toBe("192.168.7.5");
  });

  test("groups follow the ranges, then private ranges, else the internet", () => {
    const e = engine();
    say(e, T, ...["192.168.7.5", "10.77.0.10", "172.16.9.9", "203.0.113.7", "fd00::1"].map((address) => host({ address })));
    expect(["192.168.7.5", "10.77.0.10", "172.16.9.9", "203.0.113.7", "fd00::1"].map((a) => hostBy(e, a)!.group)).toEqual(["LAN", "DMZ", "Other local", "Internet", "Other local"]);
  });

  test("a host known only by its hardware address is in the first direct group", () => {
    const e = engine();
    say(e, T, host({ mac: MAC.a }));
    expect(hosts(e)[0]).toMatchObject({ group: "LAN", label: MAC.a });
  });

  test("kinds: settings, then inputs, then the maker, then the group", () => {
    const e = engine({ hosts: [{ match: "192.168.7.5", kind: "server" }] });
    say(e, T, host({ address: "192.168.7.5", kind: "phone" }), host({ address: "192.168.7.6", kind: "phone", maker: "Epson" }), host({ address: "192.168.7.7", maker: "Seiko Epson" }),
      host({ address: "203.0.113.7" }), host({ address: "192.168.7.8" }));
    expect([5, 6, 7, 8].map((n) => hostBy(e, `192.168.7.${n}`)!.kind)).toEqual(["server", "phone", "printer", "unknown"]);
    expect(hostBy(e, "203.0.113.7")!.kind).toBe("internet");
  });

  test("private hosts have a neutral label, and keep their number", () => {
    const e = engine({ hosts: [{ match: MAC.a, private: true, kind: "phone" }, { match: MAC.b, private: true, kind: "phone" }, { match: MAC.c, private: true, kind: "computer" }] });
    say(e, T, host({ address: "192.168.7.5", mac: MAC.a, name: "anna-iphone" }), host({ address: "192.168.7.6", mac: MAC.b }), host({ address: "192.168.7.7", mac: MAC.c }));
    expect([5, 6, 7].map((n) => hostBy(e, `192.168.7.${n}`)!.label)).toEqual(["phone 1", "phone 2", "computer 1"]);
    expect(hostBy(e, "192.168.7.5")).toMatchObject({ private: true, names: ["anna-iphone"] });
    const again = new Engine({ ...options({ hosts: [{ match: MAC.b, private: true, kind: "phone" }] }), known: e.known() });
    expect(hostBy(again, "192.168.7.6")!.label).toBe("phone 2");
  });
});

describe("addresses that come and go", () => {
  const HOUR = 3_600_000;
  test("a device without a name is shown with its present address", () => {
    const e = engine();
    say(e, T, host({ address: "192.168.7.20", mac: MAC.a }));
    say(e, T + HOUR, host({ at: T + HOUR, address: "192.168.7.90", mac: MAC.a }));
    expect(hosts(e)[0]!.label).toBe("192.168.7.90");
    e.tick(T + 2 * DAY);
    say(e, T + 2 * DAY, host({ at: T + 2 * DAY, address: "192.168.7.90", mac: MAC.a }));
    e.tick(T + 2 * DAY);
    expect(hosts(e)[0]!.addresses).toEqual(["192.168.7.90"]);
  });
  test("private IPv6 addresses don't pile up", () => {
    const e = engine();
    for (let d = 0; d < 60; d++) { const at = T + d * DAY; say(e, at, host({ at, address: "192.168.7.20", mac: MAC.a }), host({ at, address: `2001:db8::${(d + 1).toString(16)}`, mac: MAC.a })); e.tick(at); }
    expect(hosts(e)[0]!.addresses.length).toBeLessThan(5);
  });
  test("a known hardware address joins a host in a distant network", () => {
    const e = engine();
    say(e, T, host({ mac: MAC.a }), host({ source: "other", address: "10.77.0.10", mac: MAC.a, sure: true }));
    expect(hosts(e)).toHaveLength(1);
    expect(hosts(e)[0]!.group).toBe("DMZ");
  });
});

describe("privacy", () => {
  test("a name is hidden however it is written", () => {
    const e = engine({ hosts: [{ match: "anna-iphone", private: true, kind: "phone" }] });
    say(e, T, host({ address: "192.168.7.5", name: "Anna-iPhone.home.example.com" }));
    expect(hostBy(e, "192.168.7.5")).toMatchObject({ label: "phone 1", private: true });
  });
  test("a device hidden by its address stays hidden with another one, also after a restart", () => {
    const own = [{ match: "192.168.7.5", private: true, kind: "phone" as const }], e = engine({ hosts: own });
    say(e, T, host({ address: "192.168.7.5", mac: MAC.a, name: "anna" }));
    hosts(e);
    say(e, T, host({ address: "192.168.7.99", mac: MAC.a, name: "anna" }), host({ address: "192.168.7.5", mac: MAC.b, name: "tv" }));
    expect(hostBy(e, "192.168.7.99")!.private).toBe(true);
    const again = new Engine({ ...options({ hosts: own }), known: JSON.parse(JSON.stringify(e.known())) });
    expect(hostBy(again, "192.168.7.99")!.private).toBe(true);
    const shown = new Engine({ ...options(), known: e.known() });
    expect(hostBy(shown, "192.168.7.99")!.private).toBe(false);
  });
});

describe("coming and going", () => {
  test("a silent local host fades after a day and goes after 30", () => {
    const e = engine();
    say(e, T, host({ address: "192.168.7.5" }));
    e.tick(T + DAY - 1);
    expect(hosts(e)[0]!.faded).toBe(false);
    e.tick(T + DAY + 1);
    expect(hosts(e)[0]!.faded).toBe(true);
    e.tick(T + 30 * DAY + 1);
    expect(hosts(e)).toEqual([]);
  });

  test("an internet host goes after 10 minutes, unless something watches it", () => {
    const e = engine();
    say(e, T, host({ address: "203.0.113.7" }), host({ address: "203.0.113.8" }), { fact: "health", source: "health", at: T, host: "203.0.113.8", state: "ok", text: "", since: T });
    e.tick(T + 600_001);
    expect(hosts(e).map((h) => h.addresses[0])).toEqual(["203.0.113.8"]);
  });

  test("ids survive a restart", () => {
    const e = engine();
    say(e, T, flow("192.168.7.5:4000", "192.168.7.6:443"));
    say(e, T, host({ address: "192.168.7.5", mac: MAC.a }));
    const id = hostBy(e, "192.168.7.5")!.id;
    const again = new Engine({ ...options(), known: JSON.parse(JSON.stringify(e.known())) });
    say(again, T, host({ address: "192.168.7.99", mac: MAC.a }));
    expect(hostBy(again, "192.168.7.99")!.id).toBe(id);
  });
});

test("every setting for a host counts, the first one first", () => {
  const book = new HostBook([{ name: "LAN", ranges: ["10.0.0.0/24"], direct: true }], [{ match: "10.0.0.1", kind: "router" }, { match: "gw", name: "My gateway", link: 1e9, kind: "server" }], ["a"]);
  const e = book.see("10.0.0.1", undefined, 1, "a")!;
  e.names.set("a", "gw.home.example.com");
  expect(book.setting(e)).toMatchObject({ kind: "router", name: "My gateway", link: 1e9 });
});

test("shapes: of the kind, changed for a kind, and changed for one host", () => {
  const e = new Engine(options({ shapes: { server: "cone" }, hosts: [{ match: "192.168.7.6", shape: "sphere" }, { match: "192.168.7.7", kind: "web" }] }));
  say(e, T, host({ address: "192.168.7.5", kind: "server" }), host({ address: "192.168.7.6", kind: "server" }), host({ address: "192.168.7.7" }), host({ address: "192.168.7.8" }));
  expect(["5", "6", "7", "8"].map((n) => hostBy(e, `192.168.7.${n}`)!.shape)).toEqual(["cone", "sphere", "diamond", "pyramid"]);
  expect(e.shapes.server).toBe("cone");
});

test("owners of internet hosts, and the check that is the connection itself", () => {
  const e = new Engine(options({ owner: (a) => (a === "203.0.113.7" ? "Cloudflare" : undefined), hosts: [{ match: "203.0.113.9", gate: true }] })), check = (address: string, name: string) => ({ fact: "health" as const, source: "health", at: T, host: address, name, state: "ok" as const, text: "", since: T });
  say(e, T, flow("192.168.7.5:1", "203.0.113.7:443"), check("203.0.113.8", "internet"), check("203.0.113.9", "line"), check("192.168.7.6", "internet"));
  const by = (a: string) => hostBy(e, a)!;
  expect([by("203.0.113.7").owner, by("192.168.7.5").owner, by("203.0.113.9").gate, by("203.0.113.8").gate, by("192.168.7.6").gate]).toEqual(["Cloudflare", undefined, true, undefined, undefined]);
  const usual = new Engine(options());
  say(usual, T, check("203.0.113.8", "internet"), check("192.168.7.6", "wan"));
  expect([hostBy(usual, "203.0.113.8")!.gate, hostBy(usual, "192.168.7.6")!.gate]).toEqual([true, undefined]);
});

test("a device with several network ports is one host", () => {
  const T = 1_800_000_000_000, A = "00:00:5e:00:53:20", B = "00:00:5e:00:53:21", make = (hosts: any[] = [], known: any[] = []) => new Engine({ inputs: [{ id: "x", title: "X", staleAfter: 1e9 }], groups: [{ name: "LAN", ranges: ["10.0.0.0/24"], direct: true }], hosts, known }), at = (more: object): any => ({ fact: "host", source: "x", at: T, sure: true, ...more });
  const list = (e: Engine) => Object.values(e.picture().hosts).map((h) => [h.label, h.addresses, [...h.macs].sort()]);
  const e = make(); e.apply([at({ mac: B }), at({ mac: A, address: "10.0.0.2", name: "ap" }), at({ mac: A, also: [B] })], T);
  expect(list(e)).toEqual([["ap", ["10.0.0.2"], [A, B]]]);
  e.apply([at({ mac: B })], T + 1); expect(list(e)).toHaveLength(1);
  expect(list(make([], JSON.parse(JSON.stringify(e.known()))))).toHaveLength(1);
  const two = make(); two.apply([at({ mac: B, address: "10.0.0.3" }), at({ mac: A, address: "10.0.0.2", also: [B] })], T); expect(list(two)).toHaveLength(2); // with an address of its own, it is another one
  const said = make([{ match: "10.5.0.9", name: "cloud", also: [B] }]); said.apply([at({ mac: B }), { fact: "health", source: "x", at: T, host: "10.5.0.9", state: "ok", text: "", since: T } as any], T); said.tick(T + 1);
  expect(list(said)).toEqual([["cloud", ["10.5.0.9"], [B]]]);
});
