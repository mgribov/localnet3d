/** Which shape stands for which kind of host. How a shape looks is up to the page. */
import type { HostKind } from "./facts.ts";

export const SHAPE_NAMES = ["large-diamond", "diamond", "tower", "discs", "dome", "cube", "tile", "screen", "box", "cylinder", "cone", "sphere", "pyramid"] as const;
export type ShapeName = (typeof SHAPE_NAMES)[number];
export type Shapes = Record<HostKind, ShapeName>;

export const USUAL: Shapes = { router: "large-diamond", web: "diamond", server: "tower", storage: "discs", network: "dome", computer: "cube", phone: "tile", media: "screen", printer: "box", home: "cylinder", camera: "cone", internet: "sphere", unknown: "pyramid" };
/** Several of them, in short. */
export const KINDS_WORDS: Record<HostKind, string> = { router: "Routers", web: "Web", server: "Servers", storage: "Storage", network: "Network", computer: "Computers", phone: "Phones", media: "Media", printer: "Printers", home: "Smart home", camera: "Cameras", internet: "Internet", unknown: "Unknown" };
export const KIND_WORDS: Record<HostKind, string> = { router: "Router", web: "Web server", server: "Server", storage: "Storage", network: "Network device", computer: "Computer", phone: "Phone or tablet", media: "TV, console or speaker", printer: "Printer", home: "Smart home device", camera: "Camera", internet: "Internet host", unknown: "Unknown device" };
