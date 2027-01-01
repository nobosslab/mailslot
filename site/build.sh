#!/bin/sh
# Builds the demo pages into site/dist: invoice, checks, shop, setup, proof, style.css, the pictures and the clip, app.js with viem
# bundled in, and licenses.txt, the licences of everything that went into app.js. All paths are relative.
# Needs bun and the project's node_modules (npm install in the project folder).
set -eu
command -v bun >/dev/null 2>&1 || { echo "site/build.sh needs Bun to bundle the page, and it is not installed. Get it from https://bun.sh (curl -fsSL https://bun.sh/install | bash), then run this again." >&2; exit 1; }
here=$(cd "$(dirname "$0")" && pwd)
rm -rf "$here/dist"
mkdir -p "$here/dist"
bun build "$here/app.js" --outdir "$here/dist" --target browser --format esm --minify --sourcemap=external
bun build "$here/portable.mjs" --outdir "$here/dist" --entry-naming launcher.js --target node --format esm --packages=bundle --sourcemap=external
# The source map names the packages in the bundle. One without a licence file stops the build.
(cd "$here/.." && bun -e '
const { readFileSync, readdirSync, writeFileSync } = require("node:fs");
const sources = ["app.js", "launcher.js"].flatMap(name => JSON.parse(readFileSync("site/dist/" + name + ".map", "utf8")).sources);
const dirs = new Set(sources.map((s) => s.match(/^.*?(node_modules\/(?:.*\/node_modules\/)?(?:@[^/]+\/)?[^/]+)\//)?.[1]).filter(Boolean));
let out = "Code from others inside app.js and mailslot.mjs, with its licences.\n";
for (const d of [...dirs].sort()) {
  const p = JSON.parse(readFileSync(`${d}/package.json`, "utf8")); const f = readdirSync(d).find((x) => /^licen[cs]e/i.test(x));
  if (!f || !p.license) { console.error(`${p.name} has no licence, it must not be bundled`); process.exit(1); }
  out += `\n---------- ${p.name} ${p.version} (${p.license})\n\n${readFileSync(`${d}/${f}`, "utf8")}`;
}
writeFileSync("site/dist/licenses.txt", out);')
cp "$here/index.html" "$here/checks.html" "$here/setup.html" "$here/shop.html" "$here/proof.html" "$here/style.css" "$here/card.png" "$here/clip.mp4" "$here/clip.jpg" "$here/dist/"
node "$here/release.mjs"
# Hosted evidence. The offline download keeps its existing assets.
cp "$here/invoice.mp4" "$here/invoice-balance.png" "$here/invoice-credit.png" "$here/dist/"
node --check "$here/dist/mailslot.mjs"
rm "$here/dist/app.js.map" "$here/dist/launcher.js.map" "$here/dist/launcher.js"
chmod 644 "$here"/dist/*
ls -l "$here/dist"
printf 'app.js gzip: %s bytes\n' "$(gzip -9c "$here/dist/app.js" | wc -c | tr -d ' ')"
