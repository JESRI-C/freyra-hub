#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
d=proposals/n04-r08
node "$d/overlap.mjs"
node "$d/run.mjs" --before
node "$d/run.mjs"
node_modules/.bin/vitest run --config "$d/vitest.config.mjs" --reporter=verbose
