/** Makes the Debian packages: node scripts/package.mjs [arm64] [amd64]. Needs npm, dpkg-deb, tar and xz. The result is in dist/. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const NODE = "22.24.0", ROOT = fileURLToPath(new URL("..", import.meta.url)), CACHE = join(process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache"), "localnet3d-build"), { version } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const run = (program, args, options = {}) => execFileSync(program, args, { stdio: ["ignore", "ignore", "inherit"], ...options });
const wanted = process.argv.slice(2).length ? process.argv.slice(2) : ["arm64", "amd64"], NAMES = { arm64: "arm64", amd64: "x64" };
for (const a of wanted) if (!NAMES[a]) throw new Error(`no such architecture: ${a}. There are arm64 and amd64`);

/** The official Node, checked against the list of sums that comes from the same place over HTTPS. */
async function node(arch) {
  const file = `node-v${NODE}-linux-${NAMES[arch]}.tar.xz`, at = join(CACHE, file), from = `https://nodejs.org/dist/v${NODE}`;
  mkdirSync(CACHE, { recursive: true });
  const get = async (url) => { const r = await fetch(url); if (!r.ok) throw new Error(`${url}: ${r.status}`); return Buffer.from(await r.arrayBuffer()); };
  const sums = String(await get(`${from}/SHASUMS256.txt`)), sum = sums.split("\n").find((l) => l.endsWith(`  ${file}`))?.split(" ")[0];
  const right = () => existsSync(at) && createHash("sha256").update(readFileSync(at)).digest("hex") === sum;
  if (!right()) writeFileSync(at, await get(`${from}/${file}`));
  if (!sum || !right()) throw new Error(`${file} isn't what nodejs.org says it is`);
  return at;
}

const work = mkdtempSync(join(tmpdir(), "localnet3d-package-")), app = join(work, "app");
try {
  // The program, without what only tests need, and with the page already built.
  const skip = /\.test\.ts$|\/(testing|fixtures|demo\/demo\.test)(\/|$)|\/inputs\/capture(\/|$)|testing\.ts$/;
  for (const d of ["engine/src", "inputs", "server/src", "setup/src"]) cpSync(join(ROOT, d), join(app, d), { recursive: true, filter: (f) => !skip.test(f) });
  run("npx", ["vite", "build", "web", "--outDir", join(app, "web/dist"), "--emptyOutDir"], { cwd: ROOT });
  for (const f of ["package.json", "package-lock.json", "README.md"]) cpSync(join(ROOT, f), join(app, f));
  run("npm", ["ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"], { cwd: app });

  mkdirSync(join(ROOT, "dist"), { recursive: true });
  for (const arch of wanted) {
    const deb = join(work, arch), lib = join(deb, "usr/lib/localnet3d"), from = join(ROOT, "deploy/debian");
    for (const d of ["node/bin", "bin"]) mkdirSync(join(lib, d), { recursive: true });
    cpSync(app, join(lib, "app"), { recursive: true });
    run("tar", ["-xJf", await node(arch), "-C", join(lib, "node"), "--strip-components=1", `node-v${NODE}-linux-${NAMES[arch]}/bin/node`, `node-v${NODE}-linux-${NAMES[arch]}/LICENSE`]);
    for (const [f, to, mode] of [["localnet3d", "usr/bin/localnet3d", 0o755], ["localnet3d.service", "usr/lib/systemd/system/localnet3d.service", 0o644], ["postinst", "DEBIAN/postinst", 0o755], ["prerm", "DEBIAN/prerm", 0o755], ["postrm", "DEBIAN/postrm", 0o755], ["triggers", "DEBIAN/triggers", 0o644]]) {
      mkdirSync(join(deb, to, ".."), { recursive: true });
      cpSync(join(from, f), join(deb, to));
      chmodSync(join(deb, to), mode);
    }
    // The licenses, where Debian expects them.
    const docs = join(deb, "usr/share/doc/localnet3d");
    mkdirSync(docs, { recursive: true });
    for (const [f, to] of [["LICENSE", "copyright"], ["THIRD_PARTY.md", "THIRD_PARTY.md"], ["node_modules/@babylonjs/core/license.md", "babylonjs-license.md"], ["node_modules/@fortawesome/free-solid-svg-icons/LICENSE.txt", "fontawesome-license.txt"]]) cpSync(join(ROOT, f), join(docs, to));
    const size = (d) => readdirSync(d, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? size(join(d, e.name)) : statSync(join(d, e.name)).size), 0);
    writeFileSync(join(deb, "DEBIAN/control"), readFileSync(join(from, "control"), "utf8").replace("@VERSION@", version).replace("@ARCH@", arch).replace("@SIZE@", String(Math.ceil(size(deb) / 1024))));
    run("chmod", ["-R", "u=rwX,go=rX", deb]);
    const out = join(ROOT, "dist", `localnet3d_${version}_${arch}.deb`);
    run("dpkg-deb", ["--root-owner-group", "-Zxz", "-z6", "--build", deb, out]);
    console.log(`${out}  ${(statSync(out).size / 1e6).toFixed(0)} MB`);
  }
} finally { rmSync(work, { recursive: true, force: true }); }
