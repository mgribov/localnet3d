/** What is this host, and how is it? */
import { INTERNET } from "../../../engine/src/identity.ts";
import type { Line } from "../../../engine/src/lines.ts";
import { GATE } from "../../../engine/src/lines.ts";
import type { Host } from "../../../engine/src/picture.ts";
import { KIND_WORDS } from "../../../engine/src/shapes.ts";
import type { Scene } from "../../../engine/src/scene.ts";
import { INK, checkInk, kindInk, stateInk, troubleInk } from "../colors.ts";
import { icon } from "../icons.ts";
import { ago, speedText } from "../words.ts";
import { wrap, write } from "./board.ts";
import type { Region } from "./board.ts";
import { W } from "./panel.ts";
import type { Act, Content } from "./panel.ts";

const STATE: Record<Host["state"], string> = { ok: "all checks fine", warning: "warning", critical: "critical", down: "down", unknown: "state unknown", unwatched: "not monitored" };

export function hostContent(h: Host, scene: Scene, lines: Line[], act: Act, only: boolean): Content {
  const titles = new Map(scene.layers.map((l) => [l.source, l.title])), ink = stateInk(h);
  return {
    title: h.label, sub: `${KIND_WORDS[h.kind]}, ${STATE[h.state]}${h.stale ? ", but this is old" : ""}`, ink, look: [h, scene.ports, scene.troubles.filter((t) => t.host === h.id), only, talks(h, scene, lines).map((l) => [l.other, l.kind, l.rate, l.stale])],
    draw(g, top) {
      const regions: Region[] = [];
      let y = top + 6;
      const row = (name: string, value: string, color: string = INK.text) => {
        const list = wrap(g, value, W - 150);
        y += 22;
        write(g, name, 18, y, { size: 14, color: INK.dim, wide: 104 });
        list.forEach((l, i) => { if (i) y += 19; write(g, l, 128, y, { color, wide: W - 146 }); });
      };
      const rule = () => { y += 16; g.fillStyle = INK.line; g.fillRect(18, y, W - 36, 1); };
      const news = scene.troubles.filter((t) => t.type === "new" && t.host === h.id);
      if (news.length) {
        for (const t of news) for (const l of wrap(g, `${t.text}, since ${ago(scene.at - t.since)}.${h.madeUp && t.id.startsWith("new") ? " It makes up its hardware address, as phones do for privacy, so it may be an old acquaintance." : ""}`, W - 36, 14)) { y += 19; write(g, l, 18, y, { size: 14, color: troubleInk.new }); }
        y += 27;
        if (act.know) { const w = write(g, "I know this one", 18, y, { weight: 600, color: INK.cyan }); g.fillRect(18, y + 3, w, 1); regions.push({ x: 12, y: y - 18, w: w + 12, h: 26, act: () => act.know!(h.id) }); }
        y += 6;
      }
      if (h.stateText && h.state === "down") row("Problem", h.stateText, INK.red);
      if (h.names.length > 1 || (h.private && h.names.length)) row("Names", h.names.slice(0, 4).join(", "));
      if (h.addresses.length) row("Address", h.addresses.slice(0, 4).join(", ") + (h.addresses.length > 4 ? ` and ${h.addresses.length - 4} more` : ""));
      if (h.macs.length) row("Hardware", h.macs.slice(0, 2).join(", ") + (h.madeUp ? " (made up for privacy, may change)" : ""));
      if (h.owner) row("Owner", h.owner);
      if (h.maker) row("Maker", h.maker);
      if (h.why && h.kind !== "unknown") row("Known by", h.why);
      row("Traffic", `${speedText(h.rate.in)} in, ${speedText(h.rate.out)} out`);
      if (h.serves.length) row("Serves", h.serves.slice(0, 10).map((s) => `${s.protocol.split(".")[0]} ${s.port}`).join(", "));
      if (h.port) row("Switch port", `${h.port.port}, ${h.port.up ? speedText(h.port.speed) : "no link"}${h.port.errors ? `, ${h.port.errors} errors in the last hour` : ""}`, scene.troubles.some((t) => t.type === "link" && t.host === h.id) ? INK.amber : INK.text);
      if (h.port?.rate) row("On its cable", `${speedText(h.port.rate.in)} in, ${speedText(h.port.rate.out)} out${hidden(h) ? `. ${speedText(hidden(h))} of it is with hosts nobody reports` : ""}`);
      if (h.behind && scene.hosts[h.behind]) row("Reached by", scene.hosts[h.behind]!.label);
      if (h.unanswered) { row("Answered", "never. Somebody asked for this address, but nothing came back, so there may be nobody"); const who = (h.askedBy ?? []).flatMap((id) => (scene.hosts[id] ? [scene.hosts[id]!.label] : [])); if (who.length) row("Asked for by", who.join(", ")); }
      if (h.vain?.length) row("No answer", `asked ${h.vain.length === 1 ? "an address" : "addresses"} outside of your networks, where nobody answers: ${h.vain.slice(0, 6).map((v) => `${v.address}${v.port ? ` port ${v.port}` : ""}`).join(", ")}${h.vain.length > 6 ? ` and ${h.vain.length - 6} more` : ""}, last ${ago(scene.at - Math.max(...h.vain.map((v) => v.last)))} ago`);
      row("First seen", `${ago(scene.at - h.first)} ago${h.faded ? `, silent for ${ago(scene.at - h.last)}` : ""}`);


      for (const a of h.about ?? []) {
        rule();
        y += 22;
        write(g, `${titles.get(a.source) ?? a.source}${a.stale ? ", old" : ""}`, 18, y, { size: 14, color: a.stale ? INK.gray : INK.cyan });
        // It can be there twice, by two ways. As long as one of them works, it is reachable.
        if (a.away !== undefined && h.about!.every((o) => o.source !== a.source || o.air || o.away !== undefined)) row("Reachable", `no, for ${ago(scene.at - a.away)}`, INK.amber);
        if (a.room) row("Room", a.room);
        if (a.model) row("Model", a.model);
        if (a.version || a.update) row("Firmware", [a.version, a.update && (a.update === "waiting" ? "an update is waiting" : `${a.update} is waiting`)].filter(Boolean).join(", "));
        for (const v of a.values) row(v.name, v.value, a.stale ? INK.gray : INK.text);
      }

      const mine = talks(h, scene, lines).sort((a, b) => b.rate - a.rate);
      if (mine.length) {
        rule();
        y += 22;
        write(g, "Talks to", 18, y, { size: 14, color: INK.dim });
        const text = only ? "show everything" : "only this host", wide = write(g, text, W - 18, y, { size: 14, color: INK.cyan, align: "right" });
        regions.push({ x: W - 24 - wide, y: y - 16, w: wide + 12, h: 22, act: () => act.only(only ? undefined : h.id) });
        for (const l of mine.slice(0, 7)) {
          const other = l.other, top3 = [...new Set(l.protocols.map((p) => p.protocol.split(".").at(-1)!))].slice(0, 2).join(", ");
          y += 23;
          icon(g, l.kind, 26, y - 5, 14, l.stale ? INK.gray : kindInk[l.kind]);
          write(g, other === GATE ? "Internet" : scene.hosts[other]?.label ?? "?", 42, y, { wide: 142 });
          write(g, top3, 190, y, { size: 14, color: INK.dim, wide: 105 });
          write(g, speedText(l.rate), W - 18, y, { size: 14, align: "right" });
          regions.push({ x: 12, y: y - 17, w: W - 24, h: 23, act: () => (l.open ? act.open(l.open) : act.visit(l.other)) });
        }
        if (mine.length > 7) { y += 21; write(g, `and ${mine.length - 7} more`, 42, y, { size: 14, color: INK.dim }); }
      }

      const ports = Object.values(scene.ports).filter((p) => p.device === h.id).sort((a, b) => a.port - b.port);
      if (ports.length) {
        rule();
        for (const p of ports) {
          y += 22;
          const ink = p.stale ? INK.gray : p.errors || scene.troubles.some((t) => t.type === "link" && p.hosts.length === 1 && t.host === p.hosts[0]) ? INK.amber : p.up ? INK.text : INK.dim;
          write(g, `Port ${p.port}`, 18, y, { size: 14, color: INK.dim });
          write(g, p.up ? speedText(p.speed) : "no link", 80, y, { size: 14, color: ink, wide: 80 });
          write(g, !p.hosts.length ? "" : p.hosts.length === 1 ? scene.hosts[p.hosts[0]!]?.label ?? "?" : `${p.hosts.length} hosts`, 166, y, { size: 14, color: ink, wide: 118 });
          write(g, p.errors ? `${p.errors} errors` : p.rate ? speedText(p.rate.in + p.rate.out) : "", W - 18, y, { size: 14, color: ink, align: "right" });
          if (p.hosts.length === 1) regions.push({ x: 12, y: y - 16, w: W - 24, h: 22, act: () => act.visit(p.hosts[0]!) });
        }
      }

      if (h.checks.length) {
        rule();
        const bad = (s: string) => (s === "ok" || s === "pending" ? 1 : 0);
        for (const c of [...h.checks].sort((a, b) => bad(a.state) - bad(b.state) || a.name.localeCompare(b.name))) {
          y += 22;
          g.fillStyle = h.stale ? INK.gray : checkInk[c.state]!;
          g.beginPath(); g.arc(24, y - 5, 4, 0, 7); g.fill();
          write(g, c.name, 36, y, { size: 14, color: bad(c.state) ? INK.dim : checkInk[c.state]!, wide: 122 });
          const lines = wrap(g, c.text || c.state, W - 184, 14).slice(0, bad(c.state) ? 1 : 3);
          lines.forEach((l, i) => { if (i) y += 18; write(g, l, 166, y, { size: 14, wide: W - 184 }); });
        }
      }
      y += 26;
      const from = Object.entries(h.sources).sort((a, b) => b[1] - a[1]).map(([s, at]) => `${titles.get(s) ?? s}${scene.at - at < 3000 ? "" : `, ${ago(scene.at - at)} ago`}`);
      for (const l of wrap(g, `From ${from.join("; ")}`, W - 36, 14)) { write(g, l, 18, y, { size: 14, color: INK.dim }); y += 18; }
      return { end: y, regions };
    },
  };
}
/** With whom, and which panel tells more. For an internet host these are the hosts here, whose tunnels share its line. */
function talks(h: Host, scene: Scene, lines: Line[]): { other: string; open?: string; rate: number; kind: Line["kind"]; protocols: Line["protocols"]; stale: boolean }[] {
  if (h.group !== INTERNET) return lines.filter((l) => l.a === h.id || l.b === h.id).map((l) => ({ ...l, other: l.a === h.id ? l.b : l.a, open: l.id, rate: l.rateAB + l.rateBA }));
  return Object.values(scene.tunnels).filter((t) => t.a === h.id || t.b === h.id).map((t) => ({ ...t, other: t.a === h.id ? t.b : t.a, rate: t.rateAB + t.rateBA })).map((t) => ({ ...t, ...(scene.hosts[t.other]?.group !== INTERNET && { open: `${GATE}|${h.id}` }) })); // two internet hosts have no line
}
/** What its cable carries beyond the conversations that are known. Little of it is only the overhead of packets. */
function hidden(h: Host): number {
  const all = (h.port?.rate?.in ?? 0) + (h.port?.rate?.out ?? 0), rest = all - h.rate.in - h.rate.out;
  return rest > 200_000 && rest > all * 0.2 ? rest : 0;
}
