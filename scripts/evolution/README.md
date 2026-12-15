# CureMed Evolution Continuity: Host Health Check & Encrypted Daily Backup

Host-side read-only continuity tooling for the fixed `curemed` WhatsApp Evolution instance.

## Operational scope

Heavy. The owner selected Astra 6.3 medium for the specification and plan and Hydrogen 4 high for implementation and review. Keep the current connection running. The only alert destinations are the admin dashboard and the server journal. Encrypted conversation archives stay on the CureMed host for 14 days.

1. Before a future deployment check that the saved Dokploy application and the active Swarm service both set `DATABASE_CONNECTION_CLIENT_NAME=curemed_evolution`. Update only that setting through the approved control plane if needed. Never redeploy or restart the live instance to test this change.
2. Confirm that the partition contains exactly one instance named `curemed`, that its webhook points to the CureMed receiver and that the cache namespace is dedicated. Check the live status endpoint as well as database state. A stale database row can still say open if the instance has not loaded.
3. Enable the health timer first. Confirm an open status with two successive check timestamps. A failed probe is distinct from a WhatsApp logout.
4. Evolution handles temporary disconnects natively. The observer only reads. Investigate an invalid session or prolonged connection attempt manually without resetting the instance.
5. Check the journal for transition alerts. The authenticated dashboard polls independently every minute while open. No external alerts are configured.
6. Run the backup service once and verify its archive before enabling the daily timer. Restore verification decrypts the archive into isolated process memory, checks the allowlist, verifies media references and compares the entire decoded snapshot before publication. This is a conversation export containing supported text and metadata. It excludes attachment bytes, credentials, sessions and raw provider objects, and cannot restore a linked device.

## Components

- `health_check.py`: Read-only 60s health probe using `docker exec -i` into `cloud-supabase-hns8fw-supabase-edge-functions` with `timeout 5 bash -s` and bash `/dev/tcp/curemed-evolution/8080`.
  - Fixed endpoint: `GET /instance/connectionState/curemed` against fixed origin `http://curemed-evolution:8080` (`CUREMED_EVOLUTION_URL`), no redirects, strict identity check (`instanceName == "curemed"`).
  - Never copies `CUREMED_EVOLUTION_API_KEY` or headers to the host, command arguments, state file, or logs.
  - Built-in reconnect only: never invokes connect, restart, reset, or retry.
  - Classifications: `open`, `connecting` (120s grace before alert), `closed`, `unknown`, `endpoint_unauthorized`.
  - Writes atomic `0600` state JSON inside a `0700` directory, evaluates `120s` staleness via `--status`, and emits edge-triggered `ALERT` / `RECOVERY` lines to the local systemd journal only (no external notifications).
- `backup_evolution.py`: Daily read-only PostgreSQL export and AES-256-GCM encrypted backup (`cryptography >= 41`).
  - Resolves the single running container for Swarm service `curemed-evolution-deps-4jhqia_postgres` and runs `docker exec -i -u postgres` using container `$POSTGRES_USER` and `$POSTGRES_DB` over the local PostgreSQL socket inside `BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY`.
  - Allowlists only `curemed` (`clientName = 'curemed_evolution'`, `instanceId`) and safe columns of `Chat`, `Contact`, `Message` (`key` only `remoteJid`/`id`/`fromMe`; `message` only `text`/`extendedText`/`caption`), and `Media`. Drops secrets, raw payloads, session/auth tables, and signed URLs.
  - Stages inside `0700` dir, encrypts with separate `0600` 32-byte key (`AESGCM`), runs isolated decrypt + schema verification from disk before atomic `os.replace`, and enforces exact 14-day retention over own verified outputs only.
- `systemd/`: Service and timer units for 60s health checks and daily backups.

## Install Instructions (Linux Host)

1. Ensure `python3`, `python3-cryptography` (`>= 41`), and `docker` are installed on the host.
2. Create `0700` directories and copy scripts (owned by `root:root`):

   ```sh
   install -d -m 0700 -o root -g root /opt/curemed/evolution /etc/curemed/evolution /var/lib/curemed/evolution /var/backups/curemed/evolution
   install -m 0700 -o root -g root scripts/evolution/health_check.py /opt/curemed/evolution/health_check.py
   install -m 0700 -o root -g root scripts/evolution/backup_evolution.py /opt/curemed/evolution/backup_evolution.py
   ```

3. Generate the separate `0600` 32-byte AES-GCM backup key once on this host. Never replace an existing key.

   ```sh
   (umask 0177 && python3 -c 'import os; open("/etc/curemed/evolution/backup.key","xb").write(os.urandom(32))')
   chmod 0600 /etc/curemed/evolution/backup.key
   ```

4. Install and enable the systemd units:

   ```sh
   install -m 0644 -o root -g root scripts/evolution/systemd/curemed-evolution-*.service /etc/systemd/system/
   install -m 0644 -o root -g root scripts/evolution/systemd/curemed-evolution-*.timer /etc/systemd/system/
   systemctl daemon-reload
   systemctl enable --now curemed-evolution-health.timer
   python3 /opt/curemed/evolution/health_check.py --status
   systemctl start curemed-evolution-backup.service
   systemctl enable --now curemed-evolution-backup.timer
   ```

## Verification

- Offline unit tests (from repo root):

  ```sh
  python3 -m unittest discover -s scripts/evolution/tests -p "test_*.py"
  ```

- Live host read-only verification (after install):

  ```sh
  systemctl start curemed-evolution-health.service
  python3 /opt/curemed/evolution/health_check.py --status
  journalctl -u curemed-evolution-health.service -n 20 --no-pager

  systemctl start curemed-evolution-backup.service
  ls -la /var/backups/curemed/evolution
  for archive in /var/backups/curemed/evolution/curemed-evolution-backup-*.enc; do
    python3 /opt/curemed/evolution/backup_evolution.py --verify "$archive"
  done
  ```

## Limitations & Operational Notes

- **Container probe transport (`/dev/tcp`)**: Because `cloud-supabase-hns8fw-supabase-edge-functions` contains only `bash`, `timeout`, and `coreutils` (no `curl`, `wget`, `deno`, or `python`), the health probe uses bash `/dev/tcp/curemed-evolution/8080`. If a future container image builds `bash` without `--enable-net-redirections`, `/dev/tcp` will return `connect_failed` (classified safely as `unknown`). In `health_check.py`, `run_health_check(..., probe_fn=...)` is injectable for tests or alternative transports.
- **Single Swarm Postgres task**. `backup_evolution.py` requires `com.docker.swarm.service.name=curemed-evolution-deps-4jhqia_postgres` to resolve to exactly one running container. Check that the container's existing local socket configuration allows `psql -w` as the configured database user. Stop if it requires a password. Do not change authentication for this job.
- **Same-host storage and key custody**. Losing the host or `/etc/curemed/evolution/backup.key` can make all archives unrecoverable. Each successful run prunes only verified archives older than 14 days with matching internal and filename timestamps. Inspect corrupt archives manually.
- **Rollback**. Disable only the two timers with `systemctl disable --now curemed-evolution-health.timer curemed-evolution-backup.timer`. Preserve the key, archives, Evolution service and database.
- **Local-only alerts**: Transition alerts and recovery notices are written only to the local systemd journal; no external webhooks, email, or WhatsApp notifications are sent.
