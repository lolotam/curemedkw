#!/bin/sh
# Example root crontab entry (adjust cadence and installation path):
# */5 * * * * /bin/sh /opt/curemed/run-shipa-sync.sh
#
# Edge Function environment:
#   SHIPA_SYNC_TOKEN: dedicated scheduler secret.
#   SHIPA_SYNC_ACTOR_ID: UUID of a user with the database admin role.
#   INTEGRATIONS_ENCRYPTION_KEY_V1: existing key for stored Shipa credentials.
#   SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY: server-side database access.
#
# Install a root-owned 0600 /etc/curemed/shipa-sync.curl with a trusted fixed
# HTTPS URL ending in /functions/v1/shipa-sync and the header:
#   header = "x-shipa-sync-token: <SHIPA_SYNC_TOKEN>"
# If the gateway requires JWT verification, add its Authorization header
# to the same config. The Edge Function always checks the scheduler token.
set -eu
config=/etc/curemed/shipa-sync.curl
[ -f "$config" ] && [ ! -L "$config" ]
[ "$(stat -c '%u:%a' "$config")" = '0:600' ]
exec flock -n /run/lock/curemed-shipa-sync.lock \
  curl -q --config "$config" --proto '=https' --request POST \
  --connect-timeout 5 --max-time 75 --fail --silent --show-error --output /dev/null
