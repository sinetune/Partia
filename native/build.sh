#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
python native/prepare.py
source native/env.sh
node scripts/build.mjs --plugin
node_modules/.bin/tsx native/assets.ts
cmake -S native -B "$build" -G Ninja -DCMAKE_BUILD_TYPE=Release
ninja -C "$build" -j "${PARTIA_JOBS:-5}" partia_clap partia_vst3 partia_test_host
python native/package.py
