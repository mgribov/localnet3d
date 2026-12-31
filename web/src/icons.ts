/** Icons of the kinds of communication, from Font Awesome Free (CC BY 4.0, https://fontawesome.com/license/free). */
import { faBrain } from "@fortawesome/free-solid-svg-icons/faBrain";
import { faChartLine } from "@fortawesome/free-solid-svg-icons/faChartLine";
import { faEllipsis } from "@fortawesome/free-solid-svg-icons/faEllipsis";
import { faEnvelope } from "@fortawesome/free-solid-svg-icons/faEnvelope";
import { faFolder } from "@fortawesome/free-solid-svg-icons/faFolder";
import { faGlobe } from "@fortawesome/free-solid-svg-icons/faGlobe";
import { faHouse } from "@fortawesome/free-solid-svg-icons/faHouse";
import { faPlay } from "@fortawesome/free-solid-svg-icons/faPlay";
import { faSignsPost } from "@fortawesome/free-solid-svg-icons/faSignsPost";
import { faTerminal } from "@fortawesome/free-solid-svg-icons/faTerminal";
import type { Kind } from "../../engine/src/kinds.ts";

const ICONS: Record<Kind, { icon: readonly unknown[] }> = { web: faGlobe, names: faSignsPost, mail: faEnvelope, files: faFolder, remote: faTerminal, media: faPlay, ai: faBrain, home: faHouse, monitoring: faChartLine, other: faEllipsis } as never;
const paths = new Map<Kind, Path2D>();

/** Draws an icon in a square with its middle at x, y. */
export function icon(g: CanvasRenderingContext2D, kind: Kind, x: number, y: number, size: number, color: string): void {
  const [wide, high] = ICONS[kind].icon as [number, number], path = String((ICONS[kind].icon as unknown[])[4]), k = size / Math.max(wide, high);
  let p = paths.get(kind);
  if (!p) paths.set(kind, (p = new Path2D(path)));
  g.save();
  g.translate(x - (wide * k) / 2, y - (high * k) / 2);
  g.scale(k, k);
  g.fillStyle = color;
  g.fill(p);
  g.restore();
}
