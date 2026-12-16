#!/bin/sh
set -eu

# Write runtime config consumed by the SPA (loaded from /config.js in index.html).
# Values come from container env vars set by Dokploy. Empty values fall back to
# the build-time Vite env vars baked into the bundle.
cat > /usr/share/nginx/html/config.js <<EOF
window.__APP_CONFIG__ = {
  SUPABASE_URL: "${RUNTIME_SUPABASE_URL:-}",
  SUPABASE_ANON_KEY: "${RUNTIME_SUPABASE_ANON_KEY:-}"
};
EOF

# Stop both processes if either exits. Never leave nginx serving empty pages.
nginx -t
node /opt/curemed/index.js &
renderer=$!
nginx -g "daemon off;" &
web=$!
shutdown() {
  kill -TERM "$web" "$renderer" 2>/dev/null || true
  wait || true
}
trap 'shutdown; exit 0' INT TERM QUIT
wait -n || true
shutdown
exit 1
