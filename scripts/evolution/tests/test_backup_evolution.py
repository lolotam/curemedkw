"""Offline unit tests for scripts/evolution/backup_evolution.py."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import io
import json
import os
from pathlib import Path
import stat
import sys
import tempfile
import unittest
from unittest.mock import patch

SCRIPTS_EVOLUTION_DIR = Path(__file__).resolve().parents[1]
if str(SCRIPTS_EVOLUTION_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_EVOLUTION_DIR))

import backup_evolution as be  # noqa: E402


def _sample_sql_export() -> dict:
    return {
        "schemaVersion": 1,
        "instanceCount": 1,
        "instance": {
            "instanceId": "inst-curemed-001",
            "name": "curemed",
            "clientName": "curemed_evolution",
        },
        "chats": [
            {
                "id": "chat-1",
                "remoteJid": "96550000001@s.whatsapp.net",
                "name": "Private Customer Name",
                "createdAt": "2026-11-01T10:00:00.000Z",
                "updatedAt": "2026-11-02T10:00:00.000Z",
            }
        ],
        "contacts": [
            {
                "id": "contact-1",
                "remoteJid": "96550000001@s.whatsapp.net",
                "pushName": "Private Push Name",
                "createdAt": "2026-11-01T10:00:00.000Z",
                "updatedAt": "2026-11-02T10:00:00.000Z",
            }
        ],
        "messages": [
            {
                "id": "msg-1",
                "key": {
                    "remoteJid": "96550000001@s.whatsapp.net",
                    "id": "WAMID1",
                    "fromMe": False,
                },
                "pushName": "Private Push Name",
                "messageType": "conversation",
                "message": {"text": "Sensitive private message body"},
                "messageTimestamp": 1793872800,
                "status": "DELIVERY_ACK",
            }
        ],
        "media": [
            {
                "id": "media-1",
                "fileName": "photo.jpg",
                "mimetype": "image/jpeg",
                "messageId": "msg-1",
            }
        ],
    }


def _fake_stat(mode: int, uid: int = 0):
    def _stat(_path: Path) -> os.stat_result:
        return os.stat_result((mode, 0, 0, 1, uid, 0, 32, 0, 0, 0))

    return _stat


class BackupSqlAndAllowlistTests(unittest.TestCase):
    def test_sql_is_read_only_repeatable_read_and_allowlisted(self) -> None:
        sql = be.POSTGRES_EXPORT_SQL
        self.assertIn("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;", sql)
        self.assertIn("WHERE \"name\" = 'curemed' AND \"clientName\" = 'curemed_evolution'", sql)
        for forbidden in ("INSERT ", "UPDATE ", "DELETE ", "DROP ", "ALTER ", "Session", "Auth", "token", "mediaKey", "signedUrl"):
            self.assertNotIn(forbidden, sql)

    def test_docker_postgres_export_resolves_single_swarm_container(self) -> None:
        calls = []

        def fake_run(cmd, **kwargs):
            calls.append((cmd, kwargs))
            if cmd[:2] == ["docker", "ps"]:
                return type("P", (), {"returncode": 0, "stdout": "abc123def456\n", "stderr": b""})()
            return type(
                "P",
                (),
                {
                    "returncode": 0,
                    "stdout": json.dumps(_sample_sql_export(), indent=2).encode("utf-8"),
                    "stderr": b"",
                },
            )()

        with patch("subprocess.run", side_effect=fake_run):
            exported = be.docker_postgres_export()
        self.assertEqual(exported["instance"]["name"], "curemed")
        self.assertEqual(calls[0][0][0:4], ["docker", "ps", "--filter", f"label=com.docker.swarm.service.name={be.SWARM_SERVICE_NAME}"])
        exec_cmd = calls[1][0]
        self.assertEqual(exec_cmd[:6], ["docker", "exec", "-i", "-u", "postgres", "abc123def456"])
        self.assertIn("POSTGRES_USER", exec_cmd[-1])
        self.assertIn("POSTGRES_DB", exec_cmd[-1])

    def test_docker_postgres_export_rejects_zero_or_multiple_containers(self) -> None:
        for stdout in ("", "c1\nc2\n"):
            with patch("subprocess.run", return_value=type("P", (), {"returncode": 0, "stdout": stdout, "stderr": ""})()):
                with self.assertRaises(be.BackupError) as ctx:
                    be.resolve_swarm_postgres_container()
                self.assertEqual(ctx.exception.code, "swarm_service_container_count_invalid")

    def test_allowlist_rejects_disallowed_instance_columns_or_raw_payloads(self) -> None:
        orphan = _sample_sql_export()
        orphan["media"][0]["messageId"] = "absent"
        with self.assertRaisesRegex(be.BackupError, "unmatched_media_reference"):
            be.normalize_raw_postgres_export(orphan, "2026-12-15T03:15:00Z")

        bad_client = _sample_sql_export()
        bad_client["instance"]["clientName"] = "other_client"
        with self.assertRaises(be.BackupError):
            be.normalize_raw_postgres_export(bad_client, "2026-12-15T03:15:00Z")

        bad_count = _sample_sql_export()
        bad_count["instanceCount"] = 2
        with self.assertRaises(be.BackupError):
            be.normalize_raw_postgres_export(bad_count, "2026-12-15T03:15:00Z")

        bad_msg_key = _sample_sql_export()
        bad_msg_key["messages"][0]["key"]["participant"] = "leak"
        with self.assertRaises(be.BackupError):
            be.normalize_raw_postgres_export(bad_msg_key, "2026-12-15T03:15:00Z")

        bad_msg_body = _sample_sql_export()
        bad_msg_body["messages"][0]["message"]["mediaKey"] = "secret"
        with self.assertRaises(be.BackupError):
            be.normalize_raw_postgres_export(bad_msg_body, "2026-12-15T03:15:00Z")

        bad_media_col = _sample_sql_export()
        bad_media_col["media"][0]["signedUrl"] = "https://secret"
        with self.assertRaises(be.BackupError):
            be.normalize_raw_postgres_export(bad_media_col, "2026-12-15T03:15:00Z")


class BackupEncryptionPermissionsAndRetentionTests(unittest.TestCase):
    def _write_key(self, path: Path, data: bytes | None = None) -> bytes:
        key = os.urandom(32) if data is None else data
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(key)
        return key

    def test_enforces_0600_key_0700_dirs_and_key_length(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            key_path = root / "keys" / "backup.key"
            self._write_key(key_path)

            # Insecure 0644 key mode rejected under POSIX checks
            def stat_insecure_key(p: Path):
                if p == key_path:
                    return _fake_stat(stat.S_IFREG | 0o644, uid=getattr(os, "getuid", lambda: 0)())(p)
                return _fake_stat(stat.S_IFDIR | 0o700, uid=getattr(os, "getuid", lambda: 0)())(p)

            with self.assertRaises(be.BackupError) as ctx:
                be.load_key_file(key_path, stat_fn=stat_insecure_key, enforce_posix=True)
            self.assertEqual(ctx.exception.code, "key_permissions_insecure")

            # Insecure 0755 key dir rejected
            def stat_insecure_dir(p: Path):
                if p == key_path.parent:
                    return _fake_stat(stat.S_IFDIR | 0o755, uid=getattr(os, "getuid", lambda: 0)())(p)
                return _fake_stat(stat.S_IFREG | 0o600, uid=getattr(os, "getuid", lambda: 0)())(p)

            with self.assertRaises(be.BackupError) as ctx2:
                be.load_key_file(key_path, stat_fn=stat_insecure_dir, enforce_posix=True)
            self.assertEqual(ctx2.exception.code, "dir_permissions_insecure")

            # Short key rejected
            short_key = root / "keys" / "short.key"
            self._write_key(short_key, b"too-short")
            with self.assertRaises(be.BackupError) as ctx3:
                be.load_key_file(short_key, enforce_posix=False)
            self.assertEqual(ctx3.exception.code, "key_invalid_length")

    def test_end_to_end_aesgcm_isolated_verify_atomic_publish_and_14_day_retention(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            key_path = root / "keys" / "backup.key"
            output_dir = root / "backups"
            lock_path = root / "lock" / "backup.lock"
            key = self._write_key(key_path)
            output_dir.mkdir(parents=True, exist_ok=True)

            now = datetime(2026, 12, 15, 3, 15, 0, tzinfo=timezone.utc)

            def write_fake_verified_backup(ts: datetime) -> Path:
                name = f"curemed-evolution-backup-{ts.strftime('%Y%m%dT%H%M%SZ')}.enc"
                p = output_dir / name
                payload = be.normalize_raw_postgres_export(
                    _sample_sql_export(),
                    exported_at=ts.strftime("%Y-%m-%dT%H:%M:%SZ"),
                )
                p.write_bytes(be.encrypt_payload_bytes(payload, key))
                return p

            # Exactly 14 days old -> KEPT
            exact_14d = write_fake_verified_backup(now - timedelta(days=14))
            # 14 days + 1 second old -> PRUNED
            expired_14d_1s = write_fake_verified_backup(now - timedelta(days=14, seconds=1))
            # 20 days old -> PRUNED
            expired_20d = write_fake_verified_backup(now - timedelta(days=20))
            renamed = output_dir / "curemed-evolution-backup-20250102T000000Z.enc"
            renamed.write_bytes(exact_14d.read_bytes())
            # Unverified / corrupt file with matching old timestamp -> KEPT (not own verified output)
            corrupt_old = output_dir / "curemed-evolution-backup-20250101T000000Z.enc"
            corrupt_old.write_bytes(b"NOT_A_VALID_CMEVO_BACKUP")
            # Foreign file -> KEPT
            foreign = output_dir / "other-service.tar.gz"
            foreign.write_bytes(b"keep me")

            summary = be.run_backup(
                key_path=key_path,
                output_dir=output_dir,
                lock_path=lock_path,
                exporter_fn=_sample_sql_export,
                now_fn=lambda: now,
                enforce_posix=False,
            )

            self.assertEqual(summary.instance_id, "inst-curemed-001")
            self.assertEqual(summary.chats, 1)
            self.assertEqual(summary.contacts, 1)
            self.assertEqual(summary.messages, 1)
            self.assertEqual(summary.media, 1)
            self.assertEqual(summary.pruned, 2)

            self.assertTrue(summary.output_path.exists())
            self.assertTrue(exact_14d.exists())
            self.assertTrue(renamed.exists())
            self.assertFalse(expired_14d_1s.exists())
            self.assertFalse(expired_20d.exists())
            self.assertTrue(corrupt_old.exists())
            self.assertTrue(foreign.exists())

            # No leftover staging temp files
            self.assertEqual([p for p in output_dir.iterdir() if p.name.startswith(".staging-")], [])

            # Isolated decrypt verify works on published file
            decrypted = be.decrypt_and_verify_backup(summary.output_path, key_path, enforce_posix=False)
            self.assertEqual(decrypted["messages"][0]["message"]["text"], "Sensitive private message body")

    def test_failed_isolated_verify_never_publishes_or_prunes(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            key_path = root / "keys" / "backup.key"
            output_dir = root / "backups"
            lock_path = root / "lock" / "backup.lock"
            key = self._write_key(key_path)
            output_dir.mkdir(parents=True, exist_ok=True)

            now = datetime(2026, 12, 15, 3, 15, 0, tzinfo=timezone.utc)
            old_ts = now - timedelta(days=20)
            old_file = output_dir / f"curemed-evolution-backup-{old_ts.strftime('%Y%m%dT%H%M%SZ')}.enc"
            old_file.write_bytes(
                be.encrypt_payload_bytes(
                    be.normalize_raw_postgres_export(_sample_sql_export(), old_ts.strftime("%Y-%m-%dT%H:%M:%SZ")),
                    key,
                )
            )

            with patch.object(be, "decrypt_and_verify_backup", side_effect=be.BackupError("backup_decrypt_failed")):
                with self.assertRaises(be.BackupError) as ctx:
                    be.run_backup(
                        key_path=key_path,
                        output_dir=output_dir,
                        lock_path=lock_path,
                        exporter_fn=_sample_sql_export,
                        now_fn=lambda: now,
                        enforce_posix=False,
                    )
            self.assertEqual(ctx.exception.code, "backup_decrypt_failed")
            # Old backup untouched, no new backup published, no staging file left
            self.assertEqual(list(output_dir.iterdir()), [old_file])

    def test_cli_never_prints_private_data_and_handles_lock_contention(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            key_path = root / "keys" / "backup.key"
            output_dir = root / "backups"
            lock_path = root / "lock" / "backup.lock"
            self._write_key(key_path)

            stdout_buf = io.StringIO()
            stderr_buf = io.StringIO()
            with (
                patch.object(be, "docker_postgres_export", side_effect=_sample_sql_export),
                patch.object(sys, "stdout", stdout_buf),
                patch.object(sys, "stderr", stderr_buf),
            ):
                rc = be.main(
                    [
                        "--key-file",
                        str(key_path),
                        "--output-dir",
                        str(output_dir),
                        "--lock-file",
                        str(lock_path),
                    ]
                )
            self.assertEqual(rc, 0)
            out = stdout_buf.getvalue() + stderr_buf.getvalue()
            self.assertIn("BACKUP_OK", out)
            for private_token in ("96550000001", "Private Customer Name", "Private Push Name", "Sensitive private message body"):
                self.assertNotIn(private_token, out)

            class _FakeFcntl:
                LOCK_EX = 2
                LOCK_NB = 4
                LOCK_UN = 8

                @staticmethod
                def flock(_fd, _op):
                    raise BlockingIOError("busy")

            with patch.object(be, "fcntl", _FakeFcntl):
                rc_locked = be.main(
                    [
                        "--key-file",
                        str(key_path),
                        "--output-dir",
                        str(output_dir),
                        "--lock-file",
                        str(lock_path),
                    ]
                )
                self.assertEqual(rc_locked, 2)


if __name__ == "__main__":
    unittest.main()
