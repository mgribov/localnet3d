import { describe, expect, test } from "vitest";
import type { Me, People, Person } from "../../engine/src/people.ts";
import { DEMO } from "./settings.ts";
import { ends, follow, up, wait } from "./testing.ts";
import { Together } from "./together.ts";

const at = (x: number, more: Partial<Me> = {}): Me => ({ room: "", name: "anna", state: "here", at: [x, 0, 0], yaw: 0, pitch: 0, far: false, ...more });
const hub = () => { const h = new Together(); ends.push(() => h.end()); return h; };
/** Somebody with a page: what they were told, and what they know by now. */
const visitor = (h: Together, busy = () => false) => {
  const got: People[] = [], know = new Map<number, Person>(), m = h.join((p) => { got.push(p); for (const x of p.people) know.set(x.id, x); for (const id of p.gone) know.delete(id); }, busy);
  return { ...m, got, know, say: (x: unknown) => m.hear(x) };
};

describe("people in the same space", () => {
  test("see each other, and somebody who comes later sees everybody at once", async () => {
    const h = hub(), a = visitor(h), b = visitor(h);
    expect([a.got[0]!.you, b.got[0]!.you]).toEqual([1, 2]);
    a.say({ type: "me", ...at(5) });
    await wait(150);
    expect(b.know.get(1)).toMatchObject({ name: "anna", at: [5, 0, 0] });
    expect(a.know.size).toBe(0); // nobody hears of themselves, nor of somebody who said nothing yet
    expect(visitor(h).got[0]!.people).toMatchObject([{ id: 1, at: [5, 0, 0] }]);
    a.leave(); await wait(150);
    expect(b.know.size).toBe(0);
    expect(visitor(h).got[0]!.you).toBe(1); // the number is free again
  });
  test("many messages become one, and without news nothing is sent", async () => {
    const h = hub(), a = visitor(h), b = visitor(h);
    for (let i = 0; i < 10; i++) a.say(at(i));
    await wait(250);
    expect(b.got.length).toBe(2);
    expect(b.know.get(1)).toMatchObject({ at: [9, 0, 0] });
  });
  test("in another room only the name is told", async () => {
    const h = hub(), a = visitor(h), b = visitor(h), c = visitor(h);
    a.say(at(5, { room: "pcap 1", sel: "10.0.0.5", carry: { host: "10.0.0.5", at: [1, 1, 1] } })); b.say(at(1)); c.say(at(2, { room: "pcap 1" }));
    await wait(150);
    expect(JSON.stringify(b.know.get(1))).toMatch(/"elsewhere":"recording","name":"anna"/);
    expect(JSON.stringify(b.got)).not.toMatch(/10\.0\.0\.5/);
    expect(c.know.get(1)).toMatchObject({ sel: "10.0.0.5", at: [5, 0, 0] });
    expect(c.know.get(2)).toMatchObject({ elsewhere: "live" });
    b.say(at(1, { room: "pcap 1" })); await wait(150);
    expect(b.know.get(1)).toMatchObject({ at: [5, 0, 0] });
  });
  test("odd messages are ignored, and names are made harmless", async () => {
    const h = hub(), a = visitor(h), b = visitor(h);
    for (const x of [null, 5, {}, at(NaN), at(1e9), { ...at(1), more: 1 }, { ...at(1), at: [1, 2] }, { ...at(1), room: "x".repeat(99) }, { ...at(1), carry: { host: 5, at: [1, 1, 1] } }]) expect(() => a.say(x)).not.toThrow();
    await wait(150); expect(b.know.size).toBe(0);
    a.say(at(1, { name: `\u001b[2J\u202e${"long ".repeat(9)}` })); await wait(150);
    expect((b.know.get(1) as Me).name.length).toBeLessThanOrEqual(20); expect((b.know.get(1) as Me).name).not.toMatch(/[\u001b\u202e]/);
    a.say(at(1, { name: "  " })); await wait(150);
    expect((b.know.get(1) as Me).name).toBe("guest 1");
  });
  test("at most 16, a flood is cut, and one who can't keep up gets the present later", async () => {
    const h = hub(); let slow = true;
    const a = visitor(h), b = visitor(h, () => slow), others = Array.from({ length: 14 }, () => visitor(h)), late = visitor(h);
    expect(late.got).toEqual([{ type: "people", people: [], gone: [], full: true }]);
    late.say(at(1)); late.leave();
    for (let i = 0; i < 1000; i++) a.say(at(i));
    await wait(150);
    expect(others[0]!.know.get(1)).toMatchObject({ at: [29, 0, 0] });
    expect(b.know.size).toBe(0); slow = false; await wait(150); expect(b.know.get(1)).toMatchObject({ at: [29, 0, 0] });
  });
  test("over the live connection, only when the settings say so", async () => {
    for (const on of [false, true]) {
      const s = await up(on ? DEMO : DEMO.replace(/page:.*\n/, "")), a = follow(s.live), b = follow(s.live);
      await wait(300);
      a.ws.send(JSON.stringify({ type: "me", ...at(7) })); await wait(300);
      const people = b.got.filter((m: any) => m.type === "people") as any[];
      if (!on) { expect(people).toEqual([]); continue; }
      expect(people[0].you).toBe(2); expect(people.at(-1).people).toMatchObject([{ id: 1, at: [7, 0, 0] }]);
      a.ws.send(JSON.stringify({ type: "me", ...at(8), name: "x".repeat(3000) })); await wait(200);
      expect(b.got.filter((m: any) => m.type === "people").length).toBe(people.length);
      a.ws.terminate(); await wait(300);
      expect((b.got.filter((m: any) => m.type === "people") as any[]).at(-1).gone).toEqual([1]);
    }
  });
});
