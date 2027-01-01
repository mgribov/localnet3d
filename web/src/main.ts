import { SceneInstrumentation } from "@babylonjs/core/Instrumentation/sceneInstrumentation.js";
import type { Place } from "../../engine/src/layout.ts";
import { BEYOND, MOVED, OTHERS, OWNER, bounded, discsOf, inside, reach } from "../../engine/src/layout.ts";
import { UNANSWERED } from "../../engine/src/identity.ts";
import { GATE, beyond, farLinesOf, linesOf } from "../../engine/src/lines.ts";
import type { Line, LineDetail } from "../../engine/src/lines.ts";
import type { Host, Part } from "../../engine/src/picture.ts";
import type { Scene } from "../../engine/src/scene.ts";
import { aimLine, arcPoint, radiusOf } from "./arc.ts";
import { INK, badColor, cableColor, personColor, personInk, kindColor, kindInk, spikeColor, staleColor, stateColor, stateInk, troubleInk } from "./colors.ts";
import { apply, involved, isActive, only as narrow, suggest } from "./filter.ts";
import type { Filter } from "./filter.ts";
import { airScene } from "./air.ts";
import type { AirScene, Note } from "./air.ts";
import { airContent } from "./parts/air-panel.ts";
import { Arrangement } from "./arrange.ts";
import { aim, approach, carry, forward, look, overview, project, rayThrough, turn } from "./flight.ts";
import { LENSES, cablesOf, plugKey, plugsOf } from "./lenses.ts";
import type { Lens, Plug } from "./lenses.ts";
import { aged, successor, successorLine } from "./follow.ts";
import { Joystick, pick } from "./joystick.ts";
import type { Deed, Flips } from "./joystick.ts";
import { Company, SharedTime, fingerprint } from "./together.ts";
import type { Mine } from "./together.ts";
import { PeopleBoard } from "./parts/people-board.ts";
import { PeopleField } from "./space/people.ts";
import { JoystickBoard } from "./parts/joystick-board.ts";
import { Link } from "./link.ts";
import type { Socket } from "./link.ts";
import type { Pose } from "./flight.ts";
import { Mover } from "./move.ts";
import { Bar, clockText } from "./parts/bar.ts";
import { Board } from "./parts/board.ts";
import type { Region } from "./parts/board.ts";
import { Help } from "./parts/help.ts";
import { Log } from "./parts/log.ts";
import type { Happening } from "../../engine/src/watch.ts";
import { SmallMap } from "./parts/map.ts";
import { hostContent } from "./parts/host-panel.ts";
import { gateContent, lineContent } from "./parts/line-panel.ts";
import { Panel } from "./parts/panel.ts";
import type { Act, Subject } from "./parts/panel.ts";
import { Search } from "./parts/search.ts";
import { Side } from "./parts/side.ts";
import { Strip } from "./parts/strip.ts";
import { GATE_AT, GATE_SIZE, Gate } from "./space/gate.ts";
import { HostField, scaleOf } from "./space/hosts.ts";
import { Labels } from "./space/labels.ts";
import type { Label } from "./space/labels.ts";
import { NOBODY } from "./playback/moment.ts";
import type { Profile } from "./playback/moment.ts";
import type { ListedPacket } from "./playback/messages.ts";
import { Playback } from "./playback/playback.ts";
import type { Desk } from "./playback/playback.ts";
import { PacketSwarm } from "./space/packets.ts";
import { USUAL } from "../../engine/src/shapes.ts";
import { SHAPES } from "./space/shapes.ts";
import { createStage } from "./space/stage.ts";
import { LIVELY, Tunnels } from "./space/tunnels.ts";
import type { Drawn } from "./space/tunnels.ts";
import { crowdText, speedText } from "./words.ts";

const canvas = document.querySelector<HTMLCanvasElement>("#space")!, note = document.querySelector<HTMLElement>("#note")!;

function start(): void {
  const stage = createStage(canvas, !new URLSearchParams(location.search).has("plain"));
  const { camera, engine, scene: space } = stage, field = new HostField(space), labels = new Labels(stage), counter = new SceneInstrumentation(space);
  const mover = new Mover(look([0, 45, -90], [0, 0, 0])), strip = new Strip(stage), map = new SmallMap(stage), side = new Side(stage), help = new Help(stage), tunnels = new Tunnels(stage), gate = new Gate(space), bar = new Bar(stage), swarm = new PacketSwarm(stage), log = new Log(stage), edge = new Board(stage, "edge", 1), stick = new Joystick(), stickBoard = new JoystickBoard(stage), crowd = new PeopleField(space), peopleBoard = new PeopleBoard(stage);

  let scene: Scene | undefined, connected = false, trouble: string | undefined, dirty = false, lens: Lens = "traffic", filter: Filter = {};
  let shown: { h: Host; at: Place }[] = [], targets: { h: Host | undefined; place: Place; size: number }[] = [];
  /** what the server says, also while a recording is shown */
  let live: Scene | undefined;
  /** the recording being read or shown, and whether the space shows it already */
  let play: Playback | undefined, /** one that is being opened, while the space still shows something else */ loading: Playback | undefined, recorded = false, single = false, listed: Record<string, ListedPacket[]> = {}, copied = false, message = "";
  /** seconds, for everything that moves by itself. In playback it stands still while paused. */
  let clock = 0;
  /** where everybody is drawn */
  let arrangement = new Arrangement();
  /** in seconds, also while a recording is paused */
  const present = () => performance.now() / 1000;
  /** every line there is, and those drawn now */
  let lines: Line[] = [], farLines: Line[] = [], /** what is behind the gate, while one is on this side, and the other way round */ behind = new Set<string>(), far = false, drawn: Drawn[] = [], passing: Line[] = [], cableEnds = new Map<string, string>();
  let selected: Subject | undefined, pointed: Subject | undefined, panels: Panel[] = [], layer = 0;
  /** what was last known about lines with an open panel, also after they have ended */
  const details = new Map<string, LineDetail>(), /** labels of hosts, also of those who have left */ names = new Map<string, string>(), lastLines = new Map<string, Line>();
  const places = () => shown.map((s) => s.at), size = (h: Host) => SHAPES[h.shape].size * scaleOf(h), same = (a: Subject | undefined, b: Subject | undefined) => a?.type === b?.type && a?.id === b?.id;
  const placeOf = (id: string): Place | undefined => (id === GATE ? GATE_AT : scene?.places[id]);

  const link = new Link(() => new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/live`) as unknown as Socket);
  /** Tells the server which panels are open. */
  const watch = () => { if (!recorded) link.send({ type: "watch", lines: panels.filter((p) => p.subject.type === "line").map((p) => p.subject.id) }); };
  link.onState = (c) => { connected = c; if (!c) company.lost(); dirty = true; if (c) { watch(); if (!recorded) for (const p of panels) link.send({ type: "links", host: p.subject.id }); } else if (live) { live = aged(live); if (!recorded) { scene = { ...view0(live), places: arrangement.frame(present()) }; refresh(); } } if (!c && !scene) note.textContent = "No connection to localnet3d. Trying again ...";
    // After a restart, the server has forgotten this session. Then the login page is what helps.
    if (!c) checkSession(); };
  /** A recording needs no server, so it isn't thrown away for a login. */
  const checkSession = () => { if (!play && !loading) void fetch("/session").then((r) => { if (r.status === 401 && !play && !loading) location.reload(); }, () => {}); };
  setInterval(() => link.check(), 1000);
  link.onLinks = (l) => { for (const p of panels) if (p.subject.id === l.host) { p.links = l.links; dirty = true; } };
  link.onDetail = (d) => { if (!recorded && d.detail && panels.some((p) => p.subject.id === d.line)) { details.set(d.line, d.detail); dirty = true; } };
  /** Shows a scene, from the server or from a recording. */
  const take = (s: Scene) => { const first = !scene; if (scene) follow(scene, s); scene = { ...s, places: arrangement.take(s.places, present()) }; refresh(); if (first) { note.textContent = ""; mover.jump(home()); help.showHint(); } };
  /** Whether the Bluetooth view is shown, and where one was before */
  let air = false, outside: { pose: Pose; far: boolean } | undefined;
  const view0 = (s: Scene): Scene => (air ? airScene(s) : s), hears = () => !!live?.ears.length;
  function setAir(on: boolean): void {
    if (on === air || recorded || loading || !live || (on && !hears())) return;
    const before = { pose: mover.pose, far };
    if (on) outside = before;
    air = on; far = mover.far = on ? false : outside?.far ?? false;
    change(view0(live));
    mover.jump(on ? home(false) : outside?.pose ?? home());
    dirty = true;
  }
  link.onScene = (s) => { live = s; if (!recorded) { if (air && !s.ears.length) setAir(false); else take(view0(s)); } };

  // What happened. The last visit is when this browser last had the page open.
  let events: Happening[] = [];
  const VISIT = "localnet3d visit", store = { get: () => { try { return Number(localStorage.getItem(VISIT)) || 0; } catch { return 0; } }, set: (t: number) => { try { localStorage.setItem(VISIT, String(t)); } catch { /* private window */ } } }, lastVisit = store.get();
  setInterval(() => { if (connected && !document.hidden && live) store.set(live.at); }, 5000);
  link.onEvents = (e) => { events = e.whole ? e.events : [...events, ...e.events].slice(-5000); dirty = true; };
  /** Flies to what an event is about, in a recording also in time. */
  let arriving: Happening | undefined;
  /** To the tunnel it is about, or if that has ended to its host. */
  const lead = (t: { line?: string; host?: string }) => {
    if (t.line && drawn.some((d) => d.id === t.line)) { select({ type: "line", id: t.line }); visitLine(t.line); }
    else if (t.host && scene?.hosts[t.host]) visit(t.host); else select(undefined);
  };
  const revisit = (e: Happening) => {
    if (recorded && play) { // who it is about may only be there at that moment
      play.player.playing = false; play.player.jump(e.at);
      if (scene?.at !== play.player.t) { arriving = e; dirty = true; return; }
    }
    arriving = undefined;
    lead(e);
    dirty = true;
  };

  // Others who look at the same network. The server only passes on what is said here.
  const company = new Company(), shared = new SharedTime(), NAME = "localnet3d name";
  try { company.name = localStorage.getItem(NAME) ?? ""; } catch { /* private window */ }
  link.onPeople = (m) => { company.hear(m, present()); dirty = true; };
  /** whom one flies along with */
  let following: number | undefined, /** what others have in their hands: whose, and where it is drawn */ inHands = new Map<number, { host: string; at: Place; last: Place }>(), /** what one had in the own hands: it is told a little longer, so that the others know where it ended up */ putAway: { host: string; until: number } | undefined, /** who is where, to write their names anew */ company1 = "", layoutAsked = -Infinity, /** the fingerprint of the recording */ finger = "";
  const person = (id: number) => company.others.get(id)?.person.name ?? "";
  const rename = () => { const n = window.prompt("Your name, as the others see it", company.name); mover.release(); if (n === null) return; company.name = n.trim().slice(0, 20); try { localStorage.setItem(NAME, company.name); } catch { /* private window */ } dirty = true; };
  const flyToPerson = (id: number) => { const o = company.near(present()).find((x) => x.id === id); if (o) flyTo(approach(mover.pose.at, o.pose.at, places(), 8), o.p.far); };
  const follow1 = (id: number) => { if (following === id) following = undefined; else { flyToPerson(id); following = id; } dirty = true; };
  /** Whoever steers is on their own again. */
  const alone = () => { if (following !== undefined) { following = undefined; dirty = true; } };
  /** "Look here": at what is pointed at, or else at the ground, or in the air ahead. */
  const markHere = () => {
    const line = pointed?.type === "line" ? drawn.find((d) => d.id === pointed!.id) : undefined, d = steering ? forward(mover.pose) : ray(mouse.x, mouse.y), eye = mover.pose.at, ground = d[1] < -0.02 ? (-8.5 - eye[1]) / d[1] : Infinity, t = Math.min(ground, 60);
    company.point(pointed?.type === "host" ? scene?.places[pointed.id] ?? eye : pointed?.id === GATE ? GATE_AT : line ? arcPoint(line.from, line.to, 0.5) : (eye.map((v, i) => v + d[i]! * t) as Place), present());
  };
  /** Somebody put a host down. In the live view the server soon says the same. */
  const settle = (id: number, h: { host: string; last: Place }, now: number) => { arrangement.hold(h.host, h.last); arrangement.release(h.host, recorded ? Infinity : now + 0.8); inHands.delete(id); };
  /** Tells the others, and moves what they have moved. */
  function meet(now: number, seconds: number): void {
    if (company.you === undefined) { crowd.frame([], [], mover.pose.at, now); return; }
    const inHand = drag?.host && drag.moved ? drag.host : grip?.carried ? grip.thing!.id : undefined;
    if (inHand) putAway = { host: inHand, until: now + 0.6 }; else if (putAway && now > putAway.until) putAway = undefined;
    const mineNow = putAway?.host, at = mineNow && scene?.places[mineNow];
    const mine: Mine = { room: air ? "bluetooth" : recorded && play ? `pcap ${finger || `being read by ${company.you}`}` : "", at: mover.pose.at, yaw: mover.pose.yaw, pitch: mover.pose.pitch, far, ...(selected && { sel: selected.id }), ...(at && { carry: { host: mineNow, at } }), ...(recorded && layout && { layout }) };
    const say = company.say(mine, recorded && play && finger ? shared.present(play.player) : undefined, document.hidden, now);
    if (say) link.send({ type: "me", ...say });
    const near = company.near(now);
    // The same places for everybody in a recording: if they differ, all arrange theirs by what the live side knows now.
    if (recorded && layout && now - layoutAsked > 8 && near.some((o) => o.p.layout && o.p.layout !== layout)) { layoutAsked = now; again = true; link.send({ type: "profile" }); }
    for (const { id, p } of near) {
      const h = p.carry && p.carry.host !== mineNow ? scene?.hosts[p.carry.host] : undefined, held = inHands.get(id);
      if (held && held.host !== h?.id) settle(id, held, now);
      if (!h) continue;
      const from = inHands.get(id)?.at ?? scene!.places[h.id] ?? p.carry!.at, next = from.map((v, i) => v + (p.carry!.at[i]! - v) * (1 - Math.exp(-18 * seconds))) as Place;
      inHands.set(id, { host: h.id, at: next, last: bounded(p.carry!.at, beyond(h)) });
      arrangement.hold(h.id, bounded(next, beyond(h)));
    }
    for (const [id, h] of inHands) if (!near.some((o) => o.id === id)) settle(id, h, now);
    if (following !== undefined) {
      const o = near.find((x) => x.id === following);
      if (!o) alone();
      else if (!mover.flying) {
        setSide(o.p.far);
        const f = forward(o.pose), behindThem = o.pose.at.map((v, i) => v - f[i]! * 7 + (i === 1 ? 1.8 : 0)) as Place, k = 1 - Math.exp(-6 * seconds), p = mover.pose;
        mover.tow({ at: p.at.map((v, i) => v + (behindThem[i]! - v) * k) as Place, yaw: p.yaw + turn(p.yaw, o.pose.yaw) * k, pitch: p.pitch + (o.pose.pitch - p.pitch) * k });
      }
    }
    const marks = company.marks(now), openAt = (id: string | undefined) => { const h = id ? scene?.hosts[id] : undefined, d = id && !h ? drawn.find((x) => x.id === id) : undefined; return h && scene!.places[h.id] ? { at: scene!.places[h.id]!, size: size(h) + 1.2 + 0.2 } : d ? { at: arcPoint(d.from, d.to, 0.5), size: 0.9 } : undefined; };
    crowd.frame(near.map(({ id, p, pose }) => { const open = openAt(p.sel); return { id, pose, color: personColor(id), away: p.state === "away", ...(open && { open }) }; }), marks.map((m) => ({ ...m, color: personColor(m.id) })), mover.pose.at, now);
    const names = JSON.stringify([near.map((o) => [o.id, o.p.name, o.p.state]), marks.map((m) => [m.id, m.at])]);
    if (names !== company1) { company1 = names; if (scene) relabel(); }
  }
  // A hidden page draws nothing, and so would never say that nobody looks at it.
  document.addEventListener("visibilitychange", () => { setTimeout(() => meet(present(), 0), 150); });
  let layout = "", /** the live side was asked to arrange a recording anew */ again = false;

  // Playback
  let asking = 0;
  const waiting = new Map<number, (o: Record<string, string>) => void>();
  link.onOwners = (n, o) => waiting.get(n)?.(o);
  let profile: Profile = NOBODY, asked: ((p: Profile) => void) | undefined;
  link.onProfile = (p) => { profile = p; if (again) { again = false; play?.again(p); } asked?.(p); asked = undefined; };
  const closePanels = () => { names.clear(); selected = undefined; for (const p of panels) p.dispose(); panels = []; details.clear(); lastLines.clear(); listed = {}; };
  const EMPTY: Scene = { at: 0, hosts: {}, tunnels: {}, ports: {}, places: {}, troubles: [], ears: [], nearby: {}, layers: [], groups: [], shapes: USUAL };
  /** Between live and a recording: whatever belongs to one of them only is put away. The view stays. */
  function change(to: Scene): void {
    trouble = undefined; pointed = undefined; arriving = undefined; reached = undefined; closePanels(); setFilter({});
    stage.recorded(recorded); Panel.below = recorded ? Bar.height : 0;
    if (recorded) drawEdge(); else edge.hide();
    swarm.begin(); swarm.end();
    const at = scene && mover.pose;
    if (drag?.host) drag = undefined;
    alone(); shared.forget(); shared.on = true; inHands.clear(); putAway = undefined; finger = layout = "";
    scene = undefined; arrangement = new Arrangement();
    take(to);
    if (at) mover.jump(at);
  }
  function leave(): void {
    loading?.end(); play?.end();
    loading = play = undefined;
    message = "";
    bar.hide();
    if (recorded) { recorded = false; change(live ?? EMPTY); }
    if (!connected) checkSession();
    dirty = true;
  }
  /** Stops opening a file. What was shown before goes on. */
  function stopLoading(): void { loading?.end(); loading = undefined; if (!play) bar.hide(); if (!connected) checkSession(); }
  const say = (text: string) => { message = text; bar.say(text, () => { message = ""; bar.hide(); }); };
  /** Everybody with the same capture is in the same room. */
  const recognize = () => { const g = play?.progress; if (!recorded || !g?.done || g.layout === undefined) return; finger = fingerprint([g.total, g.count, g.begin, g.end, ...g.histogram]); layout = g.layout; };
  function openFile(file: File): void {
    loading?.end(); // of two files, the last one counts
    loading = undefined;
    message = "";
    const begin = (p: Profile) => {
      loading?.end();
      const desk = new Worker(new URL("./playback/worker.ts", import.meta.url), { type: "module" }) as unknown as Desk, own: Playback = new Playback(file, p, desk, {
        scene(s, open, found, packets) {
          if (own === loading) { air = false; play?.end(); play = own; loading = undefined; recorded = true; change(s); recognize(); }
          if (own !== play) return;
          for (const id of open) { const d = found[id]; if (d) details.set(id, d); else details.delete(id); } // nothing from another moment
          listed = packets;
          take(s);
          if (arriving && s.at === play.player.t) revisit(arriving);
        },
        failed(text) { if (own === loading) stopLoading(); else if (own === play) leave(); else return; say(text); },
        changed() { dirty = true; if (own === play) recognize(); },
        owners(addresses, answer) { // in pieces, because the server takes no large messages
          const found: Record<string, string> = {}, pieces = Math.min(40, Math.ceil(addresses.length / 500));
          let left = pieces;
          const n = ++asking;
          waiting.clear(); // of two files, the last one counts
          waiting.set(n, (o) => { Object.assign(found, o); if (--left === 0) { waiting.delete(n); answer(found); } });
          for (let i = 0; i < pieces; i++) link.send({ type: "owners", n, addresses: addresses.slice(i * 500, i * 500 + 500) });
        },
      });
      loading = own;
      dirty = true;
    };
    // The server knows who is who. Without it, a capture plays all the same.
    asked = begin;
    link.send({ type: "profile" });
    setTimeout(() => { if (asked === begin) { asked = undefined; begin(profile); } }, connected ? 3000 : 0);
  }
  const drawEdge = () => { const w = stage.width(), h = stage.height(); edge.paint(w, h, (g) => { g.strokeStyle = INK.amber; g.lineWidth = 3; g.strokeRect(1.5, 1.5, w - 3, h - 3); }); edge.move(0, 0); };
  const chooser = Object.assign(document.createElement("input"), { type: "file", accept: ".pcap,.pcapng,.cap,.gz,.ntar,application/vnd.tcpdump.pcap" });
  chooser.style.display = "none";
  document.body.append(chooser);
  chooser.addEventListener("change", () => { const f = chooser.files?.[0]; if (f) openFile(f); chooser.value = ""; });
  const holdsFile = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
  window.addEventListener("dragover", (e) => { if (!holdsFile(e)) return; e.preventDefault(); note.textContent = "Drop the capture to play it"; });
  window.addEventListener("dragleave", (e) => { if (!e.relatedTarget && scene) note.textContent = ""; });
  window.addEventListener("drop", (e) => { e.preventDefault(); note.textContent = ""; const f = e.dataTransfer?.files[0]; if (f) openFile(f); });
  const copy = (text: string) => {
    const done = () => { copied = true; dirty = true; setTimeout(() => { copied = false; dirty = true; }, 1500); };
    const by = () => { const t = Object.assign(document.createElement("textarea"), { value: text }); document.body.append(t); t.select(); if (document.execCommand("copy")) done(); t.remove(); canvas.focus(); };
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, by); else by(); // the page may be open without HTTPS
  };
  const buttons = { toggle: () => { play?.player.toggle(); dirty = true; }, start: () => play?.player.jump(play.player.begin), packet: (by: 1 | -1) => play?.step(by), speed: (by: 1 | -1) => play?.player.faster(by), live: leave };

  /** Where one last was on each side. */
  const lastPose: { here?: Pose; there?: Pose } = {};
  /** All of a side. The gate has its room also before the first traffic is known. */
  const home = (there = far) => {
    const ring: Place[] = there ? [] : [[GATE_AT[0] - GATE_SIZE, GATE_AT[1] + GATE_SIZE, GATE_AT[2]], [GATE_AT[0] + GATE_SIZE, GATE_AT[1], GATE_AT[2]], ...crowds.map((c): Place => [c.at[0], c.at[1], c.at[2] - c.radius])], at = shown.filter((s) => beyond(s.h) === there).map((s) => s.at);
    return overview([...(at.length || !there ? at : [[-40, 0, 112], [40, 0, 160]] as Place[]), ...ring], camera.fov, stage.width() / stage.height(), side.width / stage.width(), Panel.below / stage.height(), there ? 24 : -Infinity);
  };
  /** Flies somewhere, and if that is on the other side, through the ring. */
  function flyTo(to: Pose, there: boolean): void {
    alone();
    if (there !== far && !mover.flying) lastPose[far ? "there" : "here"] = mover.pose; // on the way, one is nowhere
    mover.flyTo(to, places(), { far: there, ...(there !== far && { via: GATE_AT }) });
    setSide(there);
  }
  const setSide = (there: boolean) => { mover.far = there; if (far !== there) { far = there; refresh(); } };
  const cross = () => { if (air) return; const there = !far; flyTo(lastPose[there ? "there" : "here"] ?? home(there), there); };

  /** A host may turn out to be another one, which changes its id. Panels go along. */
  function follow(before: Scene, after: Scene): void {
    let now: Set<string> | undefined;
    const to = ({ type, id }: Subject): Subject | undefined => {
      if (type === "host") { const next = successor(id, before.hosts, after.hosts); return next ? { type, id: next } : undefined; }
      if (id === GATE) return undefined;
      const next = successorLine(id, before.hosts, after.hosts, (now ??= new Set([...linesOf(after), ...farLinesOf(after)].map((l) => l.id))));
      return next ? { type, id: next } : undefined;
    };
    if (!panels.length && !filter.host) return;
    if (filter.host && !after.hosts[filter.host]) filter = { ...filter, host: successor(filter.host, before.hosts, after.hosts) ?? filter.host };
    let changed = false;
    for (const p of panels) {
      const next = to(p.subject);
      if (!next || next.id === p.subject.id) continue;
      if (same(selected, p.subject)) selected = next;
      p.subject = next;
      if (!recorded) link.send({ type: "links", host: next.id });
      changed = true;
    }
    if (changed) { tidy(); watch(); }
  }

  /** Shows a panel for this, or closes the one that follows what is selected. Pinned ones stay. */
  function select(to: Subject | undefined): void {
    if (same(selected, to)) return;
    selected = to;
    for (const p of panels) if (!p.pinned) p.dispose();
    panels = panels.filter((p) => p.pinned);
    if (to && !panels.some((p) => same(p.subject, to))) {
      if (panels.length >= 4) panels.shift()!.dispose();
      panels.push(new Panel(stage, to, 10 + layer++ % 50));
      if (!recorded) link.send({ type: "links", host: to.id });
    }
    tidy();
    watch();
    refresh();
  }
  const close = (p: Panel) => { p.dispose(); panels = panels.filter((x) => x !== p); tidy(); watch(); if (same(p.subject, selected)) { selected = undefined; refresh(); } dirty = true; };
  const tidy = () => { for (const m of [details, lastLines]) for (const id of m.keys()) if (!panels.some((p) => p.subject.id === id)) m.delete(id); };
  const pin = (p: Panel) => { p.pinned = !p.pinned; if (!p.pinned && !same(p.subject, selected)) close(p); dirty = true; };
  const setFilter = (f: Filter) => { filter = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined)); refresh(); };
  const setLens = (l: Lens) => { lens = l; refresh(); };
  const only = (host: string | undefined) => setFilter({ ...filter, host });

  const visit = (id: string) => {
    const h = scene?.hosts[id], at = scene?.places[id];
    if (h?.gate) { select({ type: "line", id: GATE }); return visitLine(GATE); }
    if (!at || !h) return;
    const there = beyond(h);
    select({ type: "host", id });
    flyTo(approach(there === far ? mover.pose.at : GATE_AT, at, places(), size(h) * 3 + 7), there);
  };
  /** Flies to a line or the gate. */
  const visitLine = (id: string) => {
    const d = drawn.find((x) => x.id === id), at = id === GATE ? GATE_AT : d && arcPoint(d.from, d.to, 0.5);
    if (at) flyTo(approach(mover.pose.at, at, places(), id === GATE ? 45 : 16), id === GATE ? far : at[2] > GATE_AT[2]);
  };
  const act: Act = { open: (id) => select({ type: "line", id }), visit, only, filter: (f) => setFilter({ ...filter, ...f }), copy, get know() { return recorded ? undefined : (id: string) => link.send({ type: "know", host: id }); } };
  /** The next problem, or the one before. Those of a source have no place, and are only named. */
  let reached: Happening | undefined;
  const next = (step: 1 | -1 = 1) => {
    setAir(false); // problems are on the network
    if (recorded && play) { // in a recording, the next one in time
      const on = play.events.filter((e) => !e.over), t = play.player.t, at = reached && reached.at === t ? on.indexOf(reached) : -1; // several can fall on one moment
      const e = at >= 0 ? on[(at + step + on.length) % on.length] : step > 0 ? on.find((x) => x.at > t + 1) ?? on[0] : [...on].reverse().find((x) => x.at < t - 1) ?? on.at(-1);
      reached = e;
      if (e) revisit(e);
      return;
    }
    const list = scene?.troubles ?? [];
    if (!list.length) return;
    const now = list.findIndex((t) => t.id === trouble), t = list[now < 0 ? (step > 0 ? 0 : list.length - 1) : (now + step + list.length) % list.length]!;
    trouble = t.id;
    lead(t);
    dirty = true;
  };
  const search = new Search(stage, () => shown.map((s) => s.h), (h) => visit(h.id), (text) => suggest(text, [...lines, ...farLines]).map((o) => ({ text: o.text, act: () => setFilter({ ...filter, ...o.filter }) })));

  let plugs: (Plug & { host: string })[] = [], bright = new Set<string>();
  /** Takes over what the server said. */
  function refresh(): void {
    if (!scene) return;
    const now = scene;
    lines = linesOf(now); farLines = farLinesOf(now);
    shown = Object.values(now.hosts).filter((h) => !h.gate || farLines.some((l) => l.b === h.id)).flatMap((h) => (now.places[h.id] ? [{ h, at: now.places[h.id]! }] : []));
    for (const p of panels) if (p.subject.type === "host" && !shown.some((s) => s.h.id === p.subject.id)) { if (same(p.subject, selected)) selected = undefined; p.dispose(); panels = panels.filter((x) => x !== p); }
    // Only this side can be pointed at. The other one is a view through the ring.
    targets = shown.filter((s) => beyond(s.h) === far).map(({ h, at }) => ({ h, place: at, size: size(h) }));
    const check = Object.values(now.hosts).find((h) => h.gate), gated = far || !!check || shown.some((s) => beyond(s.h)), old = lines.some((l) => l.b === GATE) && lines.every((l) => l.b !== GATE || l.stale);
    if (gated) targets.push({ h: undefined, place: GATE_AT, size: GATE_SIZE * 0.8 });
    gate.show(gated, check && !check.stale ? stateColor(check) : old ? staleColor : check ? stateColor(check) : cableColor);

    const bad = new Set(now.troubles.flatMap((t) => t.host ?? [])), plugAt = new Map<string, Place>();
    const some = narrow(now, filter), nearPassing = apply(linesOf(some), filter);
    farPassing = apply(farLinesOf(some), filter);
    // A spike is trouble, and that is never filtered out.
    spiking = new Set(now.troubles.flatMap((t) => (t.type === "spike" && t.line ? [t.line] : [])));
    for (const l of lines) if (spiking.has(l.id) && !nearPassing.some((x) => x.id === l.id)) nearPassing.push(l);
    passing = [...nearPassing, ...farPassing];
    plugs = [];
    if (lens === "services") for (const { h, at } of shown) if (!beyond(h)) for (const p of plugsOf(h, at, size(h))) { plugs.push({ ...p, key: `${h.id} ${p.key}`, host: h.id }); plugAt.set(`${h.id} ${p.key}`, p.at); }
    cableEnds = new Map();
    const least = passing.length > LIVELY ? passing.map((l) => l.rateAB + l.rateBA).sort((a, b) => b - a)[LIVELY]! : -1;
    const tubes = (list: Line[]) => list.flatMap((l): Drawn[] => {
      let from = placeOf(l.a), to = placeOf(l.b), light = lens === "health" ? 0.15 : 1;
      const there = l.a === GATE;
      if (lens === "services" && !there) {
        // A tunnel ends at the plug it uses most.
        const key = (x: Part) => `${x.side && l[x.side]} ${plugKey(x.transport, x.port ?? -1)}`, s = l.parts.find((x) => plugAt.has(key(x))), at = s && plugAt.get(key(s));
        if (at && s!.side === "a") from = at; else if (at) to = at; else light = 0.3;
      }
      const spike = spiking.has(l.id);
      if (spike) light = 1.6;
      if (there !== far) light *= 0.3;
      const rate = l.rateAB + l.rateBA, slow = rate <= least;
      return from && to ? [{ id: l.id, from, to, radius: slow ? 0.02 : radiusOf(rate), color: l.stale ? staleColor : spike ? spikeColor : kindColor[l.kind], light: rate ? light : light * 0.35, ab: l.rateAB, ba: l.rateBA, still: l.stale || slow || single }] : [];
    });
    if (lens === "wiring") {
      const cables = cablesOf(now), fastest = Math.max(0, ...cables.map((c) => c.speed));
      for (const c of cables) cableEnds.set(c.id, c.to);
      bright = new Set(cables.flatMap((c) => [c.from, c.to]));
      drawn = cables.flatMap((c): Drawn[] => { const from = placeOf(c.from), to = placeOf(c.to); return from && to ? [{ id: c.id, from, to, radius: c.shared ? 0.03 : 0.05 + 0.06 * Math.max(0, Math.log10(Math.max(1, c.speed) / 1e6)), color: c.stale ? staleColor : c.bad ? badColor : cableColor, light: c.shared ? 0.6 : 1, ab: c.out, ba: c.in, still: c.stale }] : []; });
      drawn.push(...tubes(passing.filter((l) => spiking.has(l.id)))); // trouble shows through every lens
      texts = new Map(cables.flatMap((c) => (c.text ? [[c.id, { text: c.text, color: c.stale ? INK.gray : c.bad ? INK.amber : INK.text, first: c.bad || c.speed < fastest }]] : [])));
    } else {
      bright = involved(passing, filter);
      drawn = tubes(passing);
      texts = new Map();
    }
    for (const h of Object.values(now.hosts)) names.set(h.id, h.label);
    behind = new Set(drawn.filter((d) => d.id.startsWith(`${GATE}|`) !== far).map((d) => d.id));
    for (const l of [...lines, ...farLines]) if (panels.some((p) => p.subject.id === l.id)) lastLines.set(l.id, l);
    const back = (h: Host) => !bad.has(h.id) && !(selected?.id === h.id) && (lens === "health" ? h.state === "ok" || h.state === "unwatched" : (lens === "wiring" || isActive(filter)) && !bright.has(h.id));
    held = back;
    const away = (h: Host) => back(h) || beyond(h) !== far;
    field.update(shown.map((s) => s.h), now.places, new Set(now.troubles.flatMap((t) => (t.type === "link" && t.host ? [t.host] : []))), away, plugs.map((p) => ({ at: p.at, color: p.stale ? staleColor : kindColor[p.kind] })), new Set(now.troubles.flatMap((t) => (t.type === "new" && t.host ? [t.host] : []))));
    owners = Object.entries(now.places).filter(([id]) => id.startsWith(OWNER)).flatMap(([id, at]) => { const n = shown.filter((s) => beyond(s.h) && !now.places[MOVED + s.h.id] && Math.hypot(s.at[0] - at[0], s.at[2] - at[2]) < 26); return n.length ? [{ name: id.slice(OWNER.length), at, n: n.length, high: Math.max(...n.map((s) => s.at[1])) }] : []; }).sort((a, b) => b.n - a.n);
    const discs = discsOf(now.places), notes = (now as Partial<AirScene>).notes;
    crowds = notes ?? discs.flatMap((d) => {
      const there = shown.filter((s) => s.h.shape === d.shape && s.h.group === d.group && inside(s.at, d)), twice = discs.some((x) => x.shape === d.shape && x.group !== d.group && x.group !== UNANSWERED);
      return there.length ? [{ n: there.length, key: `${d.shape} ${d.n} ${d.group}`, text: d.group === UNANSWERED ? `Never answered, ${there.length}` : `${crowdText(there.map((s) => s.h.kind))}${twice ? ` (${d.group})` : ""}`, at: [d.at[0], d.at[1] - 4, d.at[2]] as Place, radius: reach(d.room) - 0.8 }] : [];
    });
    field.ground(crowds.filter((c) => c.radius > 0), far ? 0.3 : 1);
    mapDots();
    relabel();
    dirty = true;
  }
  /** from where the names were chosen last */
  let labeled: Place = [0, 0, 0];
  let spiking = new Set<string>(), farPassing: Line[] = [], owners: { name: string; at: Place; n: number; high: number }[] = [], crowds: Note[] = [];
  const mapDots = () => map.update(shown.map((s) => ({ ...s, far: beyond(s.h) })), owners.filter((o) => o.name !== OTHERS).map((o) => ({ text: o.name, at: o.at })));
  let texts = new Map<string, { text: string; color: string; first: boolean }>(), held: (h: Host) => boolean = () => false;

  const speedNow = (l: Line) => (l.rateAB + l.rateBA ? speedText(l.rateAB + l.rateBA) : "quiet");
  /** The name of what a protocol carries: "TLS.Amazon" is about Amazon. */
  const sign = (l: Line) => { if (l.protocols[0]?.protocol === "Unknown") { const port = l.parts[0]?.port; return port === undefined ? "not recognized" : `port ${port}`; } const p = l.protocols[0]?.protocol.split(".") ?? [], first = p[0] ?? ""; return p[1] && /^(tls|quic|http|dns)$/i.test(first) ? p[1] : first; };
  function relabel(): void {
    const now = scene!, bad = new Set(now.troubles.flatMap((t) => t.host ?? [])), list: Label[] = [], eye = mover.pose.at;
    labeled = eye;
    const fresh = new Set(now.troubles.flatMap((t) => (t.type === "new" && t.host ? [t.host] : [])));
    // There is room for some 300 names. Those too far away to be read don't need one; it is looked at again after moving on.
    const close = (p: Place, within: number) => Math.hypot(p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]) < within + 14;
    const serving = new Set(plugs.map((p) => p.host));
    for (const { h, at } of shown) {
      const first = bad.has(h.id) || same({ type: "host", id: h.id }, selected) || same({ type: "host", id: h.id }, pointed);
      if (far && beyond(h) && !first && h.state === "unwatched" && !close(at, 55)) continue;
      if (beyond(h) !== far ? bad.has(h.id) && !beyond(h) : first || !held(h)) list.push({ id: h.id, text: h.gate ? h.addresses[0] ?? h.label : h.label, color: fresh.has(h.id) && h.state === "unwatched" ? troubleInk.new : stateInk(h), at, lift: size(h) + 1.3, first, ...(far ? h.state === "unwatched" && { within: 55 } : lens === "services" && !serving.has(h.id) && { within: 70 }) });
    }
    if (!far) for (const c of crowds) list.push({ id: `crowd ${c.key}`, text: c.text, color: INK.dim, at: [c.at[0], c.at[1], c.at[2] - c.radius], lift: 0, first: c.n > 1, within: 260 });
    if (far) for (const o of owners) list.push({ id: OWNER + o.name, text: `${o.name}, ${o.n}`, color: INK.text, at: [o.at[0], o.high, o.at[2]], lift: 7, first: true });
    if (!far) for (const p of plugs) list.push({ id: `plug ${p.key}`, text: p.text, color: p.stale ? INK.gray : kindInk[p.kind], at: p.at, lift: 0.75, first: false, icon: p.kind, within: 160 });
    const byId = new Map(passing.map((l) => [l.id, l]));
    for (const d of drawn) {
      if (behind.has(d.id)) continue;
      const l = byId.get(d.id), mark = same(pointed, { type: "line", id: d.id }) || same(selected, { type: "line", id: d.id }), t = texts.get(d.id), at = arcPoint(d.from, d.to, 0.5);
      if (t) list.push({ id: `line ${d.id}`, text: t.text, color: t.color, at, lift: 0.8, first: mark || t.first, within: 220 });
      else if (l && spiking.has(l.id)) list.push({ id: `line ${d.id}`, text: `spike, ${speedNow(l)}`, color: troubleInk.spike, at, lift: 0.9, first: true, icon: l.kind });
      else if (l && mark) list.push({ id: `line ${d.id}`, text: `${speedNow(l)} ${sign(l)}`, color: INK.text, at, lift: 0.9, first: true, icon: l.kind });
      else if (l && lens !== "health" && list.length < 330 && [0.1, 0.3, 0.5, 0.7, 0.9].some((t) => close(arcPoint(d.from, d.to, t), 26 + Math.hypot(...d.to.map((v, i) => v - d.from[i]!)) * 0.12))) {
        const length = Math.hypot(...d.to.map((v, i) => v - d.from[i]!)) || 1, start = (d.id.length * 7 + d.id.charCodeAt(d.id.length >> 1)) % 97 / 97, toB = l.rateAB > l.rateBA;
        list.push({ id: `line ${d.id}`, text: sign(l) || l.kind, color: l.stale ? INK.gray : kindInk[l.kind], at, lift: d.radius + 0.35, first: false, icon: l.kind, within: 26,
          ...(!d.still && l.rateAB + l.rateBA > 0 && { moving: () => { const t = (clock * 2.2 / length + start) % 1; return arcPoint(d.from, d.to, 0.06 + 0.88 * (toB ? t : 1 - t)); } }) });
      }
    }
    const here = present();
    for (const { id, p, pose } of company.near(here)) list.push({ id: `person ${id}`, text: p.state === "away" ? `${p.name}, away` : p.name, color: p.state === "away" ? INK.gray : personInk(id), at: pose.at, lift: 1.5, first: true, moving: () => company.pose(id, present())?.at ?? pose.at });
    for (const m of company.marks(here)) list.push({ id: `mark ${m.id}`, text: m.id === company.you ? "look here" : `${person(m.id)}: look here`, color: personInk(m.id), at: m.at, lift: 2.4, first: true });
    if (targets.some((t) => !t.h)) {
      const g = lines.filter((l) => l.b === GATE), live = g.filter((l) => !l.stale), check = Object.values(now.hosts).find((h) => h.gate), hidden = now.troubles.filter((t) => t.host && t.host !== check?.id && beyond(now.hosts[t.host]) !== far);
      const speed = live.length ? `, ${speedText(live.reduce((n, l) => n + l.rateAB + l.rateBA, 0))}` : g.length ? ", old" : "", more = hidden.length ? `, ${hidden.length} problem${hidden.length > 1 ? "s" : ""} there` : "";
      list.push({ id: GATE, text: `${far ? "Your network" : "Internet"}${speed}${more}`, color: hidden.length ? troubleInk[hidden[0]!.type] : g.length && !live.length ? INK.gray : check && !far ? stateInk(check) : INK.cyan, at: GATE_AT, lift: GATE_SIZE + 2, first: true });
    }
    labels.update(list);
    tunnels.update(drawn.map((d) => (same(pointed, { type: "line", id: d.id }) || same(selected, { type: "line", id: d.id }) ? { ...d, light: Math.max(1.8, d.light * 2) } : d)));
    const at = selected?.type === "host" ? now.places[selected.id] : undefined;
    field.mark(at, at ? size(now.hosts[selected!.id]!) : 0);
  }

  // Pointing. Everything goes through a ray, so that a VR controller can take the mouse's place.
  const over = (x: number, y: number): Board | undefined => [help.board, stickBoard.board, search.board, peopleBoard.board, ...panels.map((p) => p.board).reverse(), bar.board, strip.board, map.board, side.board, log.board, help.hint].find((b) => b.covers(x, y));
  const panelAt = (x: number, y: number) => { const b = over(x, y); return b && panels.find((p) => p.board === b); };
  const view = () => ({ pose: mover.pose, fov: camera.fov, width: stage.width(), height: stage.height() });
  const ray = (x: number, y: number) => rayThrough(view(), x, y);
  /** What is under the pointer: a host, or behind it a tunnel or a cable. */
  const thingAt = (x: number, y: number): Subject | undefined => {
    const d = ray(x, y), hit = aim(mover.pose.at, d, targets, 0.011);
    if (hit) return hit.h ? { type: "host", id: hit.h.id } : { type: "line", id: GATE };
    const l = aimLine(mover.pose.at, d, drawn.filter((x) => !behind.has(x.id)));
    return l && { type: "line", id: l.line.id };
  };
  /** Somebody's ball under the pointer. */
  const personAt = (x: number, y: number) => aim(mover.pose.at, ray(x, y), company.near(present()).map((o) => ({ id: o.id, place: o.pose.at, size: 1.1 })), 0.012)?.id;
  let mouse = { x: 0, y: 0 };
  let drag: { x: number; y: number; moved: boolean; panel?: Panel; time?: boolean; /** one that is being moved, and where the pointer has it */ host?: string; at?: Place } | undefined, clicked = 0;

  canvas.addEventListener("pointerdown", (e) => { canvas.focus();
    const time = recorded && over(e.offsetX, e.offsetY) === bar.board ? bar.along(e.offsetX, e.offsetY) : undefined;
    if (play && time !== undefined) { play.player.jump(play.player.begin + time * (play.player.end - play.player.begin)); drag = { x: e.offsetX, y: e.offsetY, moved: true, time: true }; canvas.setPointerCapture(e.pointerId); return; }
    const panel = panelAt(e.offsetX, e.offsetY), region = panel?.board.region(e.offsetX, e.offsetY);
    if (panel && !region && panel.isHead(e.offsetY)) drag = { x: e.offsetX, y: e.offsetY, moved: false, panel };
    else if (!over(e.offsetX, e.offsetY)) {
      const thing = e.button === 0 ? thingAt(e.offsetX, e.offsetY) : undefined, at = thing?.type === "host" && !air ? scene?.places[thing.id] : undefined;
      drag = { x: e.offsetX, y: e.offsetY, moved: false, ...(at && { host: thing!.id, at }) };
    }
    if (drag) canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener("pointermove", (e) => {
    mouse = { x: e.offsetX, y: e.offsetY };
    if (e.movementX || e.movementY) grip = undefined, steering = 0; // the mouse points again
    if (drag?.time) { const along = bar.along(e.offsetX, e.offsetY, true); if (play && along !== undefined) play.player.jump(play.player.begin + along * (play.player.end - play.player.begin)); return; }
    if (drag) {
      const dx = e.offsetX - drag.x, dy = e.offsetY - drag.y;
      if (drag.moved || Math.hypot(dx, dy) > 5) { if (drag.panel) { drag.panel.drag(dx, dy); dirty = true; } else if (drag.host) carryOn(drag.host, e); else alone(), mover.turnBy(dx * 0.0028, dy * 0.0028); drag = { ...drag, x: e.offsetX, y: e.offsetY, moved: true }; canvas.style.cursor = "grabbing"; }
      return;
    }
    const board = over(e.offsetX, e.offsetY), region: Region | undefined = board?.region(e.offsetX, e.offsetY), thing = board ? undefined : thingAt(e.offsetX, e.offsetY);
    canvas.style.cursor = region || thing || (!board && personAt(e.offsetX, e.offsetY) !== undefined) ? "pointer" : "default";
    for (const p of panels) if (p.point(board === p.board ? e.offsetX : -1, e.offsetY)) dirty = true;
    if (!same(thing, pointed)) { pointed = thing; if (scene) relabel(); }
  });
  canvas.addEventListener("pointerup", (e) => {
    const was = drag;
    drag = undefined;
    canvas.style.cursor = "default";
    if (was?.moved && was.host) {
      return putDown(was.host);
    }
    if (was?.moved) return;
    const board = over(e.offsetX, e.offsetY), region = board?.region(e.offsetX, e.offsetY);
    if (region) return region.act({ x: e.offsetX - board!.x, y: e.offsetY - board!.y });
    if (board || !was || was.panel) return;
    const who = personAt(e.offsetX, e.offsetY);
    if (who !== undefined) return flyToPerson(who);
    const thing = thingAt(e.offsetX, e.offsetY), cable = thing && cableEnds.get(thing.id), twice = performance.now() - clicked < 350;
    clicked = performance.now();
    const to: Subject | undefined = cable ? { type: "host", id: cable } : thing;
    if (to && twice) { if (to.type === "host") visit(to.id); else visitLine(to.id); }
    else select(to);
  });
  /** Leaves a host where it was carried to. */
  const putDown = (id: string) => {
    if (recorded) return arrangement.release(id); // a recording is only rearranged here
    const at = scene?.places[id];
    if (at) link.send({ type: "move", host: id, place: at });
    arrangement.release(id, present() + 5);
  };
  /** Moves a host with the pointer. */
  const carryOn = (id: string, e: PointerEvent) => {
    const h = scene?.hosts[id];
    if (!drag?.at || !h) return;
    drag.at = carry(view(), drag.at, drag, { x: e.offsetX, y: e.offsetY }, e.shiftKey);
    arrangement.hold(id, bounded(drag.at, beyond(h)));
  };
  /** Puts back what is being moved. */
  const letGo = () => { if (drag?.host && drag.moved) arrangement.reset(present(), drag.host); drag = undefined; canvas.style.cursor = "default"; };
  /** Everybody goes to the usual place. In a recording, to where they were when it was opened. */
  const arrange = () => { arrangement.reset(present()); if (!recorded) link.send({ type: "arrange" }); };
  canvas.addEventListener("pointercancel", letGo);
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    const panel = panelAt(e.offsetX, e.offsetY);
    if (panel) { panel.wheel(e.deltaY); dirty = true; return; }
    if (log.board.covers(e.offsetX, e.offsetY)) { log.wheel(e.deltaY); dirty = true; return; }
    if (side.board.covers(e.offsetX, e.offsetY)) { side.wheel(e.deltaY); dirty = true; return; }
    if (!over(e.offsetX, e.offsetY)) alone(), mover.push(ray(e.offsetX, e.offsetY), -Math.sign(e.deltaY) * Math.min(12, Math.abs(e.deltaY) * 0.06));
  }, { passive: false });
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());

  // A joystick. It points with the middle of the view.
  /** when it was last touched, in seconds. 0 while the mouse points */
  let steering = 0, looked = 0, shot = 0, /** what the trigger holds */ grip: { thing: Subject | undefined; since: number; far: number; carried: boolean } | undefined;
  const FLIPS = "localnet3d joystick";
  try { stick.flips = { ...stick.flips, ...JSON.parse(localStorage.getItem(FLIPS) ?? "{}") }; } catch { /* private window */ }
  const flip = (what: keyof Flips) => { stick.flips = { ...stick.flips, [what]: !stick.flips[what] }; stick.park(); try { localStorage.setItem(FLIPS, JSON.stringify(stick.flips)); } catch { /* private window */ } };
  window.addEventListener("gamepaddisconnected", () => { stick.forget(); mover.drive = undefined; grip = undefined; steering = 0; });
  const ahead = () => thingAt(stage.width() / 2, stage.height() / 2);
  const go = (to: Subject | undefined) => { if (to?.type === "host") visit(to.id); else if (to) visitLine(to.id); };
  const deeds: Record<Deed, () => void> = {
    visit: () => go(ahead() ?? selected), before: () => next(-1), next: () => next(1), home: () => flyTo(home(), far), gate: () => cross(), mark: () => markHere(), lens: () => setLens(LENSES[(LENSES.indexOf(lens) + 1) % LENSES.length]!),
    close: () => {
      // What is in the cross goes first, also if it is pinned. Else the panel that was opened last.
      const x = stage.width() / 2, y = stage.height() / 2, there = over(x, y), panel = panelAt(x, y);
      if (panel) close(panel); else if (there === search.board) search.stop(); else if (there === help.board || there === stickBoard.board) there.hide(); else if (there === log.board && log.open) { log.open = false; dirty = true; } else select(undefined);
    },
    help: () => { if (recorded && play) { play.player.toggle(); dirty = true; } else stickBoard.toggle(); },
  };
  function steer(): void {
    const pad = "getGamepads" in navigator && document.hasFocus() ? pick(navigator.getGamepads()) : undefined, now = present();
    if (stickBoard.board.visible) stickBoard.show(pad, stick.flips, flip);
    if (!pad) { mover.drive = undefined; if (grip?.carried && grip.thing) putDown(grip.thing.id); grip = undefined; return stickBoard.aim(false, false); }
    if (mover.flying) stick.park();
    const wish = stick.read(pad);
    mover.drive = wish.drive;
    if (wish.busy) steering = now;
    if (wish.drive.yaw || wish.drive.pitch || wish.drive.side || wish.drive.up || wish.drive.ahead) alone();
    for (const d of wish.deeds) deeds[d]();
    if (wish.trigger === "down") { const who = personAt(stage.width() / 2, stage.height() / 2); if (who !== undefined) { flyToPerson(who); return stickBoard.aim(true, true); } }
    if (wish.trigger === "down") { const thing = ahead(), at = thing?.type === "host" && !air ? scene?.places[thing.id] : undefined; grip = { thing, since: now, far: at ? Math.hypot(...at.map((v, i) => v - mover.pose.at[i]!)) : 0, carried: false }; }
    if (grip?.thing?.type === "host" && grip.far && wish.trigger === "held" && now - grip.since > 0.35) {
      // It hangs in front of whoever holds it, and goes where they look.
      const h = scene?.hosts[grip.thing.id], f = forward(mover.pose);
      if (h) { grip.carried = true; arrangement.hold(h.id, bounded(mover.pose.at.map((v, i) => v + f[i]! * grip!.far) as Place, beyond(h))); }
    }
    if (wish.trigger === "up" && grip) {
      if (grip.carried) putDown(grip.thing!.id);
      else if (grip.thing && now - shot < 0.45) go(grip.thing);
      else select(grip.thing);
      shot = grip.carried ? 0 : now; grip = undefined;
    }
    const on = steering > 0;
    if (on && scene && now - looked > 0.1) { looked = now; const thing = ahead(); if (!same(thing, pointed)) { pointed = thing; relabel(); } }
    stickBoard.aim(on, on && !!pointed);
  }

  window.addEventListener("keydown", (e) => {
    if (search.key(e)) return e.preventDefault();
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (recorded && play) {
      const c = play.player, packet = (by: 1 | -1) => (e.shiftKey ? play!.step(by) : c.step(by * 1000));
      const keys: Record<string, () => void> = { Space: () => { arriving = undefined; c.toggle(); }, ArrowLeft: () => packet(-1), ArrowRight: () => packet(1), Comma: () => c.faster(-1), Period: () => c.faster(1), KeyL: leave }, act = keys[e.code];
      if (act) { act(); dirty = true; return e.preventDefault(); }
    }
    if (mover.key(e.code, true)) { if (!e.code.startsWith("Shift")) alone(); if (mover.drive) steering = present(); return e.preventDefault(); }
    const act: Record<string, () => void> = {
      Escape: () => { if (drag?.host && drag.moved) letGo(); else if (help.board.visible) help.board.hide(); else if (stickBoard.board.visible) stickBoard.board.hide(); else select(undefined); }, j: () => stickBoard.toggle(), m: () => markHere(), b: () => setAir(!air), Home: () => flyTo(home(), far), Backspace: () => { mover.back(places(), GATE_AT); setSide(mover.far); }, Tab: cross,
      n: () => next(1), N: () => next(-1), "/": () => search.start(), "?": () => help.toggle(scene?.shapes),
      o: () => chooser.click(), h: () => { log.open = !log.open; dirty = true; },
      f: () => { if (selected?.type === "host") only(filter.host === selected.id ? undefined : selected.id); }, c: () => setFilter({}), p: () => { const p = panels.find((x) => same(x.subject, selected)); if (p) pin(p); },
      ...Object.fromEntries(LENSES.map((l, i) => [`${i + 1}`, () => setLens(l)])),
    };
    const f = act[e.key];
    if (f) { e.preventDefault(); f(); }
  });
  window.addEventListener("keyup", (e) => { mover.key(e.code, false); });
  window.addEventListener("blur", () => mover.release());
  window.addEventListener("resize", () => { dirty = true; if (recorded) drawEdge(); if (message) say(message); mapDots(); help.showHint(); if (help.board.visible) { help.board.hide(); help.toggle(scene?.shapes); } });

  let last = performance.now();
  engine.runRenderLoop(() => {
    const now = performance.now(), passed = (now - last) / 1000, seconds = Math.min(0.1, passed);
    last = now;
    const wasFlying = mover.flying;
    steer();
    mover.frame(seconds);
    // Flown by hand, one side ends where the other begins, with some room so that it doesn't flicker.
    if (scene && !wasFlying && !mover.flying) { const z = mover.pose.at[2]; if (following !== undefined) { /* the side is theirs */ } else if (!far && z > GATE_AT[2] + 6) setSide(true); else if (far && z < 10) setSide(false);
      if (Math.hypot(...mover.pose.at.map((v, i) => v - labeled[i]!)) > 12) relabel(); }
    if (scene && arrangement.moving) { scene = { ...scene, places: arrangement.frame(present()) }; refresh(); }
    loading?.frame(seconds, []);
    if (loading && !message) bar.update(loading, { ...buttons, live: stopLoading });
    if (play) {
      if (recorded && finger && company.you !== undefined) shared.before(play.player, company.words(present()), present(), company.you);
      play.frame(Math.min(1, passed), // the recording keeps its time, also when few pictures are drawn
        recorded ? panels.filter((p) => p.subject.type === "line").map((p) => p.subject.id) : []);
      shared.after(play.player);
      if (!loading && !message) bar.update(play, buttons);
      // Slow or paused, the pulses are the packets themselves.
      if (recorded && play.player.single !== single) { single = play.player.single; refresh(); }
      if (recorded) dirty = true;
    } else if (single) { single = false; refresh(); }
    clock = recorded && play ? play.player.moved : now / 1000;
    meet(present(), Math.min(1, passed));
    camera.position.set(...mover.pose.at);
    camera.rotation.set(mover.pose.pitch, mover.pose.yaw, 0);
    if (scene) {
      camera.computeWorldMatrix();
      space.setTransformMatrix(camera.getViewMatrix(true), camera.getProjectionMatrix(true));
      field.frame(clock);
      tunnels.frame(seconds, clock, recorded && !play?.player.playing);
      if (recorded && play) {
        const at = new Map(drawn.map((d) => [d.id, d]));
        swarm.begin();
        if (lens !== "wiring") play.under((line, forward, bytes, t) => { const d = at.get(line); if (d) swarm.add(arcPoint(d.from, d.to, forward ? t : 1 - t), bytes, d.color); });
        swarm.end();
      }
      labels.frame();
      if (dirty) {
        dirty = false;
        strip.update(air && live ? live : scene, connected, trouble, () => next(1), recorded && play ? clockText(play.player.t) : undefined);
        peopleBoard.update(company, following, recorded && finger && company.near(present()).length ? shared.on : undefined, recorded, { fly: flyToPerson, follow: follow1, rename, time: () => { shared.on = !shared.on; if (shared.on) shared.forget(); dirty = true; }, fold: () => { peopleBoard.open = !peopleBoard.open; dirty = true; } });
        side.update(scene, lines, far ? farPassing.length : passing.length - farPassing.length, lens, filter, { lens: setLens, filter: setFilter, fold: () => { side.open = !side.open; dirty = true; }, arrange, air: () => setAir(!air) }, air);
        log.update(recorded && play ? play.events : events, lastVisit, recorded && play ? play.player.t : undefined, scene.at, revisit, () => { log.open = !log.open; dirty = true; });
        for (const p of panels) {
          const { type, id } = p.subject, h = type === "host" ? scene.hosts[id] : undefined, l = lines.find((x) => x.id === id) ?? farLines.find((x) => x.id === id), last = l ?? lastLines.get(id);
          if (h && air && live) p.update(airContent(h, live, (host) => { setAir(false); visit(host); }), () => pin(p), () => close(p));
          else if (h) p.update(hostContent(h, scene, lines, act, filter.host === id), () => pin(p), () => close(p));
          else if (id === GATE) p.update(gateContent(lines, scene, act), () => pin(p), () => close(p));
          else if (last) p.update(lineContent(last, details.get(id), scene, !l, act, names, recorded ? { list: listed[id] ?? [], copied } : undefined), () => pin(p), () => close(p));
        }
      }
      const p = panels.find((x) => !x.pinned && same(x.subject, selected));
      if (p) {
        const line = drawn.find((d) => d.id === p.subject.id), at = p.subject.type === "host" ? scene.places[p.subject.id] : p.subject.id === GATE ? GATE_AT : line && arcPoint(line.from, line.to, 0.5);
        const q = at ? project(view(), at) : { x: 0, y: 0, front: false };
        p.follow(q.x, q.y, q.front, side.width, [...panels.filter((x) => x.pinned), ...(log.open ? [log] : [])]);
      }
      map.frame(mover.pose, far, (x, z) => flyTo(look([x, 22, z - 26], [x, 0, z]), far), cross, company.near(present()).filter((o) => o.p.far === far).map((o) => ({ at: o.pose.at, yaw: o.pose.yaw, ink: personInk(o.id) })));
    }
    space.render();
  });

  // For tests, and for a look from the browser's console.
  Object.assign(window, { l3d: {
    get scene() { return scene; }, get selected() { return selected && (selected.type === "host" ? scene?.hosts[selected.id]?.label : selected.id); },
    get lines() { return passing.filter((l) => l.a !== GATE); }, get farLines() { return farPassing; }, get far() { return far; }, button: () => side.button, get joystick() { return { cross: stickBoard.cross.visible, board: stickBoard.board.visible, regions: stickBoard.board.regions.map((r) => ({ x: stickBoard.board.x + r.x + r.w / 2, y: stickBoard.board.y + r.y + r.h / 2 })) }; }, get pointed() { return pointed; }, get air() { return air; }, airButton: () => side.airButton, get company() { return { you: company.you, room: finger, layout, following, shared: shared.on, board: { x: peopleBoard.board.x, y: peopleBoard.board.y, w: peopleBoard.board.w, h: peopleBoard.board.visible ? peopleBoard.board.h : 0 }, near: company.near(present()).map((o) => ({ id: o.id, name: o.p.name, state: o.p.state, sel: o.p.sel, far: o.p.far, at: o.pose.at })), others: [...company.others.values()].map((o) => o.person), marks: company.marks(present()) }; }, name: (n: string) => { company.name = n; }, fly: (at: Place, to: Place) => mover.jump(look(at, to)), get crowds() { return crowds.map((c) => c.text); }, get owners() { return owners.map((o) => [o.name, o.n]); }, get lens() { return lens; }, get filter() { return filter; }, get panels() { return panels.map((p) => ({ ...p.subject, pinned: p.pinned, x: p.board.x, y: p.board.y })); }, detail: (id: string) => details.get(id),
    lineAt: (id: string) => { const d = drawn.find((x) => x.id === id); return d && [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8, 0.9, 0.95].map((t) => project(view(), arcPoint(d.from, d.to, t))).find((p) => p.front && p.x > 0 && p.y > 0 && p.x < stage.width() && p.y < stage.height() && thingAt(p.x, p.y)?.id === id && !over(p.x, p.y)); }, get pose() { return mover.pose; }, get flying() { return mover.flying; },
    stats: () => ({ fps: engine.getFps(), draws: counter.drawCallsCounter.current, labels: labels.shown, hosts: shown.length, tunnels: tunnels.count }),
    screen: (label: string) => { const s = shown.find((x) => x.h.label === label); return s && project(view(), s.at); },
    facing: (label: string) => { const s = shown.find((x) => x.h.label === label)!, d = s.at.map((v, i) => v - mover.pose.at[i]!), l = Math.hypot(...d); return forward(mover.pose).reduce((n, v, i) => n + (v * d[i]!) / l, 0); },
    get recorded() { return recorded; }, get events() { return recorded && play ? play.events : events; }, get lastVisit() { return lastVisit; }, get log() { return { open: log.open, x: log.board.x, y: log.board.y, regions: log.board.regions.length }; }, hangUp: () => link.hangUp(), get player() { return play?.player; }, get progress() { return play?.progress; }, get packets() { return swarm.count; }, listed: (id: string) => listed[id],
    know: () => { for (const t of scene?.troubles ?? []) if (t.type === "new" && t.host) link.send({ type: "know", host: t.host }); },
    trouble: (name: string, on: boolean) => link.send({ type: "trouble", name, on }),
  } });
}

const works = (() => { try { return !!document.createElement("canvas").getContext("webgl2"); } catch { return false; } })();
if (works) start();
else note.textContent = "This browser can't show 3D graphics (WebGL 2). Try a current Chrome, Edge or Firefox, with hardware acceleration turned on.";
