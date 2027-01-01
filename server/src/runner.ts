/** Runs the inputs and the engine, and keeps the latest scene. */
import { Engine } from "../../engine/src/engine.ts";
import { fact } from "../../engine/src/facts.ts";
import type { Fact } from "../../engine/src/facts.ts";
import type { Input } from "../../engine/src/input.ts";
import { sleep } from "../../engine/src/input.ts";
import { BEYOND, MOVED, OWNER, TYPE, bounded, discsOf, place } from "../../engine/src/layout.ts";
import type { Place, Places } from "../../engine/src/layout.ts";
import { INTERNET } from "../../engine/src/identity.ts";
import { GATE, detailOf } from "../../engine/src/lines.ts";
import type { LineDetail } from "../../engine/src/lines.ts";
import type { Scene } from "../../engine/src/scene.ts";
import { Discreet } from "../../engine/src/discreet.ts";
import { sorted } from "../../engine/src/trouble.ts";
import { Watcher } from "../../engine/src/watch.ts";
import type { Happening } from "../../engine/src/watch.ts";
import type { Trouble } from "../../engine/src/picture.ts";
import type { InputSetting, Settings } from "./settings.ts";
import type { Store } from "./store.ts";
import { Visitors } from "./visitors.ts";

/** While a new network is being discovered, hosts may still be arranged anew this often. */
const TIDY = 10_000, MOST_MOVED = 2000;
const FIRST_WAIT = 5000, LONGEST_WAIT = 300_000;

/** A text without the passwords of an input, wherever they came from. */
export function hush(i: InputSetting, text: string): string {
  const own = i.settings as Record<string, unknown>;
  for (const k of i.module.secrets) { const v = own[k]; if (typeof v === "string" && v.length > 2) for (const form of [v, encodeURIComponent(v)]) text = text.replaceAll(form, "***"); }
  return text;
}

export class Runner {
  readonly engine: Engine;
  private inputs = new Map<string, Input>();
  private stop = new AbortController();
  private places: Places;
  private settings: Settings;
  private store: Store;
  private log: (text: string) => void;
  readonly owner: (address: string) => string | undefined;
  /** id -> since when a host with a place isn't there */
  private gone = new Map<string, number>();
  private warned = new Set<string>();
  readonly counts = new Map<string, number>();
  readonly watcher: Watcher;
  /** those who look at the page, whose addresses are nobody's business */
  readonly visitors: Visitors;
  private unsaved: { since: number; text: string } | undefined;
  /** what happened in the last 7 days, oldest first. Numbers only grow. */
  events: { n: number; event: Happening }[] = [];
  private numbered = 0;
  /** as long as a network is new, nobody knows yet where things are, and so the arrangement follows what is found */
  private settling: { left: number; until?: number; look: string; at: number } | undefined;

  constructor(settings: Settings, store: Store, log: (text: string) => void = console.log, owner: (address: string) => string | undefined = () => undefined, /** ms in which a new network is arranged anew as it is found */ settle = 0) {
    this.owner = owner;
    this.settings = settings;
    this.store = store;
    this.log = log;
    this.places = store.places();
    this.visitors = new Visitors(settings.groups.flatMap((g) => g.ranges), settings.page.port);
    if (settle && !discsOf(this.places).length) this.settling = { left: settle, look: "", at: 0 };
    const known = store.hosts(), events = store.events();
    for (const event of events) this.events.push({ n: ++this.numbered, event });
    this.watcher = new Watcher(store.learned(), events, settings.limits, known.filter((k) => k.macs.length));
    this.engine = new Engine({ inputs: settings.inputs.map((i) => ({ id: i.id, title: i.title, staleAfter: i.module.staleAfter, ...(i.module.limits && { limits: i.module.limits.text }) })), groups: settings.groups, hosts: settings.hosts, ...(settings.shapes && { shapes: settings.shapes }), known, owner });
    // Somebody may have become private since the texts were written.
    const discreet = new Discreet();
    discreet.add(Object.values(this.engine.picture().hosts));
    for (const e of this.events) e.event = { ...e.event, text: discreet.text(e.event.text) };
    this.engine.onJoin = (from, to) => {
      this.watcher.join(from, to);
      const by = this.places[MOVED + from]; // moved by hand, it stays there under its new id
      if (by) { delete this.places[MOVED + from]; this.places[MOVED + to] ??= by; }
    };
  }

  start(): void {
    for (const i of this.settings.inputs) void this.keep(i);
    void (async () => {
      let saved = Date.now(), watched = 0;
      while (!this.stop.signal.aborted) {
        await sleep(1000, this.stop.signal);
        this.engine.tick(Date.now());
        if (Date.now() - watched >= 5000) { watched = Date.now(); this.watch(watched); }
        if (Date.now() - saved > 30_000) { saved = Date.now(); this.save(); }
      }
    })().catch((e) => this.log(`engine: ${(e as Error).stack}`));
  }

  /** Runs one input for good. When it fails, it starts again after a pause that grows while it keeps failing. */
  private async keep(i: InputSetting): Promise<void> {
    let wait = FIRST_WAIT;
    while (!this.stop.signal.aborted) {
      const began = Date.now();
      try {
        const input = i.module.create(i.settings, { id: i.id, now: Date.now, log: (t) => this.log(`${i.id}: ${hush(i, t)}`) });
        this.inputs.set(i.id, input);
        await input.run((facts) => this.take(i.id, facts), this.stop.signal);
        if (this.stop.signal.aborted) return;
        throw new Error("ended by itself");
      } catch (e) {
        if (this.stop.signal.aborted) return;
        const reason = hush(i, (e as Error).message);
        if (Date.now() - began > 60_000) wait = FIRST_WAIT;
        this.engine.failed(i.id, reason, Date.now());
        this.log(`${i.id}: ${reason}. Trying again in ${wait / 1000} seconds.`);
        await sleep(wait, this.stop.signal);
        wait = Math.min(wait * 2, LONGEST_WAIT);
      }
    }
  }

  /** Facts from an input. One that isn't as promised is dropped, because a single NaN would spoil every sum after it. */
  take(id: string, facts: Fact[]): void {
    const now = Date.now(), good = facts.filter((f) => f.source === id && fact.safeParse(f).success);
    if (good.length < facts.length && !this.warned.has(id)) {
      this.warned.add(id);
      const bad = facts.find((f) => !good.includes(f))!, why = fact.safeParse(bad).error?.issues[0];
      this.log(`${id}: leaving out facts that aren't valid, such as ${bad.fact}: ${why ? `${why.path.join(".")} ${why.message}` : "wrong source"}`);
    }
    this.engine.heard(id, now);
    this.engine.apply(good.filter((f) => this.visitors.allows(f, now)), now);
    this.counts.set(id, (this.counts.get(id) ?? 0) + good.length);
  }

  /** Looks for what is unusual, and writes down what happened. */
  watch(now: number): void {
    if (now < 1.7e12) return; // a small computer without a clock of its own hasn't been told the time yet
    for (const event of this.watcher.step(now, this.engine.picture(), this.engine.minutes(), { seen: (a) => this.engine.seenAt(a), whole: this.engine.wholeTraffic })) this.events.push({ n: ++this.numbered, event });
    // What is still going on stays, however old. Without its beginning it would begin again after a restart.
    const last = new Map(this.events.map((e) => [e.event.key, e.n]));
    this.events = this.events.filter((e, i) => (e.event.at > now - 7 * 86_400_000 && i >= this.events.length - 5000) || (!e.event.over && last.get(e.event.key) === e.n && this.watcher.isOpen(e.event.key)));
  }
  /** Somebody knows this device. It only changes the own list. */
  know(id: string): void { const { hosts } = this.engine.picture(), h = Object.hasOwn(hosts, id) ? hosts[id] : undefined; if (h && this.watcher.know(h)) this.save(); }

  /** Trouble of localnet3d itself. */
  private own(): Trouble[] { const t = this.store.trouble ? { since: 0, text: this.store.trouble } : this.unsaved; return t ? [{ id: "own disk", type: "warning", text: t.text, since: t.since }] : []; }

  /** Internet hosts that belong to visitors. They may have been known before they opened the page. */
  private hidden(hosts: Scene["hosts"]): Set<string> { return new Set(Object.values(hosts).filter((h) => h.group === INTERNET && h.state === "unwatched" && h.addresses.some((a) => this.visitors.hides(a))).map((h) => h.id)); }
  /** Whether an event is about one of them. */
  tells(e: Happening): boolean { const ends = [e.host, ...(e.line?.split("|") ?? [])]; return !ends.some((x) => this.visitors.hides(x)); }

  scene(): Scene {
    const all = this.engine.picture(), hidden = this.hidden(all.hosts), none = !hidden.size, picture = none ? all : { ...all, hosts: Object.fromEntries(Object.entries(all.hosts).filter(([id]) => !hidden.has(id))), tunnels: Object.fromEntries(Object.entries(all.tunnels).filter(([, t]) => !hidden.has(t.a) && !hidden.has(t.b))), troubles: all.troubles.filter((t) => !t.host || !hidden.has(t.host)) }, shown = Object.values(picture.hosts).map((h) => ({ id: h.id, group: h.group, kind: h.kind, shape: h.shape, ...(h.owner && { owner: h.owner }), ...(h.state !== "unwatched" && !h.gate && { watched: true }) })), groups = this.settings.groups.map((g) => g.name);
    const now = Date.now();
    this.settle(shown, now);
    const here = place(shown, this.places, groups);
    // Whoever is gone for a moment finds the old place again, such as everybody after a restart.
    for (const id of Object.keys(this.places)) if (!here[id] && !id.startsWith("@")) { const since = this.gone.get(id) ?? now; if (now - since < 600_000) { this.gone.set(id, since); here[id] = this.places[id]!; } else this.gone.delete(id); }
    for (const id of this.gone.keys()) if (picture.hosts[id]) this.gone.delete(id);
    this.places = here;
    const layers = picture.layers.map((l) => { const i = this.inputs.get(l.source); if (!i?.sees) return l; const { limits: _, ...rest } = l, now = i.sees(); return { ...rest, ...(now && { limits: now }) }; });
    return { ...picture, layers, troubles: sorted([...picture.troubles, ...this.watcher.troubles().filter((t) => none || !((t.host && hidden.has(t.host)) || t.line?.split("|").some((x) => hidden.has(x)))), ...this.own()]), places: Object.fromEntries(Object.entries(here).filter(([id]) => picture.hosts[id] || id.startsWith(OWNER) || id.startsWith(TYPE) || (id.startsWith(MOVED) && picture.hosts[id.slice(MOVED.length)]))), groups, shapes: this.engine.shapes };
  }

  /** On a new network, puts the local hosts in order again after others were found or turned out to be something else. */
  private settle(hosts: { id: string; group: string; shape: string }[], now: number): void {
    const s = this.settling, local = s && hosts.filter((h) => h.group !== INTERNET);
    if (!s || !local!.length) return;
    s.until ??= now + s.left;
    const look = local!.map((h) => `${h.id} ${h.shape} ${h.group}`).sort().join();
    if (look !== s.look && now - s.at >= TIDY) {
      s.look = look; s.at = now;
      this.places = Object.fromEntries(Object.entries(this.places).filter(([id, p]) => id.startsWith(MOVED) || id.startsWith(OWNER) || p[2] > BEYOND));
    }
    if (now > s.until) this.settling = undefined;
  }
  /** Somebody moved a host by hand. It only changes the picture. */
  move(id: string, to: unknown): void {
    const { hosts } = this.engine.picture(), h = Object.hasOwn(hosts, id) ? hosts[id] : undefined;
    if (!h || h.gate || !Array.isArray(to) || to.length !== 3 || !to.every(Number.isFinite)) return;
    if (!this.places[MOVED + id] && Object.keys(this.places).filter((k) => k.startsWith(MOVED)).length >= MOST_MOVED) return;
    this.places = { ...this.places, [MOVED + id]: bounded(to as Place, h.group === INTERNET) };
    this.save();
  }
  /** Back to the usual arrangement, for everybody. */
  arrange(): void { this.places = {}; this.gone.clear(); this.scene(); this.save(); }

  /** Without what is heard over Bluetooth: it is mostly about neighbors, and about who is at home. */
  static indoors(s: Scene): Scene { return !s.ears.length && !Object.keys(s.nearby).length ? s : { ...s, ears: [], nearby: {}, layers: s.layers, hosts: Object.fromEntries(Object.entries(s.hosts).map(([id, h]) => { const rest = h.about?.filter((a) => !a.air); if (!h.about || rest!.length === h.about.length) return [id, h]; const { about: _, ...own } = h; return [id, rest!.length ? { ...own, about: rest! } : own]; })) }; }

  /** Lets the internet hosts choose their places again, once it is known who owns them. */
  regroup(): void { this.places = Object.fromEntries(Object.entries(this.places).filter(([id, p]) => p[2] < BEYOND || id.startsWith(MOVED))); }

  /** `scene` is one that was made a moment ago, because making it is the expensive part. */
  detail(line: string, scene: Scene): LineDetail | undefined { return detailOf(line, scene, (id) => this.engine.detail(id), this.engine.past()); }

  /** Pages of the sources about a host, or about a line between two. */
  links(id: string): { title: string; url: string }[] {
    const addresses = (h: string) => { const e = this.engine.book.entries.get(h); return e ? [...e.addresses.keys()] : []; };
    const cut = id.indexOf("|"), out: { title: string; url: string }[] = [], ends = cut < 0 ? [id, undefined] : [id.slice(0, cut), id.slice(cut + 1)], [a, b] = ends[0] === GATE ? [ends[1]!, GATE] : [ends[0]!, ends[1]];
    for (const i of this.settings.inputs) {
      const link = this.inputs.get(i.id)?.link?.bind(this.inputs.get(i.id));
      if (!link || !this.engine.book.entries.get(a)?.sources.has(i.id)) continue;
      const others: (string | undefined)[] = b && b !== GATE ? addresses(b) : [undefined];
      const url = addresses(a).flatMap((x) => (b === undefined ? [link({ host: x })] : others.map((y) => link({ a: x, ...(y && { b: y }) })))).find((u) => u);
      if (url) out.push({ title: i.title, url });
    }
    return out;
  }

  /** What a page needs to play a capture as if it were here: who is who, and where. No settings of sources. */
  profile() { return { inputs: this.settings.inputs.map((i) => i.id), groups: this.settings.groups, hosts: this.settings.hosts, shapes: this.engine.shapes, known: this.engine.known().filter((k) => !this.visitors.hides(k.id)).map(({ aliases: _, ...k }) => k), places: Object.fromEntries(Object.entries(this.places).filter(([id]) => !this.visitors.hides(id.startsWith(MOVED) ? id.slice(MOVED.length) : id))), ...(this.settings.page.together && { together: true }), usual: this.watcher.usual(), ...this.watcher.strange(), limits: this.settings.limits }; }

  control(name: string, on: boolean): boolean { return [...this.inputs.values()].map((i) => i.control?.(name, on) ?? false).some((x) => x); }
  save(): void {
    try { this.store.save(this.engine.known(), this.places, this.watcher.saved(), this.events.map(({ event }) => ({ id: `${String(event.at).padStart(15, "0")} ${event.key}${event.over ? " over" : ""}`, event }))); this.unsaved = undefined; } catch (e) {
      if (!this.unsaved) this.log(`can't save: ${(e as Error).message}`);
      this.unsaved ??= { since: Date.now(), text: `localnet3d can't save what it learns: ${(e as Error).message}` };
    }
  }
  end(): void { this.stop.abort(); this.save(); }
}
