# localnet3d

Discovers, monitors and troubleshoots networks in an interactive 3D page. Read [docs/architecture.md](docs/architecture.md) first: how data flows, and the
rules every change has to keep.

## Commands

    npm test                              # unit tests, about 20 seconds
    npx vitest run engine/src/layout.test.ts     # one file
    npm run check                         # types
    npm run build                         # the page, into web/dist. e2e and start use it
    npm run e2e                           # Playwright against the demo, several minutes. One test: npm run e2e -- -g "part of its name"
    npm run check:private                 # nothing of a real network in what git would publish
    npm start -- --demo                   # a made-up network at http://localhost:8420

Before calling something done: `npm run check`, `npm test`, and for the page also `npm run build` and `npm run e2e`.

## Conventions

- Node 22.18 or newer runs the TypeScript directly, so only erasable syntax: no enums, no parameter properties. Imports name the file, with `.ts`.
- Tests stand next to the code as `NAME.test.ts`. Write the failing test first.
- An input keeps the contract in `inputs/testing/contract.ts`. A new one starts from `inputs/testing/toy.ts`.
- Settings are checked with zod, strictly. A new setting also belongs in `docs/configuration.md`, or `server/src/docs.test.ts` fails.
- New keys belong in `web/src/parts/help.ts` and `docs/using.md`.
- Few dependencies. A new one needs a license that goes with BSD 3-Clause, so nothing under the GPL, and a line in `THIRD_PARTY.md`.
- Comments and texts for people are short and in plain words. An error says what to do.

## Never

- Put a name, address or password of a real network into code, tests, fixtures or docs. Use `server1`, `192.0.2.5`, `00:00:5e:00:53:01`.
- Send anything to a network outside of what setup got a yes for, or change anything in a source.
- Let the contents of packets, or a password, reach a log, the page, an error or the disk.
- Load anything from another site in the page.

## Good to know

- A running localnet3d serves `web/dist`. To try a page next to it, build elsewhere and set `LOCALNET3D_PAGE`:
  `npx vite build web --outDir /tmp/page --emptyOutDir`
- `LOCALNET3D_HOME` points to other settings, so that a trial doesn't touch the real ones in `~/.config/localnet3d`.
- The e2e tests start 6 demos on ports 8432 to 8437. If a run was ended by force, those may still be running.
- The page shows its state to tests as `window.l3d`.
- WSL and virtual machines hear no announcements of the network. See "Listening through another computer" in `docs/configuration.md`.
