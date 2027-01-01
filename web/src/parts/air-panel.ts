/** What is known of something that is heard over Bluetooth. */
import type { Host } from "../../../engine/src/picture.ts";
import type { Scene } from "../../../engine/src/scene.ts";
import { WHAT } from "../air.ts";
import { INK } from "../colors.ts";
import { ago } from "../words.ts";
import { wrap, write } from "./board.ts";
import type { Region } from "./board.ts";
import { W } from "./panel.ts";
import type { Content } from "./panel.ts";

export function airContent(h: Host, live: Scene, home: (host: string) => void): Content {
  const n = live.nearby[h.id], title = (id: string) => live.ears.find((e) => e.id === id)?.title ?? id, count = Object.values(live.nearby).filter((x) => x.heard.some((y) => y.ear === h.id)).length, host = n?.host ? live.hosts[n.host] : undefined;
  return {
    title: h.label, sub: n ? `Bluetooth, ${WHAT[n.kind][0]}${h.stale ? ", but this is old" : ""}` : `listens for Bluetooth, hears ${count} device${count === 1 ? "" : "s"}${h.stale ? ", but has stopped" : ""}`, ink: h.stale ? INK.gray : INK.cyan, look: [h.label, n, count, h.stale, host?.label, Math.floor((live.at - h.first) / 5000)],
    draw(g, top) {
      const regions: Region[] = [];
      let y = top + 6;
      const row = (name: string, value: string, color: string = INK.text) => { const list = wrap(g, value, W - 150); y += 22; write(g, name, 18, y, { size: 14, color: INK.dim, wide: 104 }); list.forEach((l, i) => { if (i) y += 19; write(g, l, 128, y, { color, wide: W - 146 }); }); };
      if (!n) { for (const l of wrap(g, "Devices stand around it, closer the stronger it hears them. Walls and pockets weaken a signal, so that is no distance in meters. Who is connected with whom can't be heard.", W - 36, 14)) { y += 19; write(g, l, 18, y, { size: 14, color: INK.dim }); } return { end: y + 20, regions }; }
      if (n.name && n.name !== h.label) row("Calls itself", n.name);
      if (n.maker) row("Maker", n.maker);
      if (n.model) row("Model", n.model);
      if (n.room) row("Room", n.room);
      for (const x of n.heard) row(`At ${title(x.ear)}`, x.rssi === undefined ? "is there" : `${x.rssi} dBm, ${x.rssi >= -50 ? "strong" : x.rssi >= -70 ? "medium" : "weak"}`);
      for (const v of n.values) row(v.name, v.value);
      if (n.beacon) row("Beacon", n.beacon);
      if (n.changing) row("Address", "changes every few minutes, so that nobody can recognize it. It may have been here before");
      row("Heard for", ago(live.at - n.first));
      if (host) { y += 30; const w = write(g, `On the network: ${host.label}`, 18, y, { weight: 600, color: INK.cyan, wide: W - 36 }); g.fillRect(18, y + 3, w, 1); regions.push({ x: 12, y: y - 18, w: w + 12, h: 26, act: () => home(host.id) }); }
      return { end: y + 20, regions };
    },
  };
}
