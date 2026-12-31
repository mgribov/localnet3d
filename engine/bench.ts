/** How long one update takes with a busy network: 60 hosts, 500 conversations every 5 seconds for 15 minutes. */
import { engine, flow } from "./src/testing.ts";
const e = engine(), times: number[] = [];
for (let s = 0; s < 180; s++) {
  const at = 1_800_000_000_000 + s * 5000;
  const facts = Array.from({ length: 500 }, (_, i) => flow(`192.168.7.${1 + (i % 60)}:${2000 + i}`, i % 3 ? `203.0.113.${i % 200 + 1}:443` : `192.168.7.${1 + ((i * 7) % 59)}:53`, { at, from: at - 5000, to: at }));
  const start = performance.now();
  e.apply(facts, at);
  e.tick(at);
  e.picture();
  times.push(performance.now() - start);
}
times.sort((a, b) => a - b);
console.log(`median ${times[90]!.toFixed(1)} ms, slowest 5% ${times[171]!.toFixed(1)} ms, picture ${(JSON.stringify(e.picture()).length / 1024).toFixed(0)} KB, ${Object.keys(e.picture().tunnels).length} tunnels`);
