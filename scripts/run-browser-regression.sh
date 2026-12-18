#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
fixture=src/app/desktop-test
if test -e "$fixture"; then echo "Fixture already exists; refusing to overwrite"; exit 1; fi
mkdir -p "$fixture/frame"
cp scripts/browser-fixture/desktop-page.tsx.txt "$fixture/page.tsx"
cp scripts/browser-fixture/frame-page.tsx.txt "$fixture/frame/page.tsx"
ADVOS_ALLOW_SAME_ORIGIN_FRAMES=true npm run dev -- --hostname 127.0.0.1 --port 3112 > /tmp/advos-browser-test-server.log 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; rm -rf "$fixture"' EXIT
for attempt in $(seq 1 60); do
 if curl -fsS http://127.0.0.1:3112/desktop-test >/dev/null; then break; fi
 sleep 1
done
python3 scripts/test-desktop-browser.py
