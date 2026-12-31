# Architecture

One Node program in TypeScript, without a build step for the server: Node runs the files directly. Only the page is built, with Vite.

```
 sources              inputs/            engine/              server/                 web/
 ntopng, Nagios  ->   turn data    ->    who is who,    ->    sends the scene,  ->    draws it, with
 NetFlow, SNMP,       into facts         tunnels, health,     then only changes,      Babylon.js
 tcpdump ...                             trouble, places      over a WebSocket
```

| Folder | |
|---|---|
| `engine/src/` | everything that is known about the network, as plain functions and classes. No clock, no files, no network |
| `inputs/` | one folder for each source of data, and `lib/` for what they share |
| `server/src/` | settings, storage in SQLite, login, HTTPS, the live connection, `doctor` |
| `setup/src/` | the questions of setup |
| `web/src/` | the page: `space/` is drawn in 3D, `parts/` are boards with text, `playback/` plays captures in a worker |
| `e2e/` | tests in a real browser, against the demo |
| `deploy/`, `scripts/` | the packages, and tools |

## How data flows

1. An input reports **facts** ([`engine/src/facts.ts`](../engine/src/facts.ts)): this address has this name, A and B exchanged this much between two times, this check failed.
2. The engine joins what belongs to one device (`identity.ts`), adds up tunnels (`traffic.ts`), collects health (`health.ts`) and ports (`ports.ts`), and makes a
   **picture** of it (`picture.ts`).
3. `watch.ts` looks for what is unusual: spikes, new devices, changed links.
4. `layout.ts` gives every host a place. Hosts of one shape and group stand together, and one that was moved by hand stays there. Internet hosts are grouped by
   owner, behind the gate.
5. `server/src/runner.ts` keeps all of it running. `web.ts` sends a whole scene to a new page, then twice a second what changed (`scene.ts`).
6. `together.ts`, if it is turned on, passes on what pages say about where their people are ([`engine/src/people.ts`](../engine/src/people.ts)). It understands none of it. Smooth movement, one
   moment for everybody in a recording, and all drawing happen in the page (`web/src/together.ts`).
7. The page draws scenes. A capture is read in the browser by the same engine, which is why it looks the same.

## Rules

- **It only looks.** No code changes anything on the network or in a source. The page can only change localnet3d's own picture: known devices and places.
- **Nothing is sent before a yes** in setup. Then at most 50 packets a second, 1024 addresses, and no password is ever guessed.
- **Contents of packets** are never stored, logged or shown.
- **Passwords** never reach the page, a log or an error. Inputs list theirs in `secrets`, and messages about settings never quote a value.
- **Old data looks old.** When a source stops, what it said turns gray.
- **Only inputs know sources.** Nothing outside of `inputs/NAME/` mentions one, except setup and doctor for `discover`.
- **The engine has no clock.** Time is passed in, so that a recording and a test work like live.
- **Things stay where they are,** so that people learn where to look.
- **The page fetches nothing** from other sites, and works without the internet.
- **Visitors** never learn each other's address, neither from the page nor from the map (`server/src/visitors.ts`).
- **Private devices** are shown by a neutral label everywhere, except in their own panel.
- **Damaged or hostile data** must not stop it or fill the memory: everything that can grow has a limit.

## A new data source

Everything that brings in data is an input: one folder in `inputs/`.

1. Start from [`inputs/testing/toy.ts`](../inputs/testing/toy.ts), the smallest one that works. It reports made-up traffic a minute late.
2. Declare what it provides, its settings, which of them are secret, and how setup asks for and tests them ([`engine/src/input.ts`](../engine/src/input.ts)).
3. In `run`, call `emit` with facts until `stop` is aborted. If the source fails, throw an error that says what to do. The server shows it and tries again
   later. Traffic is always an amount between two times, never a running total.
4. Add it to [`inputs/index.ts`](../inputs/index.ts), and describe its settings in [configuration.md](configuration.md). A test checks that.
5. Call `testContract()` in its test, with a source that works and some that refuse, stall or send nonsense.
6. Try it for real: `npm run try -- TYPE settings.json`

## Development

    npm test                 # everything but the browser
    npm run check            # types
    npm run build            # the page, into web/dist
    npm run e2e              # the page in a real browser, against the demo
    npm run bench            # how long one update takes
    npm run dev              # the page with live reload, next to a running npm start
    npm run check:private    # nothing private in what git would publish

Tests and examples use invented names, such as `server1`, and addresses from private or documentation ranges (`192.0.2.0/24`, `2001:db8::/32`, hardware
addresses `00:00:5e:00:53:xx`), never those of a real network.
