/** The scene of a recording at one moment, made anew each time by the same engine as live. The same moment always gives the same scene. */
import { Discreet } from "../../../engine/src/discreet.ts";
import { Engine } from "../../../engine/src/engine.ts";
import type { GroupSetting, HostSetting, KnownHost } from "../../../engine/src/identity.ts";
import type { Host } from "../../../engine/src/picture.ts";
import type { Recording } from "../../../engine/src/input.ts";
import { isPrivate } from "../../../engine/src/addresses.ts";
import { BEYOND, MOVED, OWNER, TYPE, place } from "../../../engine/src/layout.ts";
import type { Places } from "../../../engine/src/layout.ts";
import { GATE, beyond, detailOf } from "../../../engine/src/lines.ts";
import type { LineDetail } from "../../../engine/src/lines.ts";
import type { Scene } from "../../../engine/src/scene.ts";
import { sorted } from "../../../engine/src/trouble.ts";
import type { Happening, Limits } from "../../../engine/src/watch.ts";
import { fingerprint } from "../together.ts";
import { happenings, troublesAt } from "./history.ts";
import type { Shapes } from "../../../engine/src/shapes.ts";

/** What the live side knows, so that hosts keep their names, kinds, shapes and places, and private ones their neutral label. */
export interface Profile { /** the live sources in their order, because the first one counts */ inputs: string[]; groups: GroupSetting[]; hosts: HostSetting[]; shapes: Shapes; known: KnownHost[]; places: Places;
  /** what the live side has learned: usual peaks by line, known hardware addresses, and whether it is still learning them */
  usual?: Record<string, number>; macs?: string[]; learning?: boolean; limits?: Limits; /** others may look at the same recording */ together?: boolean }
export const NOBODY: Profile = { inputs: [], groups: [], hosts: [], shapes: {} as Shapes, known: [], places: {} };
export interface Moment { scene: Scene; detail(line: string): LineDetail | undefined; /** address -> id of its host */ hostOf(address: string): string | undefined }

const SOURCE = "capture";
export class Theater {
  private recording: Recording;
  private profile: Profile;
  private places: Places;
  private firsts = new Map<string, number>();
  /** address -> id of its host, and whether that is behind the gate */
  private who = new Map<string, { id: string; far: boolean }>();

  /** address -> who owns it, as far as the server knew */
  readonly owners = new Map<string, string>();
  /** what was unusual, once all is read */
  events: Happening[] = [];
  private everybody: { host: Host; first: number }[] = [];
  private names = new Discreet();

  constructor(recording: Recording, profile: Profile) {
    // Internet hosts come and go in the live view, so where they stand there depends on when a file was opened. Several people have to see the same.
    if (profile.together) profile = { ...profile, places: Object.fromEntries(Object.entries(profile.places).filter(([id, p]) => p[2] < BEYOND || id.startsWith(MOVED) || profile.places[MOVED + id])) };
    this.recording = recording; this.profile = profile; this.places = profile.places;
    this.names.add(Object.values(this.engine().picture().hosts));
  }
  /** A text without the names of private hosts, such as a DNS question for one. */
  discreet(text: string): string { return this.names.text(text); }

  private engine(): Engine {
    const { groups, hosts, shapes, known } = this.profile;
    // What is known of a host now says who it is, but not when it was here.
    return new Engine({ inputs: [...this.profile.inputs, SOURCE].map((id) => ({ id, title: this.recording.title, staleAfter: Infinity })), groups, hosts, shapes, owner: (a) => this.owners.get(a), known: known.map((k) => ({ ...k, last: 0, addresses: k.addresses.map((a): [string, number] => [typeof a === "string" ? a : a[0], 0]) })) });
  }
  private get groups(): string[] { return this.profile.groups.map((g) => g.name); }

  /** Internet addresses whose owner nobody was asked about yet. */
  strangers(): string[] { return this.recording.everyone().flatMap((f) => (f.fact === "host" && f.address && !isPrivate(f.address) && !this.owners.has(f.address) ? [f.address] : [])); }

  /** Gives everybody a place who ever appears, in the order they do. Afterwards nothing moves. To be called again while more is being read. */
  arrange(): void {
    const e = this.engine(), before = this.who;
    e.apply(this.recording.everyone(), this.recording.begin);
    const all = e.picture().hosts, there = Object.values(all).filter((h) => Object.keys(h.sources).length);
    this.who = new Map(there.flatMap((h) => h.addresses.map((a) => [a, { id: h.id, far: beyond(h) }] as const)));
    for (const h of there) this.firsts.set(h.id, h.last);
    for (const f of this.recording.everyone()) { const id = f.fact === "host" && this.who.get(f.address!)?.id; if (id) this.firsts.set(id, Math.min(f.at, this.firsts.get(id)!)); }
    this.names.add(there);
    this.everybody = there.map((host) => ({ host, first: this.firsts.get(host.id)! }));
    // While more is read, a host may turn out to have a hardware address, and with it another id. It stays where it was.
    const here = new Set(there.map((h) => h.id)), places = { ...this.places };
    for (const h of there) if (!places[h.id]) for (const a of h.addresses) { const was = before.get(a); if (was && !here.has(was.id) && places[was.id]) { places[h.id] = places[was.id]!; delete places[was.id]; break; } }
    const everybody = there.map((h) => ({ id: h.id, group: h.group, kind: h.kind, shape: h.shape, ...(h.owner && { owner: h.owner }) })).sort((a, b) => this.firsts.get(a.id)! - this.firsts.get(b.id)! || (a.id < b.id ? -1 : 1));
    // Known hosts stand where they always do, even if a recording says less about what they are.
    const next = place(everybody, places, this.groups, { inOrder: true, fixed: this.profile.places });
    this.places = { ...Object.fromEntries(Object.entries(places).filter(([id]) => !id.startsWith(TYPE))), ...next };
  }

  /** The same for everybody whose hosts stand in the same places. */
  get layout(): string { return fingerprint(this.everybody.map(({ host: { id } }) => `${id} ${this.places[id]?.join()}`).sort()); }

  idOf(address: string): string | undefined { return this.who.get(address)?.id; }
  /** Looks for spikes and new devices in all of it. */
  look(): void { this.events = happenings(this.recording, (a, b) => this.lineOf(a, b), this.everybody, this.profile); }

  /** The line behind the gate that a conversation belongs to, if it goes there. */
  farLineOf(a: string, b: string): string | undefined { const x = this.who.get(a), y = this.who.get(b); return x && y && x.far !== y.far ? `${GATE}|${(x.far ? x : y).id}` : undefined; }
  /** The line in the local view that a conversation belongs to. */
  lineOf(a: string, b: string): string | undefined {
    const x = this.who.get(a), y = this.who.get(b);
    if (!x || !y || (x.far && y.far)) return undefined;
    if (x.far || y.far) return `${(x.far ? y : x).id}|${GATE}`;
    return x.id < y.id ? `${x.id}|${y.id}` : `${y.id}|${x.id}`;
  }

  /** `open` are the lines whose details are wanted. */
  at(t: number, open: string[] = []): Moment {
    const e = this.engine();
    t = Math.max(this.recording.begin, Math.min(this.recording.end, t));
    for (const { now, facts } of this.recording.factsAt(t, (a, b) => open.length > 0 && (open.includes(this.lineOf(a, b) ?? "") || open.includes(this.farLineOf(a, b) ?? "")))) e.apply(facts, now);
    e.heard(SOURCE, t);
    e.tick(t);
    const picture = e.picture(), hosts = Object.fromEntries(Object.entries(picture.hosts).filter(([, h]) => Object.keys(h.sources).length).map(([id, h]) => [id, { ...h, first: Math.min(h.first || Infinity, this.firsts.get(id) ?? h.last) }]));
    const places = Object.fromEntries([...Object.keys(hosts).filter((id) => this.places[id]), ...Object.keys(this.places).filter((id) => id.startsWith(OWNER) || id.startsWith(TYPE))].map((id) => [id, this.places[id]!]));
    const scene: Scene = { ...picture, layers: picture.layers.filter((l) => l.source === SOURCE), troubles: sorted([...picture.troubles, ...troublesAt(this.events, t)]), at: t, hosts, places, groups: this.groups, shapes: e.shapes };
    return { scene, detail: (line) => detailOf(line, scene, (id) => e.detail(id), e.past()), hostOf: (a) => e.book.find(a)?.id };
  }
}
