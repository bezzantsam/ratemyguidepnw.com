#!/bin/sh
# Guide Finder behavioural tests (tests/guide-finder/*.test.ts[x]): compile the app to CommonJS in a throwaway
# folder with the app's own strictness, then run node --test on the compiled tests.
#   sh scripts/test-guide-finder.sh [test-name-filter]
# GF_WORK chooses the throwaway folder (default: a new temp folder, removed afterwards).
set -eu
app="$(cd "$(dirname "$0")/.." && pwd)"
work="${GF_WORK:-$(mktemp -d)}"; build="$work/build"; rm -rf "$build"; mkdir -p "$build"
cat > "$app/tsconfig.gf-test.json" <<JSON
{ "extends": "./tsconfig.json",
  "compilerOptions": { "noEmit": false, "incremental": false, "module": "commonjs", "moduleResolution": "node10", "isolatedModules": false,
    "jsx": "react-jsx", "target": "ES2022", "rootDir": ".", "outDir": "$build", "plugins": [] },
  "include": ["next-env.d.ts", "lib", "components", "app", "tests/guide-finder"], "exclude": ["node_modules"] }
JSON
trap 'rm -f "$app/tsconfig.gf-test.json"; [ -n "${GF_WORK:-}" ] || rm -rf "$work"' EXIT
( cd "$app" && node_modules/.bin/tsc -p tsconfig.gf-test.json )
# JSON and other non-TS files the compiled code reads at run time.
( cd "$app" && find lib components app eval data -type f \( -name '*.json' -o -name '*.mjs' -o -name '*.md' -o -name '*.css' -o -name '*.sql' \) 2>/dev/null | while read -r f; do [ -e "$build/$f" ] || { mkdir -p "$build/$(dirname "$f")"; cp "$f" "$build/$f"; }; done )
ln -s "$app/node_modules" "$build/node_modules"
cd "$app"
GF_BUILD="$build" GF_TREE="$app" node --require "$app/tests/support/guide-finder-preload.cjs" --test ${1:+--test-name-pattern="$1"} "$build"/tests/guide-finder/*.test.js
