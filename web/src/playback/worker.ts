import { Desk } from "./desk.ts";
import type { ToWorker } from "./messages.ts";

const desk = new Desk((m) => self.postMessage(m));
self.onmessage = ({ data }: MessageEvent<ToWorker>) => { if (data.type === "open") void desk.open(data); else desk.ask(data); };
