#!/usr/bin/env python3
"""Daily read-only, allowlisted, AES-GCM encrypted backup for CureMed Evolution.

Exports ONLY the ``curemed`` instance (``clientName = 'curemed_evolution'``)
from the single Swarm PostgreSQL service ``curemed-evolution-deps-4jhqia_postgres``
using ``docker exec -u postgres`` and the configured local socket inside the container
(``$POSTGRES_USER`` and ``$POSTGRES_DB``) inside a single
``REPEATABLE READ READ ONLY`` transaction.

Security & continuity guarantees:
  * Read-only: zero writes to PostgreSQL; zero restart/connect/touch of Evolution.
  * Allowlisted schema & fields only; drops secrets, raw message payloads,
    session/auth tables, and signed URLs.
  * Same-host local filesystem only; never prints private data or credentials.
  * Strict 0700 directories, 0600 separate 32-byte key file, 0600 outputs.
  * Atomic publish ONLY after isolated decrypt & schema verification from disk.
  * Exact 14-day retention touching ONLY own verified backup outputs.
"""

from __future__ import annotations

import argparse
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import gzip
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile
from typing import Callable, Iterator, Optional

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

try:
    import fcntl
except ImportError:  # pragma: no cover - Windows test host only
    fcntl = None  # type: ignore[assignment]


SWARM_SERVICE_NAME = "curemed-evolution-deps-4jhqia_postgres"
INSTANCE_NAME = "curemed"
CLIENT_NAME = "curemed_evolution"
BACKUP_MAGIC = b"CMEVO1\x00\x01"
KEY_BYTES = 32
NONCE_BYTES = 12
RETENTION_DAYS = 14
DEFAULT_EXPORT_TIMEOUT_SECONDS = 60.0

DEFAULT_KEY_FILE = Path("/etc/curemed/evolution/backup.key")
DEFAULT_OUTPUT_DIR = Path("/var/backups/curemed/evolution")
DEFAULT_LOCK_FILE = Path("/run/curemed-evolution-backup/backup.lock")

BACKUP_FILENAME_RE = re.compile(r"^curemed-evolution-backup-(\d{8}T\d{6}Z)\.enc$")

TOP_LEVEL_KEYS = frozenset(
    {"schemaVersion", "exportedAt", "instance", "chats", "contacts", "messages", "media"}
)
INSTANCE_KEYS = frozenset({"instanceId", "name", "clientName"})
CHAT_KEYS = frozenset({"id", "remoteJid", "name", "createdAt", "updatedAt"})
CONTACT_KEYS = frozenset({"id", "remoteJid", "pushName", "createdAt", "updatedAt"})
MESSAGE_KEYS = frozenset(
    {"id", "key", "pushName", "messageType", "message", "messageTimestamp", "status"}
)
MESSAGE_KEY_JSON_KEYS = frozenset({"remoteJid", "id", "fromMe"})
MESSAGE_BODY_JSON_KEYS = frozenset({"text", "extendedText", "caption"})
MEDIA_KEYS = frozenset({"id", "fileName", "mimetype", "messageId"})

# Read-only consistent SQL export over the postgres container's local socket.
POSTGRES_EXPORT_SQL = """BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '30000';
WITH target_instance AS (
  SELECT "id", "name", "clientName"
  FROM "Instance"
  WHERE "name" = 'curemed' AND "clientName" = 'curemed_evolution'
)
SELECT json_build_object(
  'schemaVersion', 1,
  'instanceCount', (SELECT count(*)::int FROM target_instance),
  'instance', (
    SELECT json_build_object(
      'instanceId', ti."id",
      'name', ti."name",
      'clientName', ti."clientName"
    )
    FROM target_instance ti
    LIMIT 1
  ),
  'chats', COALESCE((
    SELECT json_agg(row_to_json(c) ORDER BY c."id")
    FROM (
      SELECT ch."id", ch."remoteJid", ch."name", ch."createdAt", ch."updatedAt"
      FROM "Chat" ch
      INNER JOIN target_instance ti ON ti."id" = ch."instanceId"
    ) c
  ), '[]'::json),
  'contacts', COALESCE((
    SELECT json_agg(row_to_json(co) ORDER BY co."id")
    FROM (
      SELECT ct."id", ct."remoteJid", ct."pushName", ct."createdAt", ct."updatedAt"
      FROM "Contact" ct
      INNER JOIN target_instance ti ON ti."id" = ct."instanceId"
    ) co
  ), '[]'::json),
  'messages', COALESCE((
    SELECT json_agg(row_to_json(m) ORDER BY m."id")
    FROM (
      SELECT
        msg."id",
        jsonb_strip_nulls(jsonb_build_object(
          'remoteJid', CASE WHEN jsonb_typeof(msg."key"->'remoteJid') = 'string' THEN msg."key"->'remoteJid' ELSE NULL END,
          'id', CASE WHEN jsonb_typeof(msg."key"->'id') = 'string' THEN msg."key"->'id' ELSE NULL END,
          'fromMe', CASE WHEN jsonb_typeof(msg."key"->'fromMe') = 'boolean' THEN msg."key"->'fromMe' ELSE NULL END
        )) AS "key",
        msg."pushName",
        msg."messageType",
        CASE
          WHEN msg."message" IS NULL THEN NULL
          ELSE jsonb_strip_nulls(jsonb_build_object(
            'text', CASE
              WHEN jsonb_typeof(msg."message"->'conversation') = 'string' THEN msg."message"->'conversation'
              WHEN jsonb_typeof(msg."message"->'text') = 'string' THEN msg."message"->'text'
              ELSE NULL
            END,
            'extendedText', CASE
              WHEN jsonb_typeof(msg."message"->'extendedTextMessage'->'text') = 'string' THEN msg."message"->'extendedTextMessage'->'text'
              WHEN jsonb_typeof(msg."message"->'extendedText') = 'string' THEN msg."message"->'extendedText'
              ELSE NULL
            END,
            'caption', CASE
              WHEN jsonb_typeof(msg."message"->'caption') = 'string' THEN msg."message"->'caption'
              WHEN jsonb_typeof(msg."message"->'imageMessage'->'caption') = 'string' THEN msg."message"->'imageMessage'->'caption'
              WHEN jsonb_typeof(msg."message"->'videoMessage'->'caption') = 'string' THEN msg."message"->'videoMessage'->'caption'
              WHEN jsonb_typeof(msg."message"->'documentMessage'->'caption') = 'string' THEN msg."message"->'documentMessage'->'caption'
              WHEN jsonb_typeof(msg."message"->'documentWithCaptionMessage'->'message'->'documentMessage'->'caption') = 'string' THEN msg."message"->'documentWithCaptionMessage'->'message'->'documentMessage'->'caption'
              ELSE NULL
            END
          ))
        END AS "message",
        msg."messageTimestamp",
        msg."status"
      FROM "Message" msg
      INNER JOIN target_instance ti ON ti."id" = msg."instanceId"
    ) m
  ), '[]'::json),
  'media', COALESCE((
    SELECT json_agg(row_to_json(md) ORDER BY md."id")
    FROM (
      SELECT med."id", med."fileName", med."mimetype", med."messageId"
      FROM "Media" med
      INNER JOIN "Message" msg ON msg."id" = med."messageId" AND msg."instanceId" = med."instanceId"
      INNER JOIN target_instance ti ON ti."id" = msg."instanceId"
    ) md
  ), '[]'::json)
)::text;
COMMIT;
"""


class BackupError(RuntimeError):
    """Safe backup error carrying only a non-sensitive reason code."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


class LockContentionError(BackupError):
    """Raised when another backup process already holds the lock."""


@dataclass(frozen=True)
class BackupSummary:
    """Safe, non-sensitive summary of one verified backup."""

    output_path: Path
    instance_id: str
    chats: int
    contacts: int
    messages: int
    media: int
    pruned: int


StatFn = Callable[[Path], os.stat_result]
ExporterFn = Callable[[], dict]
NowFn = Callable[[], datetime]


def _default_stat(path: Path) -> os.stat_result:
    return os.stat(path, follow_symlinks=False)


def _default_now() -> datetime:
    return datetime.now(timezone.utc)


def check_private_dir(
    path: Path,
    *,
    create: bool = True,
    stat_fn: StatFn = _default_stat,
    enforce_posix: Optional[bool] = None,
) -> None:
    """Ensure ``path`` is a real directory with strict 0700 permissions on POSIX."""
    if path.is_symlink():
        raise BackupError("symlink_dir_refused")
    if create:
        path.mkdir(parents=True, exist_ok=True)
    if path.is_symlink() or not path.is_dir():
        raise BackupError("invalid_dir")

    posix_check = (os.name == "posix") if enforce_posix is None else enforce_posix
    if posix_check:
        if create and stat_fn is _default_stat:
            os.chmod(path, 0o700)
        st = stat_fn(path)
        if stat.S_ISLNK(st.st_mode):
            raise BackupError("symlink_dir_refused")
        if hasattr(os, "getuid") and st.st_uid != os.getuid():
            raise BackupError("dir_owner_mismatch")
        if stat.S_IMODE(st.st_mode) != 0o700:
            raise BackupError("dir_permissions_insecure")


def load_key_file(
    key_path: Path,
    *,
    stat_fn: StatFn = _default_stat,
    enforce_posix: Optional[bool] = None,
) -> bytes:
    """Load the separate 32-byte encryption key after enforcing 0600 permissions."""
    if key_path.is_symlink() or not key_path.exists() or not key_path.is_file():
        raise BackupError("key_missing_or_invalid")

    check_private_dir(
        key_path.parent,
        create=False,
        stat_fn=stat_fn,
        enforce_posix=enforce_posix,
    )
    posix_check = (os.name == "posix") if enforce_posix is None else enforce_posix
    if posix_check:
        st = stat_fn(key_path)
        if stat.S_ISLNK(st.st_mode):
            raise BackupError("key_symlink_refused")
        if hasattr(os, "getuid") and st.st_uid != os.getuid():
            raise BackupError("key_owner_mismatch")
        if stat.S_IMODE(st.st_mode) != 0o600:
            raise BackupError("key_permissions_insecure")

    try:
        key = key_path.read_bytes()
    except OSError as exc:
        raise BackupError("key_unreadable") from exc

    if len(key) != KEY_BYTES:
        raise BackupError("key_invalid_length")
    return key


@contextmanager
def acquire_flock(
    lock_path: Path,
    *,
    stat_fn: StatFn = _default_stat,
    enforce_posix: Optional[bool] = None,
) -> Iterator[None]:
    """Acquire an exclusive non-blocking lock so daily backup runs never overlap."""
    check_private_dir(
        lock_path.parent,
        create=True,
        stat_fn=stat_fn,
        enforce_posix=enforce_posix,
    )
    if lock_path.is_symlink():
        raise BackupError("symlink_lock_refused")
    fd = os.open(lock_path, os.O_CREAT | os.O_RDWR, 0o600)
    try:
        if os.name == "posix":
            os.fchmod(fd, 0o600)
        if fcntl is not None:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError as exc:
                raise LockContentionError("backup_already_running") from exc
        yield
    finally:
        if fcntl is not None:
            try:
                fcntl.flock(fd, fcntl.LOCK_UN)
            except OSError:
                pass
        os.close(fd)


def _assert_row_keys(row: object, allowed: frozenset[str], required: frozenset[str], table: str) -> dict:
    if not isinstance(row, dict):
        raise BackupError(f"invalid_{table}_row")
    keys = set(row.keys())
    if not required.issubset(keys) or not keys.issubset(allowed):
        raise BackupError(f"disallowed_{table}_columns")
    return row


def validate_export_payload(
    payload: object,
    *,
    require_exported_at: bool = True,
) -> dict:
    """Strictly validate that the payload matches the allowlisted CureMed export."""
    if not isinstance(payload, dict):
        raise BackupError("invalid_payload_root")

    expected_keys = TOP_LEVEL_KEYS if require_exported_at else (TOP_LEVEL_KEYS - {"exportedAt"})
    if set(payload.keys()) != expected_keys:
        raise BackupError("disallowed_payload_keys")

    if payload.get("schemaVersion") != 1:
        raise BackupError("unsupported_schema_version")

    if require_exported_at:
        exported_at = payload.get("exportedAt")
        if not isinstance(exported_at, str) or not exported_at:
            raise BackupError("invalid_exported_at")

    inst = payload.get("instance")
    if not isinstance(inst, dict) or set(inst.keys()) != INSTANCE_KEYS:
        raise BackupError("invalid_instance_metadata")
    if inst.get("name") != INSTANCE_NAME or inst.get("clientName") != CLIENT_NAME:
        raise BackupError("instance_allowlist_mismatch")
    instance_id = inst.get("instanceId")
    if not isinstance(instance_id, str) or not instance_id:
        raise BackupError("invalid_instance_id")

    for table, allowed, required in (
        ("chats", CHAT_KEYS, frozenset({"id", "remoteJid"})),
        ("contacts", CONTACT_KEYS, frozenset({"id", "remoteJid"})),
        ("media", MEDIA_KEYS, frozenset({"id", "messageId"})),
    ):
        rows = payload.get(table)
        if not isinstance(rows, list):
            raise BackupError(f"invalid_{table}_list")
        for row in rows:
            _assert_row_keys(row, allowed, required, table)

    messages = payload.get("messages")
    if not isinstance(messages, list):
        raise BackupError("invalid_messages_list")
    message_ids = set()
    for msg in messages:
        row = _assert_row_keys(msg, MESSAGE_KEYS, frozenset({"id"}), "messages")
        if not isinstance(row["id"], str) or not row["id"] or row["id"] in message_ids:
            raise BackupError("invalid_message_id")
        message_ids.add(row["id"])
        msg_key = row.get("key")
        if msg_key is not None:
            if not isinstance(msg_key, dict) or not set(msg_key.keys()).issubset(MESSAGE_KEY_JSON_KEYS):
                raise BackupError("disallowed_message_key_fields")
        msg_body = row.get("message")
        if msg_body is not None:
            if not isinstance(msg_body, dict) or not set(msg_body.keys()).issubset(MESSAGE_BODY_JSON_KEYS):
                raise BackupError("disallowed_message_body_fields")
            for val in msg_body.values():
                if val is not None and not isinstance(val, str):
                    raise BackupError("invalid_message_body_value")

    for reference in payload["media"]:
        if not isinstance(reference["messageId"], str) or reference["messageId"] not in message_ids:
            raise BackupError("unmatched_media_reference")
    return payload


def normalize_raw_postgres_export(raw_json: dict, exported_at: str) -> dict:
    """Validate SQL export envelope (checking instanceCount == 1) and attach exportedAt."""
    if not isinstance(raw_json, dict):
        raise BackupError("invalid_sql_export")
    if raw_json.get("instanceCount") != 1:
        raise BackupError("instance_count_mismatch")
    normalized = {
        "schemaVersion": raw_json.get("schemaVersion"),
        "exportedAt": exported_at,
        "instance": raw_json.get("instance"),
        "chats": raw_json.get("chats"),
        "contacts": raw_json.get("contacts"),
        "messages": raw_json.get("messages"),
        "media": raw_json.get("media"),
    }
    return validate_export_payload(normalized, require_exported_at=True)


def resolve_swarm_postgres_container(
    service_name: str = SWARM_SERVICE_NAME,
    *,
    timeout_seconds: float = 10.0,
) -> str:
    """Find the single running container ID for the Swarm PostgreSQL service."""
    cmd = [
        "docker",
        "ps",
        "--filter",
        f"label=com.docker.swarm.service.name={service_name}",
        "--filter",
        "status=running",
        "--format",
        "{{.ID}}",
    ]
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout_seconds, check=False)
    except (subprocess.TimeoutExpired, OSError) as exc:
        raise BackupError("docker_ps_failed") from exc
    if proc.returncode != 0:
        raise BackupError("docker_ps_failed")
    ids = [line.strip() for line in proc.stdout.splitlines() if line.strip()]
    if len(ids) != 1:
        raise BackupError("swarm_service_container_count_invalid")
    container_id = ids[0]
    if not re.fullmatch(r"[A-Za-z0-9_.-]+", container_id):
        raise BackupError("invalid_container_id")
    return container_id


def docker_postgres_export(
    service_name: str = SWARM_SERVICE_NAME,
    *,
    timeout_seconds: float = DEFAULT_EXPORT_TIMEOUT_SECONDS,
) -> dict:
    """Export allowlisted CureMed Evolution rows via read-only psql inside Swarm."""
    container_id = resolve_swarm_postgres_container(service_name)
    inner_cmd = (
        'exec psql -X -w -q -A -t -v ON_ERROR_STOP=1 '
        '-U "$POSTGRES_USER" -d "${POSTGRES_DB:-$POSTGRES_USER}"'
    )
    cmd = ["docker", "exec", "-i", "-u", "postgres", container_id, "sh", "-eu", "-c", inner_cmd]
    try:
        proc = subprocess.run(
            cmd,
            input=POSTGRES_EXPORT_SQL.encode("utf-8"),
            capture_output=True,
            timeout=timeout_seconds,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        raise BackupError("postgres_export_timeout") from exc
    except OSError as exc:
        raise BackupError("docker_exec_failed") from exc

    if proc.returncode != 0:
        raise BackupError("postgres_export_failed")

    # json_agg(row_to_json(...)) can span multiple lines. Decode the whole
    # document once so a second result or invalid UTF-8 is still rejected.
    try:
        raw_json = json.loads(proc.stdout.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise BackupError("postgres_export_invalid_json") from exc
    if not isinstance(raw_json, dict):
        raise BackupError("postgres_export_invalid_json")
    return raw_json


def encrypt_payload_bytes(payload: dict, key: bytes) -> bytes:
    """Gzip-compress validated JSON payload and encrypt with AES-256-GCM."""
    if len(key) != KEY_BYTES:
        raise BackupError("key_invalid_length")
    raw_json = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    compressed = gzip.compress(raw_json, compresslevel=6)
    nonce = os.urandom(NONCE_BYTES)
    ciphertext = AESGCM(key).encrypt(nonce, compressed, BACKUP_MAGIC)
    return BACKUP_MAGIC + nonce + ciphertext


def decrypt_and_verify_backup(
    backup_path: Path,
    key_path: Path,
    *,
    stat_fn: StatFn = _default_stat,
    enforce_posix: Optional[bool] = None,
) -> dict:
    """Isolated decrypt & strict schema verification directly from ``backup_path``."""
    if backup_path.is_symlink() or not backup_path.exists() or not backup_path.is_file():
        raise BackupError("backup_file_missing")

    key = load_key_file(key_path, stat_fn=stat_fn, enforce_posix=enforce_posix)
    try:
        blob = backup_path.read_bytes()
    except OSError as exc:
        raise BackupError("backup_file_unreadable") from exc

    min_len = len(BACKUP_MAGIC) + NONCE_BYTES + 16
    if len(blob) < min_len or not blob.startswith(BACKUP_MAGIC):
        raise BackupError("backup_header_invalid")

    nonce_start = len(BACKUP_MAGIC)
    nonce = blob[nonce_start : nonce_start + NONCE_BYTES]
    ciphertext = blob[nonce_start + NONCE_BYTES :]
    try:
        compressed = AESGCM(key).decrypt(nonce, ciphertext, BACKUP_MAGIC)
    except InvalidTag as exc:
        raise BackupError("backup_decrypt_failed") from exc

    try:
        raw_json = gzip.decompress(compressed)
        payload = json.loads(raw_json.decode("utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise BackupError("backup_payload_corrupt") from exc

    return validate_export_payload(payload, require_exported_at=True)


def parse_backup_timestamp(filename: str) -> Optional[datetime]:
    """Extract UTC timestamp only for filenames matching our exact backup pattern."""
    match = BACKUP_FILENAME_RE.fullmatch(filename)
    if match is None:
        return None
    try:
        return datetime.strptime(match.group(1), "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def prune_old_backups(
    output_dir: Path,
    key_path: Path,
    *,
    now_utc: datetime,
    keep_path: Path,
    retention_days: int = RETENTION_DAYS,
    stat_fn: StatFn = _default_stat,
    enforce_posix: Optional[bool] = None,
) -> int:
    """Delete ONLY own verified backup outputs older than ``retention_days``."""
    cutoff = now_utc - timedelta(days=retention_days)
    pruned = 0
    for entry in sorted(output_dir.iterdir(), key=lambda p: p.name):
        if entry == keep_path:
            continue
        if entry.is_symlink() or not entry.is_file():
            continue
        file_ts = parse_backup_timestamp(entry.name)
        if file_ts is None:
            continue
        if file_ts >= cutoff:
            continue
        # Only prune files verified to be our own valid encrypted outputs.
        try:
            verified = decrypt_and_verify_backup(
                entry,
                key_path,
                stat_fn=stat_fn,
                enforce_posix=enforce_posix,
            )
        except BackupError:
            continue
        if verified["exportedAt"] != file_ts.strftime("%Y-%m-%dT%H:%M:%SZ"):
            continue
        entry.unlink()
        pruned += 1
    return pruned


def _fsync_dir(dir_path: Path) -> None:
    if os.name != "posix":
        return
    fd = os.open(dir_path, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def run_backup(
    *,
    key_path: Path = DEFAULT_KEY_FILE,
    output_dir: Path = DEFAULT_OUTPUT_DIR,
    lock_path: Path = DEFAULT_LOCK_FILE,
    exporter_fn: Optional[ExporterFn] = None,
    now_fn: NowFn = _default_now,
    stat_fn: StatFn = _default_stat,
    enforce_posix: Optional[bool] = None,
    retention_days: int = RETENTION_DAYS,
) -> BackupSummary:
    """Run one locked, read-only, AESGCM-encrypted, isolated-verified backup."""
    exporter = exporter_fn or docker_postgres_export
    with acquire_flock(lock_path, stat_fn=stat_fn, enforce_posix=enforce_posix):
        check_private_dir(
            output_dir,
            create=True,
            stat_fn=stat_fn,
            enforce_posix=enforce_posix,
        )
        key = load_key_file(key_path, stat_fn=stat_fn, enforce_posix=enforce_posix)

        now_utc = now_fn().astimezone(timezone.utc)
        exported_at = now_utc.strftime("%Y-%m-%dT%H:%M:%SZ")
        final_name = f"curemed-evolution-backup-{now_utc.strftime('%Y%m%dT%H%M%SZ')}.enc"
        final_path = output_dir / final_name
        if final_path.is_symlink():
            raise BackupError("symlink_output_refused")
        if final_path.exists():
            raise BackupError("backup_already_exists")

        raw_export = exporter()
        payload = normalize_raw_postgres_export(raw_export, exported_at=exported_at)
        encrypted_blob = encrypt_payload_bytes(payload, key)

        fd, tmp_name = tempfile.mkstemp(
            prefix=".staging-backup-",
            suffix=".tmp",
            dir=str(output_dir),
        )
        staged_path = Path(tmp_name)
        try:
            if os.name == "posix":
                os.fchmod(fd, 0o600)
            with os.fdopen(fd, "wb", closefd=False) as stream:
                stream.write(encrypted_blob)
            os.fsync(fd)
            os.close(fd)
            fd = -1

            # Isolated decrypt & schema verification from the staged file on disk.
            verified = decrypt_and_verify_backup(
                staged_path,
                key_path,
                stat_fn=stat_fn,
                enforce_posix=enforce_posix,
            )
            if verified != payload:
                raise BackupError("isolated_verify_payload_mismatch")

            os.replace(staged_path, final_path)
            if os.name == "posix":
                os.chmod(final_path, 0o600)
            _fsync_dir(output_dir)
        except Exception:
            if fd != -1:
                try:
                    os.close(fd)
                except OSError:
                    pass
            try:
                staged_path.unlink(missing_ok=True)
            except OSError:
                pass
            raise

        pruned = prune_old_backups(
            output_dir,
            key_path,
            now_utc=now_utc,
            keep_path=final_path,
            retention_days=retention_days,
            stat_fn=stat_fn,
            enforce_posix=enforce_posix,
        )
        return BackupSummary(
            output_path=final_path,
            instance_id=payload["instance"]["instanceId"],
            chats=len(payload["chats"]),
            contacts=len(payload["contacts"]),
            messages=len(payload["messages"]),
            media=len(payload["media"]),
            pruned=pruned,
        )


def main(argv: Optional[list[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Daily encrypted read-only CureMed Evolution PostgreSQL backup.",
    )
    parser.add_argument("--key-file", type=Path, default=DEFAULT_KEY_FILE)
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT_DIR)
    parser.add_argument("--lock-file", type=Path, default=DEFAULT_LOCK_FILE)
    parser.add_argument(
        "--verify",
        type=Path,
        default=None,
        help="Decrypt and verify an existing backup file without printing private data.",
    )
    args = parser.parse_args(argv)

    if args.verify is not None:
        try:
            verified = decrypt_and_verify_backup(args.verify, args.key_file)
        except BackupError as exc:
            sys.stderr.write(f"ERROR action=verify reason={exc.code}\n")
            return 2
        sys.stdout.write(
            f"VERIFIED instance={INSTANCE_NAME} "
            f"chats={len(verified['chats'])} contacts={len(verified['contacts'])} "
            f"messages={len(verified['messages'])} media={len(verified['media'])}\n"
        )
        return 0

    try:
        summary = run_backup(
            key_path=args.key_file,
            output_dir=args.output_dir,
            lock_path=args.lock_file,
        )
    except LockContentionError as exc:
        sys.stderr.write(f"WARN action=backup reason={exc.code}\n")
        return 2
    except BackupError as exc:
        sys.stderr.write(f"ERROR action=backup reason={exc.code}\n")
        return 2
    except Exception:
        sys.stderr.write("ERROR action=backup reason=unexpected_failure\n")
        return 2

    sys.stdout.write(
        f"BACKUP_OK instance={INSTANCE_NAME} file={summary.output_path.name} "
        f"chats={summary.chats} contacts={summary.contacts} "
        f"messages={summary.messages} media={summary.media} pruned={summary.pruned}\n"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
