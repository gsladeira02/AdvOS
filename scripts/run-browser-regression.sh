#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
fixture=src/app/desktop-test
if test -e "$fixture"; then echo "Fixture already exists; refusing to overwrite"; exit 1; fi
mkdir -p "$fixture/frame" "$fixture/whatsapp" "$fixture/finance" "$fixture/finance-batch"
cp scripts/browser-fixture/desktop-page.tsx.txt "$fixture/page.tsx"
cp scripts/browser-fixture/frame-page.tsx.txt "$fixture/frame/page.tsx"
cp scripts/browser-fixture/whatsapp-page.tsx.txt "$fixture/whatsapp/page.tsx"
cp scripts/browser-fixture/finance-page.tsx.txt "$fixture/finance/page.tsx"
cp scripts/browser-fixture/finance-batch-page.tsx.txt "$fixture/finance-batch/page.tsx"
# Never contact a real Supabase project from these browser fixtures.
export NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:3112
export NEXT_PUBLIC_SUPABASE_ANON_KEY=sb_publishable_fixture
ADVOS_ALLOW_SAME_ORIGIN_FRAMES=true npm run build >/tmp/advos-browser-test-build.log 2>&1 || { cat /tmp/advos-browser-test-build.log; rm -rf "$fixture"; exit 1; }
ADVOS_ALLOW_SAME_ORIGIN_FRAMES=true npm run start -- --hostname 127.0.0.1 --port 3112 > /tmp/advos-browser-test-server.log 2>&1 &
pid=$!
trap 'code=$?; if test "$code" -ne 0; then cat /tmp/advos-browser-test-server.log; fi; kill "$pid" 2>/dev/null || true; rm -rf "$fixture"' EXIT
ready=false
for attempt in $(seq 1 60); do
 if curl -fsS http://127.0.0.1:3112/desktop-test >/dev/null; then ready=true; break; fi
 sleep 1
done
test "$ready" = true
python3 scripts/test-desktop-browser.py
python3 scripts/test-finance-batch-browser.py
