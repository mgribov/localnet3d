# Work of others

localnet3d itself is under the [BSD 3-Clause license](LICENSE). It uses the following, each under its own license.

## In the page

| What | License | Where |
|---|---|---|
| [Babylon.js](https://www.babylonjs.com) | Apache-2.0 | built into the page |
| [Font Awesome Free](https://fontawesome.com/license/free) icons, copyright Fonticons, Inc. | CC BY 4.0 | built into the page, drawn in other colors and sizes |

## In the server and setup

| What | License |
|---|---|
| [ws](https://github.com/websockets/ws), [zod](https://zod.dev), [net-snmp](https://github.com/markabrahams/node-net-snmp), [@inquirer/prompts](https://github.com/SBoudrias/Inquirer.js) and what they need | MIT, ISC |
| [yaml](https://eemeli.org/yaml/) | ISC |
| [Node.js](https://nodejs.org), in the Debian packages only | MIT, and others listed in its own LICENSE, which is in the package |

`tcpdump`, `openssl` and `ssh` are separate programs that come from your system.

## Data

| What | From | Terms |
|---|---|---|
| Makers of network cards, `inputs/discover/makers.json` | the public [registry of the IEEE](https://standards-oui.ieee.org), names shortened. Rebuilt with `node scripts/makers.mjs` | public assignment list |
| Owners of internet addresses. Not part of localnet3d: each installation fetches it, unless `owners: false` | [IP to ASN Lite by DB-IP](https://db-ip.com) | CC BY 4.0 |
| Names of protocols, in `engine/src/kinds.ts` and a test | the names that [nDPI](https://github.com/ntop/nDPI) uses. No code of it is included | names only |

Tools that are only needed for development, such as TypeScript, Vite, Vitest and Playwright, are listed in `package.json`. They are under MIT, ISC,
Apache-2.0, BSD-3-Clause and MPL-2.0, and none of them is in the packages.
