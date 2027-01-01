/** Every kind of input. A new one only has to be added here. */
import type { InputModule } from "../engine/src/input.ts";
import bluetooth from "./bluetooth/index.ts";
import demo from "./demo/index.ts";
import discover from "./discover/index.ts";
import homeassistant from "./homeassistant/index.ts";
import leases from "./leases/index.ts";
import nagios from "./nagios/index.ts";
import listen from "./listen/index.ts";
import netflow from "./netflow/index.ts";
import ntopng from "./ntopng/index.ts";
import snmp from "./snmp/index.ts";

export const INPUTS: Record<string, InputModule> = Object.fromEntries([discover, ntopng, netflow, listen, nagios, snmp, homeassistant, bluetooth, leases, demo].map((m) => [m.type, m as InputModule]));
