/** Nagios Core's state, from its JSON pages or its files, in one shape. */
import type { State } from "../../engine/src/facts.ts";

export interface NagiosHost { name: string; address: string; parents: string[] }
export interface NagiosState { host: string; check?: string; state: State; text: string; since: number }

const note = (text: string, acknowledged: boolean, downtime: boolean) =>
  `${text}${acknowledged ? " (acknowledged)" : ""}${downtime ? " (planned downtime)" : ""}`;
const HOST_JSON: Record<number, State> = { 1: "pending", 2: "ok", 4: "critical", 8: "unknown" };
const SERVICE_JSON: Record<number, State> = { 1: "pending", 2: "ok", 4: "warning", 8: "unknown", 16: "critical" };

const state = (x: any, states: Record<number, State>, host: string, check?: string): NagiosState => ({
  host, ...(check !== undefined && { check }), state: states[x.status] ?? "unknown", since: x.last_state_change || x.last_update || 0,
  text: note(String(x.plugin_output ?? ""), !!x.problem_has_been_acknowledged, x.scheduled_downtime_depth > 0),
});

export const hostsFromJson = (d: any): NagiosHost[] =>
  Object.values<any>(d.data.hostlist).map((h) => ({ name: h.name, address: h.address, parents: h.parent_hosts ?? [] }));
export const statesFromJson = (hosts: any, services: any): NagiosState[] => [
  ...Object.values<any>(hosts.data.hostlist).map((h) => state(h, HOST_JSON, h.name)),
  ...Object.values<any>(services.data.servicelist).flatMap((list) => Object.values<any>(list).map((s) => state(s, SERVICE_JSON, s.host_name, s.description))),
];

/** How long ago Nagios wrote its state, in ms, by its own clock where possible. */
export const ageFromJson = (d: any): number => (d.result?.query_time && d.result?.last_data_update ? d.result.query_time - d.result.last_data_update : 0);
export const ageFromFile = (status: string, now: number): number => { const t = status.match(/^\s*created=(\d+)/m)?.[1]; return t ? now - Number(t) * 1000 : 0; };

/** Blocks like "define host { ... }" and "servicestatus { ... }", with each line split at the first `separator`. */
function* blocks(text: string, separator: RegExp): Generator<[string, Record<string, string>]> {
  let kind: string | undefined, fields: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (kind === undefined) {
      const m = t.match(/^(?:define )?(\w+) \{$/);
      if (m) { kind = m[1]!; fields = {}; }
    } else if (t === "}") {
      yield [kind, fields];
      kind = undefined;
    } else {
      const m = separator.exec(t);
      if (m) fields[t.slice(0, m.index)] = t.slice(m.index + m[0].length).trim();
    }
  }
}

export function hostsFromFile(objects: string): NagiosHost[] {
  const out: NagiosHost[] = [];
  for (const [kind, f] of blocks(objects, /\s+/)) if (kind === "host") out.push({ name: f.host_name!, address: f.address ?? f.host_name!, parents: f.parents ? f.parents.split(",").map((p) => p.trim()) : [] });
  return out;
}

const HOST_FILE: State[] = ["ok", "critical", "unknown"], SERVICE_FILE: State[] = ["ok", "warning", "critical", "unknown"];
export function statesFromFile(status: string): NagiosState[] {
  const out: NagiosState[] = [];
  for (const [kind, f] of blocks(status, /=/)) {
    if (kind !== "hoststatus" && kind !== "servicestatus") continue;
    const service = kind === "servicestatus";
    out.push({
      host: f.host_name!, ...(service && { check: f.service_description! }), state: f.has_been_checked === "0" ? "pending" : (service ? SERVICE_FILE : HOST_FILE)[Number(f.current_state)] ?? "unknown",
      text: note(f.plugin_output ?? "", f.problem_has_been_acknowledged === "1", Number(f.scheduled_downtime_depth) > 0), since: Number(f.last_state_change) * 1000,
    });
  }
  return out;
}
