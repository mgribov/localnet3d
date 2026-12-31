/** What exactly are these two exchanging? */
import { GATE } from "../../../engine/src/lines.ts";
import type { Line, LineDetail } from "../../../engine/src/lines.ts";
import type { Scene } from "../../../engine/src/scene.ts";
import { INK, STALE, checkInk, kindInk, stateInk, troubleInk } from "../colors.ts";
import { KIND_NAMES } from "../filter.ts";
import { icon } from "../icons.ts";
import type { ListedPacket } from "../playback/messages.ts";
import { wiresharkFilter } from "../playback/wireshark.ts";
import { ago, bytesText, speedText } from "../words.ts";
import { wrap, write } from "./board.ts";
import type { Pen, Region } from "./board.ts";
import { W } from "./panel.ts";
import type { Act, Content } from "./panel.ts";

const STEP = 5000, CHART = { x: 18, w: W - 36, h: 104 };
const nice = (v: number) => { const p = 10 ** Math.floor(Math.log10(Math.max(1000, v))); return [1, 2, 5, 10].map((k) => k * p).find((x) => x >= v) ?? v; };

/** Speed each way over the last 10 minutes: up is one direction, down the other, on one scale. */
function chart(g: Pen, top: number, history: LineDetail["history"], names: [string, string], hover: { x: number; y: number } | undefined): void {
  const { x, w, h } = CHART, middle = top + h / 2, most = nice(Math.max(1000, ...history.flat())), k = (h / 2 - 4) / most, at = (i: number) => x + (i / (history.length - 1)) * w;
  const inks = [kindInk.web, kindInk.names];
  g.strokeStyle = INK.line; g.lineWidth = 1;
  for (const y of [middle - most * k, middle, middle + most * k]) { g.beginPath(); g.moveTo(x, Math.round(y) + 0.5); g.lineTo(x + w, Math.round(y) + 0.5); g.stroke(); }
  for (const side of [0, 1] as const) {
    const y = (i: number) => middle + (side ? 1 : -1) * history[i]![side] * k;
    g.beginPath(); g.moveTo(at(0), middle);
    history.forEach((_, i) => g.lineTo(at(i), y(i)));
    g.lineTo(at(history.length - 1), middle); g.closePath();
    g.globalAlpha = 0.25; g.fillStyle = inks[side]!; g.fill(); g.globalAlpha = 1;
    g.beginPath(); history.forEach((_, i) => (i ? g.lineTo(at(i), y(i)) : g.moveTo(at(i), y(i))));
    g.strokeStyle = inks[side]!; g.lineWidth = 2; g.stroke();
  }
  write(g, `${speedText(most)}`, x + w, top - 1, { size: 12, color: INK.dim, align: "right" });
  write(g, "10 minutes ago", x, top + h + 14, { size: 12, color: INK.dim });
  write(g, "now", x + w, top + h + 14, { size: 12, color: INK.dim, align: "right" });
  const tag = (y: number, side: 0 | 1, i?: number) => { g.fillStyle = inks[side]!; g.fillRect(x, y - 10, 10, 10); write(g, `${names[side]}${i === undefined ? "" : `: ${speedText(history[i]![side])}`}`, x + 15, y, { size: 13, wide: w - 90 }); };
  const i = hover && hover.x >= x && hover.x <= x + w && hover.y >= top - 6 && hover.y <= top + h + 6 ? Math.round(((hover.x - x) / w) * (history.length - 1)) : undefined;
  tag(top - 1, 0, i); tag(top + h - 1, 1, i);
  if (i === undefined) return;
  g.strokeStyle = INK.dim; g.lineWidth = 1;
  g.beginPath(); g.moveTo(at(i), top + 2); g.lineTo(at(i), top + h - 2); g.stroke();
  for (const side of [0, 1] as const) { g.beginPath(); g.arc(at(i), middle + (side ? 1 : -1) * history[i]![side] * k, 4, 0, 7); g.fillStyle = inks[side]!; g.fill(); g.strokeStyle = "#03070c"; g.lineWidth = 2; g.stroke(); }
  write(g, `${ago((history.length - 1 - i) * STEP)} ago`, x + w / 2, top + h + 14, { size: 12, align: "center" });
}

export function lineContent(line: Line, detail: LineDetail | undefined, scene: Scene, gone: boolean, act: Act, /** labels, also of hosts that aren't there now */ labels: Map<string, string>, /** in playback: the packets around this moment */ packets?: { list: ListedPacket[]; copied: boolean }): Content {
  const name = (id: string) => (id === GATE ? "Internet" : scene.hosts[id]?.label ?? labels.get(id) ?? "?"), far = line.a === GATE, a = far ? "Hosts here" : name(line.a), b = name(line.b), gate = far || line.b === GATE;
  const spike = scene.troubles.find((t) => t.type === "spike" && t.line === line.id);
  const state = gone ? (packets ? "nothing at this moment" : "nothing for a minute") : line.stale ? "old, its source has stopped" : line.rateAB + line.rateBA ? speedText(line.rateAB + line.rateBA) : "quiet now", quiet = gone || line.stale;
  return {
    title: far ? `${b} and hosts here` : `${a} and ${b}`, sub: `${KIND_NAMES[line.kind]}, ${state}`, ink: quiet ? STALE : kindInk[line.kind], look: [line, detail, spike, gone, Math.floor(scene.at / 5000), packets && [scene.at, packets.list.length, packets.list[0]?.at, packets.copied]],
    draw(g, top, hover) {
      const regions: Region[] = [];
      let y = top + 24;
      if (spike) { for (const l of wrap(g, `Spike since ${ago(scene.at - spike.since)}. ${spike.text}`, W - 36, 14)) { write(g, l, 18, y - 4, { size: 14, color: troubleInk.spike }); y += 19; } y += 6; }
      if (!detail) { write(g, gone ? (packets ? "These two don't talk at this moment." : "This conversation has ended.") : "Loading ...", 18, y, { color: INK.dim }); return { end: y, regions }; }
      chart(g, y, detail.history, [far ? `here to ${b}` : `${a} to ${b}`, far ? `${b} to here` : `${b} to ${a}`], hover);
      y += CHART.h + 26;
      const row = (kind: Line["kind"], left: string, middle: string, right: string, under: string | undefined, click: { x: number; w: number; act(): void }[] = []) => {
        y += 24;
        icon(g, kind, 26, y - 5, 14, quiet ? INK.gray : kindInk[kind]);
        write(g, left, 42, y, { wide: 112, color: click.length ? INK.cyan : INK.text });
        write(g, middle, 160, y, { size: 14, wide: 132, color: click.length > 1 ? INK.cyan : INK.text });
        write(g, right, W - 18, y, { size: 14, align: "right", wide: 88 });
        for (const c of click) regions.push({ x: c.x, y: y - 17, w: c.w, h: 22, act: c.act });
        if (under) { y += 17; write(g, under, 42, y, { size: 13, color: INK.dim, wide: W - 60 }); }
      };
      if (gate) { // who, before what
        const with_ = new Map<string, { kind: Line["kind"]; rate: number; bytes: number }>();
        for (const c of detail.conversations) { const p = with_.get(c.with) ?? { kind: c.kind, rate: 0, bytes: 0 }; p.rate += c.rateAB + c.rateBA; p.bytes += c.bytesAB + c.bytesBA; with_.set(c.with, p); }
        const list = [...with_].sort((p, q) => q[1].rate - p[1].rate || q[1].bytes - p[1].bytes);
        y += 20; write(g, `${far ? "Hosts here that talk to it" : "Partners on the internet"}: ${detail.partners}`, 18, y, { size: 14, color: INK.dim });
        for (const [id, p] of list.slice(0, 8)) row(p.kind, "", "", speedText(p.rate), undefined), write(g, name(id), 42, y, { wide: 160 }), write(g, bytesText(p.bytes), 292, y, { size: 14, color: INK.dim, align: "right" });
        y += 12;
      }
      if (packets) {
        y += 20; write(g, "Packets around this moment", 18, y, { size: 14, color: INK.dim });
        const text = packets.copied ? "copied" : "copy Wireshark filter", wide = write(g, text, W - 18, y, { size: 14, color: INK.cyan, align: "right" });
        regions.push({ x: W - 24 - wide, y: y - 16, w: wide + 12, h: 22, act: () => act.copy(wiresharkFilter(far ? GATE : scene.hosts[line.a], !far && gate ? GATE : scene.hosts[line.b])) });
        const next = packets.list.findIndex((p) => p.at > scene.at), here = next < 0 ? packets.list.length : next, from = Math.max(0, here - 9);
        if (!packets.list.length) { y += 22; write(g, "none near it", 42, y, { size: 14, color: INK.dim }); }
        packets.list.slice(from, here + 4).forEach((p, i) => {
          const now = from + i < here, ink = now ? INK.text : INK.dim, off = (p.at - scene.at) / 1000;
          y += 20;
          if (from + i === here) { g.fillStyle = INK.amber; g.fillRect(18, y - 15, W - 36, 1); }
          write(g, `${off > 0 ? "+" : "−"}${Math.abs(off).toFixed(3)}`, 76, y, { size: 13, color: ink, align: "right" });
          write(g, p.forward ? "→" : "←", 84, y, { size: 13, color: p.forward ? kindInk.web : kindInk.names });
          const what = p.line || [p.protocol, p.flags].filter(Boolean).join(" ");
          write(g, `${p.portA === undefined ? "" : p.forward ? `${p.portA}→${p.portB}  ` : `${p.portB}→${p.portA}  `}${what}${gate ? `, ${name(p.with)}` : ""}`, 104, y, { size: 13, color: ink, wide: W - 104 - 66 });
          write(g, `${p.size} B`, W - 18, y, { size: 13, color: ink, align: "right" });
        });
        y += 10;
      }
      y += 20; write(g, `Conversations: ${detail.total}`, 18, y, { size: 14, color: INK.dim });
      for (const c of detail.conversations) {
        const ports = c.portA === undefined ? c.transport : c.opener === "b" ? `${c.portA} ← ${c.portB}` : c.opener === "a" ? `${c.portA} → ${c.portB}` : `${c.portA} - ${c.portB}`;
        const guess = c.opener === "b" ? c.portA : c.opener === "a" ? c.portB : c.portA !== undefined && c.portB !== undefined ? Math.min(c.portA, c.portB) : undefined, server = guess !== undefined && line.parts.some((p) => p.port === guess) ? guess : undefined; // only what the filter knows can be filtered
        row(c.kind, c.protocol === "Unknown" ? "not recognized" : c.protocol, ports, speedText(c.rateAB + c.rateBA), `${gate ? name(c.with) : `${c.transport}, for ${ago(scene.at - c.first)}`}, ${bytesText(c.bytesAB)} there, ${bytesText(c.bytesBA)} back`,
          [{ x: 12, w: 144, act: () => act.filter({ protocol: c.protocol }) }, ...(server === undefined ? [] : [{ x: 158, w: 134, act: () => act.filter({ port: server }) }])]);
      }
      if (detail.total > detail.conversations.length) { y += 24; write(g, `and ${detail.total - detail.conversations.length} more, quieter ones`, 42, y, { size: 14, color: INK.dim }); }
      return { end: y, regions };
    },
  };
}

/** The gate itself: who is talking to the internet? */
export function gateContent(lines: Line[], scene: Scene, act: Act): Content {
  const check = Object.values(scene.hosts).find((h) => h.gate);
  const mine = lines.filter((l) => l.b === GATE).sort((p, q) => q.rateAB + q.rateBA - p.rateAB - p.rateBA), out = mine.reduce((n, l) => n + l.rateAB, 0), back = mine.reduce((n, l) => n + l.rateBA, 0);
  return {
    title: "Internet", sub: mine.length && mine.every((l) => l.stale) ? "old, its source has stopped" : `${speedText(back)} in, ${speedText(out)} out`, ink: mine.length && mine.every((l) => l.stale) ? STALE : check ? stateInk(check) : INK.cyan, look: [mine, check],
    draw(g, top) {
      const regions: Region[] = [];
      let y = top + 22;
      if (check) {
        for (const c of [...(check.own ? [{ name: "connection", state: check.own, text: check.stateText ?? check.own }] : []), ...check.checks]) { g.fillStyle = check.stale ? INK.gray : checkInk[c.state]!; g.beginPath(); g.arc(24, y - 5, 4, 0, 7); g.fill(); write(g, c.name, 36, y, { size: 14, color: INK.dim, wide: 110 }); write(g, c.text || c.state, 150, y, { size: 14, wide: W - 168 }); y += 22; }
        y += 8;
      }
      write(g, mine.length ? `Hosts here that talk to it: ${mine.length}` : "Nobody reports any traffic to the internet.", 18, y, { size: 14, color: INK.dim, wide: W - 36 });
      for (const l of mine) {
        y += 23;
        icon(g, l.kind, 26, y - 5, 14, l.stale ? INK.gray : kindInk[l.kind]);
        write(g, scene.hosts[l.a]?.label ?? "?", 42, y, { wide: 160 });
        write(g, `${l.count}`, 250, y, { size: 14, color: INK.dim, align: "right" });
        write(g, speedText(l.rateAB + l.rateBA), W - 18, y, { size: 14, align: "right" });
        regions.push({ x: 12, y: y - 17, w: W - 24, h: 23, act: () => act.open(l.id) });
      }
      return { end: y, regions };
    },
  };
}
