#!/usr/bin/env bash
# Browser E2E against a full local stack: Postgres (must be running), backend (real API + pg-boss,
# fake providers), frontend (production build). Usage: ./run-local-e2e.sh [playwright args]
set -euo pipefail
cd "$(dirname "$0")"
ROOT=$(cd .. && pwd)
export E2E_DATABASE_URL=${E2E_DATABASE_URL:-postgresql://telzyra:telzyra@localhost:54329/telzyra_e2e}
LOGS=${E2E_LOG_DIR:-/tmp/telzyra-e2e}; mkdir -p "$LOGS"

if curl -s -o /dev/null localhost:4000/health || curl -s -o /dev/null localhost:3000; then echo "Port 3000 or 4000 is in use: stop the other server first." >&2; exit 1; fi
node reset-db.mjs

# Backend: throwaway key generated per run (never a real secret)
( cd "$ROOT/backend" && exec env NODE_ENV=test PORT=4000 HOST=127.0.0.1 DATABASE_URL="$E2E_DATABASE_URL" \
    CREDENTIALS_KEY="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")" \
    APP_URL=http://localhost:3000 CORS_ORIGINS=http://localhost:3000 PUBLIC_API_URL=http://localhost:4000 TRUST_PROXY=0 \
    GOOGLE_CLIENT_ID=e2e-google-client.apps.googleusercontent.com GOOGLE_CLIENT_SECRET=e2e-google-secret GOOGLE_INTEGRATIONS_ENABLED=true LOG_LEVEL=info \
    RESEND_API_KEY=e2e-resend EMAIL_FROM="Telzyra <test@example.com>" ANTHROPIC_API_KEY=e2e-anthropic \
    PADDLE_API_KEY=e2e-paddle PADDLE_WEBHOOK_SECRET=e2e-paddle-webhook \
    PADDLE_PRICES='{"starter":{"month":"pri_s_m","year":"pri_s_y"},"pro":{"month":"pri_p_m","year":"pri_p_y"},"business":{"month":"pri_b_m","year":"pri_b_y"}}' \
    node --import tsx test/e2e/server.ts > "$LOGS/backend.log" 2>&1 ) &
BACK=$!

if [ "${E2E_SKIP_BUILD:-0}" != "1" ]; then
  ( cd "$ROOT/frontend" && NEXT_PUBLIC_SITE_URL=http://localhost:3000 TELZYRA_API_URL=http://localhost:4000 NEXT_PUBLIC_API_URL=http://localhost:4000 NEXT_PUBLIC_PADDLE_CLIENT_TOKEN=test_e2e npx next build > "$LOGS/frontend-build.log" 2>&1 )
fi
( cd "$ROOT/frontend" && exec env TELZYRA_API_URL=http://localhost:4000 node node_modules/next/dist/bin/next start -p 3000 > "$LOGS/frontend.log" 2>&1 ) &
FRONT=$!
trap 'kill $BACK $FRONT 2>/dev/null; wait $BACK $FRONT 2>/dev/null || true' EXIT

for i in $(seq 1 60); do
  curl -sf localhost:4000/health >/dev/null && curl -sf -o /dev/null localhost:3000/login && break
  sleep 1
done
if [ "${1:-}" = "--shots" ]; then node shots.mjs; else npx playwright test "$@"; fi
