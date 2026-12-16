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

stop_children() {
  trap '' INT TERM QUIT
  for child in "$@"; do
    kill -TERM "$child" 2>/dev/null || true
  done
  wait || true
}

# Wait on explicit PIDs: Alpine's shell can block on nginx after Node exits.
supervise_renderer() {
  trap 'stop_children ${worker:+"$worker"}; exit 0' INT TERM QUIT
  while :; do
    node /opt/curemed/index.js &
    worker=$!
    wait "$worker" || true
    echo "Storefront renderer exited. Restarting in 3 seconds." >&2
    sleep 3 &
    worker=$!
    wait "$worker" || true
  done
}

nginx -t
supervise_renderer &
supervisor=$!
nginx -g "daemon off;" &
web=$!
trap 'stop_children "$web" "$supervisor"; exit 0' INT TERM QUIT
wait "$web" || true
stop_children "$supervisor"
exit 1
