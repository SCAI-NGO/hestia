#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only

# Packs hestia-client and uses it as an app in another repository would: installed from the file into an empty project,
# type-checked, and bundled for browsers. Needs the network, for the dependencies.
set -euo pipefail
cd "$(dirname "$0")/.."

pnpm --silent --filter hestia-client pack-file
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp packages/client/dist/hestia-client-*.tgz "$work/hestia-client.tgz"
cp tools/package-check/*.ts "$work/"
version() { node -p "require('./$1/node_modules/$2/package.json').version"; }
vite=$(version examples/notes vite)
typescript=$(version . typescript)
cd "$work"
echo '{ "private": true, "type": "module" }' > package.json
npm install --silent --no-audit --no-fund ./hestia-client.tgz "vite@$vite" "typescript@$typescript"
# Without skipLibCheck, so that our own types are checked too. Nothing of Bun or Node is there.
npx tsc --noEmit --strict --exactOptionalPropertyTypes --module esnext --moduleResolution bundler \
  --target es2023 --lib es2023,dom,dom.iterable --types '' app.ts worker.ts
cat > vite.config.js <<'JS'
export default { build: { lib: { entry: 'app.ts', formats: ['es'], fileName: 'app' } } };
JS
npx vite build --logLevel error
node -e "import('./dist/app.js').then((app) => { if (typeof app.everything !== 'function') process.exit(1); })"
echo "hestia-client installs, type-checks and bundles outside this repository."
