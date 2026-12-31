# Building a release

The result is two Debian packages, `arm64` for a Raspberry Pi and `amd64` for a PC. Each brings its own Node, so nothing else has to be installed.

You need a Linux computer with Node 22.18 or newer, npm, `dpkg-deb`, `tar` and `xz`, and the internet. It builds both on any of the two.

## 1. Check

Each of them must end without an error:

    npm ci
    npm run check               # types
    npm test
    npm run build
    npm run e2e                 # in a real browser. The first time: npx playwright install chromium
    npm run check:private       # nothing of your own network in the project

`check:private` looks in everything git would publish. Tell it your own names, domains and addresses in `~/.config/localnet3d/private-words.txt`, one regular
expression per line. That file stays outside of the project.

## 2. Number it

    npm version minor --no-git-tag-version      # or patch, for corrections only

The packages take their number from `package.json`. A computer only updates to a higher number.

## 3. Build

    npm run package             # both, or: npm run package -- arm64

It fetches Node once, checks it against the sums of nodejs.org, and writes `dist/localnet3d_VERSION_arm64.deb` and `dist/localnet3d_VERSION_amd64.deb`. The version of
Node is `NODE` in `scripts/package.mjs`. Raise it now and then, for its security fixes.

## 4. Try it

In a clean system, with Docker:

    docker run --rm -it -v "$PWD/dist:/dist:ro" debian:trixie-slim
    apt update && apt install -y /dist/localnet3d_*_amd64.deb
    localnet3d version

A container has no systemd, so the service itself has to be tried on a real computer: install it over the version before, and see that settings and
places are still there. Then the `arm64` package on a Pi, as in [On a Raspberry Pi](raspberry-pi.md).

## 5. Publish

    (cd dist && sha256sum localnet3d_*_*.deb > SHA256SUMS)

Give both packages and `SHA256SUMS` to the release, next to a tag with the same number. `dist/` itself isn't in git.

## Lists that grow old

| What | How |
|---|---|
| Makers of network cards | `node scripts/makers.mjs`, a few times a year |
| Libraries | `npm outdated`, then `npm update`, and all checks again. A new library belongs in [THIRD_PARTY.md](../THIRD_PARTY.md) |
