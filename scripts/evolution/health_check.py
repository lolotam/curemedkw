#!/usr/bin/env python3
"""Read-only health checker for the fixed CureMed Evolution WhatsApp instance.

Runs on the Linux host (via systemd timer every 60s), acquires a local flock,
executes a single read-only GET /instance/connectionState/curemed probe inside
the already-configured ``cloud-supabase-hns8fw-supabase-edge-functions``
container using only bash, timeout, and coreutils (no curl/wget/deno/python),
never forwards credentials to the host, command arguments, or logs, writes an
atomic safe state file, and emits transition alerts and recovery notices only
to the local systemd journal.

Built-in reconnect only: this tool never issues connect, restart, reset, or
retry requests.
"""

from __future__ import annotations

import argparse
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import stat
import sys
import tempfile
import time
from typing import Callable, Iterator, Optional

try:
    import fcntl
except ImportError:  # pragma: no cover - Windows test host only
    fcntl = None  # type: ignore[assignment]


CONTAINER_NAME = "cloud-supabase-hns8fw-supabase-edge-functions"
ALLOWED_ORIGIN = "http://curemed-evolution:8080"
INSTANCE_NAME = "curemed"
CONNECTION_STATE_PATH = f"/instance/connectionState/{INSTANCE_NAME}"

DEFAULT_TIMEOUT_SECONDS = 5.0
CONNECTING_GRACE_SECONDS = 120.0
STALE_AFTER_SECONDS = 120.0
MAX_RESPONSE_BYTES = 65536

DEFAULT_STATE_DIR = Path("/var/lib/curemed/evolution")
DEFAULT_STATE_FILE = DEFAULT_STATE_DIR / "health-state.json"
DEFAULT_LOCK_FILE = Path("/run/curemed-evolution-health/health.lock")

VALID_CLASSIFICATIONS = (
    "open",
    "connecting",
    "closed",
    "unknown",
    "endpoint_unauthorized",
)

# Executed inside the edge-functions container via ``bash -s`` stdin.
# Uses only bash builtins, ``timeout`` (from outside or inside), and coreutils
# ``head``. Never echoes or logs CUREMED_EVOLUTION_API_KEY or headers.
CONTAINER_PROBE_SCRIPT = r"""set -u
origin="${CUREMED_EVOLUTION_URL:-}"
origin="${origin#"${origin%%[![:space:]]*}"}"
origin="${origin%"${origin##*[![:space:]]}"}"
if [ "${origin%/}" != "http://curemed-evolution:8080" ]; then
  printf 'PROBE_STATUS=invalid_config\n'
  exit 0
fi

api_key="${CUREMED_EVOLUTION_API_KEY:-}"
if [ -z "$api_key" ]; then
  printf 'PROBE_STATUS=invalid_config\n'
  exit 0
fi
case "$api_key" in
  *$'\r'*|*$'\n'*)
    printf 'PROBE_STATUS=invalid_config\n'
    exit 0
    ;;
esac

if ! exec 3<>/dev/tcp/curemed-evolution/8080 2>/dev/null; then
  printf 'PROBE_STATUS=connect_failed\n'
  exit 0
fi

if ! printf 'GET /instance/connectionState/curemed HTTP/1.1\r\nHost: curemed-evolution:8080\r\napikey: %s\r\nAccept: application/json\r\nConnection: close\r\n\r\n' "$api_key" >&3; then
  unset api_key
  exec 3>&- 2>/dev/null || true
  exec 3<&- 2>/dev/null || true
  printf 'PROBE_STATUS=write_failed\n'
  exit 0
fi
unset api_key
# FD 3 is bidirectional. Keep it open until the response is consumed.

status_line=""
if ! IFS= read -r status_line <&3; then
  exec 3<&- 2>/dev/null || true
  printf 'PROBE_STATUS=empty_response\n'
  exit 0
fi
status_line="${status_line%$'\r'}"
http_code=""
if [[ "$status_line" =~ ^HTTP/[0-9]+\.[0-9]+[[:space:]]+([0-9]{3}) ]]; then
  http_code="${BASH_REMATCH[1]}"
else
  exec 3<&- 2>/dev/null || true
  printf 'PROBE_STATUS=invalid_http\n'
  exit 0
fi

is_chunked=0
header_count=0
while IFS= read -r header_line <&3; do
  header_line="${header_line%$'\r'}"
  if [ -z "$header_line" ]; then
    break
  fi
  header_count=$((header_count + 1))
  if [ "$header_count" -gt 128 ]; then
    exec 3<&- 2>/dev/null || true
    printf 'PROBE_STATUS=headers_too_large\n'
    exit 0
  fi
  lower_hdr="${header_line,,}"
  if [[ "$lower_hdr" == transfer-encoding:*chunked* ]]; then
    is_chunked=1
  fi
done

if [ "$http_code" != "200" ]; then
  exec 3<&- 2>/dev/null || true
  printf 'PROBE_STATUS=http\nHTTP_CODE=%s\n' "$http_code"
  exit 0
fi

printf 'PROBE_STATUS=http\nHTTP_CODE=200\nCHUNKED=%s\nBODY_START\n' "$is_chunked"
head -c 65537 <&3
exec 3<&- 2>/dev/null || true
"""


class LockContentionError(RuntimeError):
    """Raised when another health-check process already holds the lock."""


@dataclass(frozen=True)
class ProbeOutcome:
    """Safe, credential-free classification of one read-only probe."""

    classification: str
    provider_state: Optional[str]
    reason: str


ProbeFn = Callable[[float], ProbeOutcome]
EmitFn = Callable[[str], None]


def utc_iso(epoch: float) -> str:
    """Format an epoch timestamp as canonical UTC ISO-8601."""
    return datetime.fromtimestamp(epoch, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def ensure_private_dir(path: Path) -> None:
    """Ensure ``path`` exists as a non-symlink directory with 0700 permissions on POSIX."""
    if path.is_symlink():
        raise PermissionError("Refusing symlink directory")
    path.mkdir(parents=True, exist_ok=True)
    if path.is_symlink() or not path.is_dir():
        raise PermissionError("Target path is not a directory")
    if os.name == "posix":
        os.chmod(path, 0o700)
        st = os.stat(path, follow_symlinks=False)
        if st.st_uid != os.getuid():
            raise PermissionError("Directory owner mismatch")
        if stat.S_IMODE(st.st_mode) != 0o700:
            raise PermissionError("Directory permissions must be 0700")


@contextmanager
def acquire_flock(lock_path: Path) -> Iterator[None]:
    """Acquire an exclusive non-blocking flock on ``lock_path``."""
    ensure_private_dir(lock_path.parent)
    if lock_path.is_symlink():
        raise PermissionError("Refusing symlink lock file")
    fd = os.open(lock_path, os.O_CREAT | os.O_RDWR, 0o600)
    try:
        if os.name == "posix":
            os.fchmod(fd, 0o600)
        if fcntl is not None:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError as exc:
                raise LockContentionError("health_check_already_running") from exc
        yield
    finally:
        if fcntl is not None:
            try:
                fcntl.flock(fd, fcntl.LOCK_UN)
            except OSError:
                pass
        os.close(fd)


def _decode_chunked_body(raw: bytes) -> Optional[bytes]:
    """Decode HTTP/1.1 chunked transfer-encoding within MAX_RESPONSE_BYTES."""
    out = bytearray()
    idx = 0
    length = len(raw)
    while idx < length:
        line_end = raw.find(b"\r\n", idx)
        if line_end == -1:
            return None
        size_token = raw[idx:line_end].split(b";", 1)[0].strip()
        try:
            chunk_size = int(size_token, 16)
        except ValueError:
            return None
        if chunk_size < 0:
            return None
        idx = line_end + 2
        if chunk_size == 0:
            return bytes(out)
        if idx + chunk_size + 2 > length:
            return None
        if len(out) + chunk_size > MAX_RESPONSE_BYTES:
            return None
        out.extend(raw[idx : idx + chunk_size])
        if raw[idx + chunk_size : idx + chunk_size + 2] != b"\r\n":
            return None
        idx += chunk_size + 2
    return None


def classify_provider_payload(payload: object) -> ProbeOutcome:
    """Strictly validate identity and map Evolution connectionState JSON."""
    if not isinstance(payload, dict):
        return ProbeOutcome("unknown", None, "invalid_response")

    if "instanceName" in payload:
        top_name = payload.get("instanceName")
        if not isinstance(top_name, str):
            return ProbeOutcome("unknown", None, "invalid_response")
        if top_name != INSTANCE_NAME:
            return ProbeOutcome("unknown", None, "identity_mismatch")

    if payload.get("error") is True:
        return ProbeOutcome("unknown", None, "provider_error")

    instance = payload.get("instance")
    if not isinstance(instance, dict):
        return ProbeOutcome("unknown", None, "invalid_response")

    inst_name = instance.get("instanceName")
    if not isinstance(inst_name, str):
        return ProbeOutcome("unknown", None, "invalid_response")
    if inst_name != INSTANCE_NAME:
        return ProbeOutcome("unknown", None, "identity_mismatch")

    raw_state = instance.get("state")
    if not isinstance(raw_state, str):
        return ProbeOutcome("unknown", None, "invalid_response")

    normalized = raw_state.strip().lower()
    if normalized == "open":
        return ProbeOutcome("open", "open", "ok")
    if normalized in ("connecting", "qr"):
        return ProbeOutcome("connecting", normalized, "connecting")
    if normalized in ("close", "closed", "disconnected", "unauthenticated"):
        return ProbeOutcome("closed", normalized, "provider_closed")
    return ProbeOutcome("unknown", None, "unrecognized_state")


def parse_container_probe_output(raw_stdout: bytes) -> ProbeOutcome:
    """Parse structured probe output from the container without exposing raw bodies."""
    if not raw_stdout:
        return ProbeOutcome("unknown", None, "empty_probe_output")

    marker = b"BODY_START\n"
    marker_idx = raw_stdout.find(marker)
    header_bytes = raw_stdout[:marker_idx] if marker_idx != -1 else raw_stdout
    body_bytes = raw_stdout[marker_idx + len(marker) :] if marker_idx != -1 else b""

    meta: dict[str, str] = {}
    for line in header_bytes.decode("ascii", errors="replace").splitlines():
        if "=" in line:
            k, v = line.split("=", 1)
            meta[k.strip()] = v.strip()

    probe_status = meta.get("PROBE_STATUS", "")
    if probe_status == "invalid_config":
        return ProbeOutcome("unknown", None, "invalid_config")
    if probe_status == "connect_failed":
        return ProbeOutcome("unknown", None, "provider_unreachable")
    if probe_status in ("write_failed", "empty_response", "invalid_http", "headers_too_large"):
        return ProbeOutcome("unknown", None, "invalid_response")
    if probe_status != "http":
        return ProbeOutcome("unknown", None, "probe_failed")

    code_str = meta.get("HTTP_CODE", "")
    if not re.fullmatch(r"\d{3}", code_str):
        return ProbeOutcome("unknown", None, "invalid_response")
    http_code = int(code_str)

    if http_code in (401, 403):
        return ProbeOutcome("endpoint_unauthorized", None, "endpoint_unauthorized")
    if 300 <= http_code < 400:
        return ProbeOutcome("unknown", None, "redirect_blocked")
    if http_code != 200:
        return ProbeOutcome("unknown", None, "http_error")

    if len(body_bytes) > MAX_RESPONSE_BYTES:
        return ProbeOutcome("unknown", None, "response_too_large")

    if meta.get("CHUNKED") == "1":
        decoded = _decode_chunked_body(body_bytes)
        if decoded is None:
            return ProbeOutcome("unknown", None, "invalid_response")
        body_bytes = decoded

    try:
        payload = json.loads(body_bytes.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return ProbeOutcome("unknown", None, "invalid_response")

    return classify_provider_payload(payload)


def docker_container_probe(
    timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS,
    container_name: str = CONTAINER_NAME,
) -> ProbeOutcome:
    """Run a single read-only probe inside the edge-functions container."""
    import subprocess

    bounded_timeout = max(1, min(int(round(timeout_seconds)), 5))
    cmd = [
        "docker",
        "exec",
        "-i",
        container_name,
        "timeout",
        str(bounded_timeout),
        "bash",
        "-s",
    ]
    try:
        proc = subprocess.run(
            cmd,
            input=CONTAINER_PROBE_SCRIPT.encode("ascii"),
            capture_output=True,
            # Let the inner timeout stop bash before dropping the Docker client.
            timeout=bounded_timeout + 1.0,
            check=False,
        )
    except subprocess.TimeoutExpired:
        return ProbeOutcome("unknown", None, "timeout")
    except OSError:
        return ProbeOutcome("unknown", None, "docker_unavailable")

    if proc.returncode in (124, 137):
        return ProbeOutcome("unknown", None, "timeout")
    if proc.returncode != 0:
        return ProbeOutcome("unknown", None, "container_exec_failed")

    return parse_container_probe_output(proc.stdout)


def _load_previous_state(state_path: Path) -> Optional[dict]:
    """Load previous state file safely; return None if missing or malformed."""
    if not state_path.exists() or state_path.is_symlink():
        return None
    try:
        raw = state_path.read_text(encoding="utf-8")
        data = json.loads(raw)
    except (OSError, UnicodeDecodeError, json.JSONDecodeError):
        return None
    if not isinstance(data, dict):
        return None
    if data.get("instance") != INSTANCE_NAME:
        return None
    if data.get("classification") not in VALID_CLASSIFICATIONS:
        return None
    return data


def read_health_state(
    state_path: Path,
    *,
    now_epoch: Optional[float] = None,
    stale_after_seconds: float = STALE_AFTER_SECONDS,
) -> dict:
    """Read safe health state and compute staleness (>120s)."""
    current = time.time() if now_epoch is None else now_epoch
    prev = _load_previous_state(state_path)
    if prev is None:
        return {
            "instance": INSTANCE_NAME,
            "classification": "unknown",
            "reason": "state_missing",
            "stale": True,
            "age_seconds": None,
            "alert_active": False,
        }
    checked_at_epoch = prev.get("checked_at_epoch")
    if not isinstance(checked_at_epoch, (int, float)):
        return {
            "instance": INSTANCE_NAME,
            "classification": "unknown",
            "reason": "state_invalid",
            "stale": True,
            "age_seconds": None,
            "alert_active": bool(prev.get("alert_active", False)),
        }
    age_seconds = max(0.0, float(current) - float(checked_at_epoch))
    stale = age_seconds > stale_after_seconds
    return {
        **prev,
        "stale": stale,
        "age_seconds": round(age_seconds, 3),
    }


def write_atomic_state(state_path: Path, payload: dict) -> None:
    """Atomically write ``payload`` as 0600 JSON inside a 0700 directory."""
    ensure_private_dir(state_path.parent)
    if state_path.is_symlink():
        raise PermissionError("Refusing symlink state file")
    encoded = (json.dumps(payload, sort_keys=True, separators=(",", ":")) + "\n").encode("utf-8")
    fd, tmp_name = tempfile.mkstemp(
        prefix=".health-state-",
        suffix=".tmp",
        dir=str(state_path.parent),
    )
    tmp_path = Path(tmp_name)
    try:
        if os.name == "posix":
            os.fchmod(fd, 0o600)
        with os.fdopen(fd, "wb", closefd=False) as stream:
            stream.write(encoded)
        os.fsync(fd)
        os.close(fd)
        fd = -1
        os.replace(tmp_path, state_path)
    except Exception:
        if fd != -1:
            try:
                os.close(fd)
            except OSError:
                pass
        try:
            tmp_path.unlink(missing_ok=True)
        except OSError:
            pass
        raise


def _default_emit(line: str) -> None:
    priority = "<3>" if line.startswith("ALERT ") else "<5>"
    sys.stdout.write(priority + line + "\n")
    sys.stdout.flush()


def evaluate_transition(
    outcome: ProbeOutcome,
    prev: Optional[dict],
    *,
    now_epoch: float,
    connecting_grace_seconds: float = CONNECTING_GRACE_SECONDS,
) -> tuple[dict, Optional[str]]:
    """Compute next safe state and optional journal transition/recovery line."""
    now_str = utc_iso(now_epoch)
    prev_classification = prev.get("classification") if prev else None
    prev_alert_active = bool(prev.get("alert_active")) if prev else False
    prev_alert_kind = prev.get("alert_kind") if prev else None
    prev_last_open = prev.get("last_open_at") if prev else None
    prev_last_transition = prev.get("last_transition_at") if prev else None

    connecting_since_epoch: Optional[float] = None
    connecting_elapsed_seconds = 0.0
    connecting_grace_exceeded = False
    alert_active = False
    alert_kind: Optional[str] = None
    journal_line: Optional[str] = None

    if outcome.classification == "open":
        last_open_at = now_str
        if prev_alert_active:
            journal_line = (
                f"RECOVERY instance={INSTANCE_NAME} classification=open "
                f"previous_classification={prev_classification or 'unknown'} "
                f"previous_alert={prev_alert_kind or 'unknown'} at={now_str}"
            )
    elif outcome.classification == "connecting":
        last_open_at = prev_last_open
        prev_since = prev.get("connecting_since_epoch") if prev else None
        if prev_classification == "connecting" and isinstance(prev_since, (int, float)):
            connecting_since_epoch = float(prev_since)
        else:
            connecting_since_epoch = float(now_epoch)
        connecting_elapsed_seconds = round(max(0.0, float(now_epoch) - connecting_since_epoch), 3)
        connecting_grace_exceeded = connecting_elapsed_seconds > connecting_grace_seconds

        if connecting_grace_exceeded:
            alert_active = True
            alert_kind = "connecting_grace_exceeded"
            if not (prev_alert_active and prev_alert_kind == alert_kind):
                journal_line = (
                    f"ALERT instance={INSTANCE_NAME} classification=connecting "
                    f"alert={alert_kind} elapsed_seconds={int(connecting_elapsed_seconds)} "
                    f"previous_classification={prev_classification or 'none'} at={now_str}"
                )
        else:
            # Within 120s grace window: preserve prior active alert flag if recovering
            # from an earlier outage so recovery only fires once state returns to open.
            if prev_alert_active:
                alert_active = True
                alert_kind = prev_alert_kind if isinstance(prev_alert_kind, str) else prev_classification
    else:
        last_open_at = prev_last_open
        alert_active = True
        alert_kind = outcome.classification
        if not (prev_alert_active and prev_alert_kind == alert_kind):
            journal_line = (
                f"ALERT instance={INSTANCE_NAME} classification={outcome.classification} "
                f"alert={alert_kind} reason={outcome.reason} "
                f"previous_classification={prev_classification or 'none'} at={now_str}"
            )

    transition_occurred = (
        prev_classification != outcome.classification
        or prev_alert_active != alert_active
        or prev_alert_kind != alert_kind
    )
    last_transition_at = now_str if transition_occurred or prev_last_transition is None else prev_last_transition

    next_state = {
        "schema_version": 1,
        "instance": INSTANCE_NAME,
        "classification": outcome.classification,
        "provider_state": outcome.provider_state,
        "reason": outcome.reason,
        "checked_at": now_str,
        "checked_at_epoch": round(float(now_epoch), 3),
        "last_open_at": last_open_at,
        "connecting_since_epoch": connecting_since_epoch,
        "connecting_elapsed_seconds": connecting_elapsed_seconds,
        "connecting_grace_exceeded": connecting_grace_exceeded,
        "alert_active": alert_active,
        "alert_kind": alert_kind,
        "last_transition_at": last_transition_at,
    }
    return next_state, journal_line


def run_health_check(
    *,
    state_path: Path = DEFAULT_STATE_FILE,
    lock_path: Path = DEFAULT_LOCK_FILE,
    timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS,
    connecting_grace_seconds: float = CONNECTING_GRACE_SECONDS,
    probe_fn: Optional[ProbeFn] = None,
    now_fn: Callable[[], float] = time.time,
    emit_fn: EmitFn = _default_emit,
) -> dict:
    """Execute one locked, read-only health check and persist safe atomic state."""
    probe = probe_fn or docker_container_probe
    with acquire_flock(lock_path):
        now_epoch = float(now_fn())
        prev = _load_previous_state(state_path)
        outcome = probe(timeout_seconds)
        next_state, journal_line = evaluate_transition(
            outcome,
            prev,
            now_epoch=now_epoch,
            connecting_grace_seconds=connecting_grace_seconds,
        )
        write_atomic_state(state_path, next_state)
        if journal_line is not None:
            emit_fn(journal_line)
        return next_state


def main(argv: Optional[list[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Read-only CureMed Evolution health check (built-in reconnect only).",
    )
    parser.add_argument(
        "--state-file",
        type=Path,
        default=DEFAULT_STATE_FILE,
        help="Path to atomic health state JSON file.",
    )
    parser.add_argument(
        "--lock-file",
        type=Path,
        default=DEFAULT_LOCK_FILE,
        help="Path to local flock file.",
    )
    parser.add_argument(
        "--timeout",
        type=float,
        default=DEFAULT_TIMEOUT_SECONDS,
        help="Probe timeout in seconds (default: 5.0).",
    )
    parser.add_argument(
        "--status",
        action="store_true",
        help="Read current safe state with 120s staleness evaluation without probing.",
    )
    args = parser.parse_args(argv)

    if args.status:
        state = read_health_state(args.state_file)
        sys.stdout.write(json.dumps(state, sort_keys=True) + "\n")
        return 0 if (not state.get("stale") and state.get("classification") == "open") else 1

    if args.timeout <= 0 or args.timeout > DEFAULT_TIMEOUT_SECONDS:
        sys.stderr.write("ERROR instance=curemed reason=invalid_timeout\n")
        return 2

    try:
        run_health_check(
            state_path=args.state_file,
            lock_path=args.lock_file,
            timeout_seconds=args.timeout,
        )
    except LockContentionError:
        sys.stderr.write("WARN instance=curemed reason=lock_contention\n")
        return 0
    except PermissionError:
        sys.stderr.write("ERROR instance=curemed reason=permission_error\n")
        return 2
    except Exception:
        sys.stderr.write("ERROR instance=curemed reason=internal_error\n")
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
