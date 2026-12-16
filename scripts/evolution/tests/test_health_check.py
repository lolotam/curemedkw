"""Offline unit tests for scripts/evolution/health_check.py."""

from __future__ import annotations

import json
from http.server import BaseHTTPRequestHandler, HTTPServer
import os
from pathlib import Path
import shutil
import subprocess
import sys
import threading
import tempfile
import unittest
from unittest.mock import patch

SCRIPTS_EVOLUTION_DIR = Path(__file__).resolve().parents[1]
if str(SCRIPTS_EVOLUTION_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_EVOLUTION_DIR))

import health_check as hc  # noqa: E402


class _FakeCompletedProcess:
    def __init__(self, returncode: int = 0, stdout: bytes = b"", stderr: bytes = b"") -> None:
        self.returncode = returncode
        self.stdout = stdout
        self.stderr = stderr


class HealthCheckClassificationTests(unittest.TestCase):
    def test_classifies_provider_states_and_identity(self) -> None:
        cases = [
            (b'PROBE_STATUS=http\nHTTP_CODE=200\nCHUNKED=0\nBODY_START\n{"instance":{"instanceName":"curemed","state":"open"}}', "open", "ok"),
            (b'PROBE_STATUS=http\nHTTP_CODE=200\nCHUNKED=0\nBODY_START\n{"instance":{"instanceName":"curemed","state":"connecting"}}', "connecting", "connecting"),
            (b'PROBE_STATUS=http\nHTTP_CODE=200\nCHUNKED=0\nBODY_START\n{"instance":{"instanceName":"curemed","state":"qr"}}', "connecting", "connecting"),
            (b'PROBE_STATUS=http\nHTTP_CODE=200\nCHUNKED=0\nBODY_START\n{"instance":{"instanceName":"curemed","state":"close"}}', "closed", "provider_closed"),
            (b'PROBE_STATUS=http\nHTTP_CODE=200\nCHUNKED=0\nBODY_START\n{"instance":{"instanceName":"curemed","state":"disconnected"}}', "closed", "provider_closed"),
            (b'PROBE_STATUS=http\nHTTP_CODE=200\nCHUNKED=0\nBODY_START\n{"instance":{"instanceName":"curemed","state":"weird"}}', "unknown", "unrecognized_state"),
            (b'PROBE_STATUS=http\nHTTP_CODE=200\nCHUNKED=0\nBODY_START\n{"instance":{"instanceName":"other","state":"open"}}', "unknown", "identity_mismatch"),
            (b'PROBE_STATUS=http\nHTTP_CODE=200\nCHUNKED=0\nBODY_START\n{"instanceName":"other","instance":{"instanceName":"curemed","state":"open"}}', "unknown", "identity_mismatch"),
            (b'PROBE_STATUS=http\nHTTP_CODE=401\n', "endpoint_unauthorized", "endpoint_unauthorized"),
            (b'PROBE_STATUS=http\nHTTP_CODE=403\n', "endpoint_unauthorized", "endpoint_unauthorized"),
            (b'PROBE_STATUS=http\nHTTP_CODE=302\n', "unknown", "redirect_blocked"),
            (b'PROBE_STATUS=http\nHTTP_CODE=500\n', "unknown", "http_error"),
            (b'PROBE_STATUS=invalid_config\n', "unknown", "invalid_config"),
            (b'PROBE_STATUS=connect_failed\n', "unknown", "provider_unreachable"),
        ]
        for raw, expected_cls, expected_reason in cases:
            with self.subTest(expected_cls=expected_cls, expected_reason=expected_reason):
                outcome = hc.parse_container_probe_output(raw)
                self.assertEqual(outcome.classification, expected_cls)
                self.assertEqual(outcome.reason, expected_reason)

    def test_decodes_chunked_200_response(self) -> None:
        body = b'{"instance":{"instanceName":"curemed","state":"open"}}'
        chunked = f"{len(body):x}\r\n".encode("ascii") + body + b"\r\n0\r\n\r\n"
        raw = b"PROBE_STATUS=http\nHTTP_CODE=200\nCHUNKED=1\nBODY_START\n" + chunked
        outcome = hc.parse_container_probe_output(raw)
        self.assertEqual(outcome.classification, "open")
        self.assertEqual(outcome.provider_state, "open")

    def test_probe_script_enforces_fixed_origin_and_read_only_path(self) -> None:
        success_path = hc.CONTAINER_PROBE_SCRIPT.split("unset api_key\n", 2)[-1].split('status_line=""')[0]
        self.assertNotIn("exec 3>&-", success_path)
        self.assertIn(f"head -c {hc.MAX_RESPONSE_BYTES + 1}", hc.CONTAINER_PROBE_SCRIPT)
        self.assertIn('http://curemed-evolution:8080', hc.CONTAINER_PROBE_SCRIPT)
        self.assertIn('GET /instance/connectionState/curemed HTTP/1.1', hc.CONTAINER_PROBE_SCRIPT)
        self.assertNotIn('/instance/connect/', hc.CONTAINER_PROBE_SCRIPT)
        self.assertNotIn('/instance/restart/', hc.CONTAINER_PROBE_SCRIPT)
        self.assertNotIn('/instance/logout/', hc.CONTAINER_PROBE_SCRIPT)
        self.assertIn('unset api_key', hc.CONTAINER_PROBE_SCRIPT)

    def test_real_bash_reads_response_on_same_descriptor(self) -> None:
        bash = "C:/Program Files/Git/bin/bash.exe" if os.name == "nt" else shutil.which("bash")
        if not bash or not Path(bash).exists():
            self.skipTest("Bash not installed")

        class Fixture(BaseHTTPRequestHandler):
            def do_GET(self):
                if self.path != hc.CONNECTION_STATE_PATH or self.headers.get("apikey") != "fixture":
                    self.send_error(400)
                    return
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b'{"instance":{"instanceName":"curemed","state":"open"}}')

            def log_message(self, *_args):
                pass

        with HTTPServer(("127.0.0.1", 0), Fixture) as server:
            server.timeout = 5
            thread = threading.Thread(target=server.handle_request, daemon=True)
            thread.start()
            probe = hc.CONTAINER_PROBE_SCRIPT.replace("/dev/tcp/curemed-evolution/8080",
                                                        f"/dev/tcp/127.0.0.1/{server.server_port}")
            result = subprocess.run([bash, "-s"], input=probe.encode("ascii"), timeout=6,
                                    capture_output=True, check=True, env=dict(os.environ,
                                    CUREMED_EVOLUTION_URL=hc.ALLOWED_ORIGIN, CUREMED_EVOLUTION_API_KEY="fixture"))
            thread.join(6)
        self.assertEqual(hc.parse_container_probe_output(result.stdout).classification, "open")

    def test_docker_probe_passes_no_secrets_in_args_and_handles_timeout(self) -> None:

        seen_cmds = []

        def fake_run(cmd, **kwargs):
            seen_cmds.append((cmd, kwargs))
            return _FakeCompletedProcess(
                returncode=0,
                stdout=b'PROBE_STATUS=http\nHTTP_CODE=200\nCHUNKED=0\nBODY_START\n{"instance":{"instanceName":"curemed","state":"open"}}',
            )

        with patch("subprocess.run", side_effect=fake_run):
            outcome = hc.docker_container_probe(timeout_seconds=5.0)
        self.assertEqual(outcome.classification, "open")
        cmd, kwargs = seen_cmds[0]
        self.assertEqual(
            cmd,
            ["docker", "exec", "-i", hc.CONTAINER_NAME, "timeout", "5", "bash", "-s"],
        )
        self.assertEqual(kwargs["timeout"], 6.0)
        self.assertNotIn("CUREMED_EVOLUTION_API_KEY", " ".join(cmd))

        with patch("subprocess.run", side_effect=subprocess.TimeoutExpired(cmd="docker", timeout=5.0)):
            timeout_outcome = hc.docker_container_probe(timeout_seconds=5.0)
        self.assertEqual(timeout_outcome.classification, "unknown")
        self.assertEqual(timeout_outcome.reason, "timeout")


class HealthCheckTransitionsAndStateTests(unittest.TestCase):
    def test_connecting_grace_120s_and_recovery_alerts(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            state_file = root / "state" / "health.json"
            lock_file = root / "lock" / "health.lock"
            emitted: list[str] = []
            clock = {"t": 1000.0}
            outcomes = iter(
                [
                    hc.ProbeOutcome("open", "open", "ok"),
                    hc.ProbeOutcome("connecting", "connecting", "connecting"),
                    hc.ProbeOutcome("connecting", "connecting", "connecting"),
                    hc.ProbeOutcome("connecting", "connecting", "connecting"),
                    hc.ProbeOutcome("connecting", "connecting", "connecting"),
                    hc.ProbeOutcome("open", "open", "ok"),
                ]
            )

            # t=1000: open -> no alert
            s0 = hc.run_health_check(
                state_path=state_file,
                lock_path=lock_file,
                probe_fn=lambda _: next(outcomes),
                now_fn=lambda: clock["t"],
                emit_fn=emitted.append,
            )
            self.assertEqual(s0["classification"], "open")
            self.assertFalse(s0["alert_active"])
            self.assertEqual(emitted, [])

            # t=1060: connecting (0s elapsed, within 120s grace) -> no alert
            clock["t"] = 1060.0
            s1 = hc.run_health_check(
                state_path=state_file,
                lock_path=lock_file,
                probe_fn=lambda _: next(outcomes),
                now_fn=lambda: clock["t"],
                emit_fn=emitted.append,
            )
            self.assertEqual(s1["classification"], "connecting")
            self.assertFalse(s1["connecting_grace_exceeded"])
            self.assertFalse(s1["alert_active"])
            self.assertEqual(emitted, [])

            # t=1180: connecting (120s elapsed, still <= 120s boundary) -> no alert
            clock["t"] = 1180.0
            s2 = hc.run_health_check(
                state_path=state_file,
                lock_path=lock_file,
                probe_fn=lambda _: next(outcomes),
                now_fn=lambda: clock["t"],
                emit_fn=emitted.append,
            )
            self.assertFalse(s2["connecting_grace_exceeded"])
            self.assertEqual(emitted, [])

            # t=1181: connecting (121s elapsed > 120s) -> ALERT emitted once
            clock["t"] = 1181.0
            s3 = hc.run_health_check(
                state_path=state_file,
                lock_path=lock_file,
                probe_fn=lambda _: next(outcomes),
                now_fn=lambda: clock["t"],
                emit_fn=emitted.append,
            )
            self.assertTrue(s3["connecting_grace_exceeded"])
            self.assertTrue(s3["alert_active"])
            self.assertEqual(len(emitted), 1)
            self.assertIn("ALERT", emitted[0])
            self.assertIn("connecting_grace_exceeded", emitted[0])

            # t=1241: still connecting -> no duplicate alert
            clock["t"] = 1241.0
            s4 = hc.run_health_check(
                state_path=state_file,
                lock_path=lock_file,
                probe_fn=lambda _: next(outcomes),
                now_fn=lambda: clock["t"],
                emit_fn=emitted.append,
            )
            self.assertTrue(s4["alert_active"])
            self.assertEqual(len(emitted), 1)

            # t=1301: recovered to open -> RECOVERY emitted once
            clock["t"] = 1301.0
            s5 = hc.run_health_check(
                state_path=state_file,
                lock_path=lock_file,
                probe_fn=lambda _: next(outcomes),
                now_fn=lambda: clock["t"],
                emit_fn=emitted.append,
            )
            self.assertEqual(s5["classification"], "open")
            self.assertFalse(s5["alert_active"])
            self.assertIsNone(s5["connecting_since_epoch"])
            self.assertEqual(len(emitted), 2)
            self.assertIn("RECOVERY", emitted[1])

    def test_closed_to_connecting_does_not_emit_premature_recovery(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            state_file = root / "health.json"
            lock_file = root / "health.lock"
            emitted: list[str] = []

            hc.run_health_check(
                state_path=state_file,
                lock_path=lock_file,
                probe_fn=lambda _: hc.ProbeOutcome("closed", "close", "provider_closed"),
                now_fn=lambda: 2000.0,
                emit_fn=emitted.append,
            )
            self.assertEqual(len(emitted), 1)
            self.assertIn("ALERT", emitted[0])

            # Built-in reconnect starts; still not open so no RECOVERY yet
            s_conn = hc.run_health_check(
                state_path=state_file,
                lock_path=lock_file,
                probe_fn=lambda _: hc.ProbeOutcome("connecting", "connecting", "connecting"),
                now_fn=lambda: 2060.0,
                emit_fn=emitted.append,
            )
            self.assertTrue(s_conn["alert_active"])
            self.assertEqual(len(emitted), 1)

            # Finally open -> RECOVERY
            s_open = hc.run_health_check(
                state_path=state_file,
                lock_path=lock_file,
                probe_fn=lambda _: hc.ProbeOutcome("open", "open", "ok"),
                now_fn=lambda: 2100.0,
                emit_fn=emitted.append,
            )
            self.assertFalse(s_open["alert_active"])
            self.assertEqual(len(emitted), 2)
            self.assertIn("RECOVERY", emitted[1])

    def test_stale_detection_at_120s_boundary_and_no_raw_leak(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            state_file = root / "health.json"
            lock_file = root / "health.lock"

            hc.run_health_check(
                state_path=state_file,
                lock_path=lock_file,
                probe_fn=lambda _: hc.ProbeOutcome("open", "open", "ok"),
                now_fn=lambda: 5000.0,
                emit_fn=lambda _: None,
            )
            not_stale = hc.read_health_state(state_file, now_epoch=5120.0)
            self.assertFalse(not_stale["stale"])
            stale = hc.read_health_state(state_file, now_epoch=5121.0)
            self.assertTrue(stale["stale"])
            # No temp files left behind
            leftovers = [p for p in root.iterdir() if p.name.startswith(".health-state-")]
            self.assertEqual(leftovers, [])
            # Verify no unexpected keys
            persisted = json.loads(state_file.read_text(encoding="utf-8"))
            self.assertNotIn("api_key", persisted)
            self.assertNotIn("raw_error", persisted)

    def test_flock_contention_returns_safely(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            state_file = root / "health.json"
            lock_file = root / "health.lock"

            class _FakeFcntl:
                LOCK_EX = 2
                LOCK_NB = 4
                LOCK_UN = 8

                @staticmethod
                def flock(_fd, _op):
                    raise BlockingIOError("busy")

            with patch.object(hc, "fcntl", _FakeFcntl):
                with self.assertRaises(hc.LockContentionError):
                    hc.run_health_check(
                        state_path=state_file,
                        lock_path=lock_file,
                        probe_fn=lambda _: hc.ProbeOutcome("open", "open", "ok"),
                    )
                rc = hc.main(["--state-file", str(state_file), "--lock-file", str(lock_file)])
                self.assertEqual(rc, 0)
            self.assertFalse(state_file.exists())


if __name__ == "__main__":
    unittest.main()
