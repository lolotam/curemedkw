"""Run the deployment key gate in isolation with synthetic files and a fake DB."""
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
MAIL = {"ORDER_RESEND_SEND_KEY", "ORDER_RESEND_READ_KEY",
        "ORDER_RESEND_WEBHOOK_SECRET", "ORDER_MAIL_PREVIEW_SECRET"}


@unittest.skipUnless(shutil.which("bash") and shutil.which("jq"), "requires deployment bash and jq")
class MailReleaseTests(unittest.TestCase):
    def setUp(self):
        script = (ROOT / "scripts/supabase-post-deploy.sh").read_text()
        self.gate = script[script.index("is_placeholder()"):script.index("validate_runtime_entries()")]
        self.manifest = ROOT / "ops/edge-env.manifest.example.json"
        self.required = set(json.loads(self.manifest.read_text())["requiredSecrets"])
        self.base = {k: "synthetic" for k in self.required - MAIL}

    def check_gate(self, db, secrets, expected, compose=""):
        harness = r"""
set -euo pipefail
MANIFEST=$1 SECRETS_JSON=$2 DB_RESULT=$3
ENV_FILE=$2.env COMPOSE_FILE=$2.compose
declare -a REQUIRED_KEYS=()
declare -A SECRET_PRESENCE=()
log() { echo "$*" >&2; }
die() { log "$*"; exit 1; }
docker() {
  case "$DB_RESULT" in
    error) return 1 ;;
    unexpected) echo unexpected-db >&2; return 1 ;;
    *) echo "$DB_RESULT" ;;
  esac
}
""" + self.gate + '\nvalidate_required_secrets\nprintf "%s\\n" "${REQUIRED_KEYS[@]}"\n'
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "synthetic.json"
            path.write_text(json.dumps(secrets))
            Path(str(path) + ".compose").write_text(compose)
            result = subprocess.run(["bash", "-c", harness, "test", self.manifest, path, db],
                                    capture_output=True, text=True, timeout=20)
        self.assertNotIn("unexpected-db", result.stderr)
        if expected is None:
            self.assertNotEqual(result.returncode, 0)
        else:
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(set(result.stdout.splitlines()), set(expected))

    def test_pristine_legacy_omits_only_unconfigured_mailbox(self):
        self.check_gate("t", self.base, self.base)
        self.check_gate("t", {**self.base, "SUPABASE_URL": ""}, None)

    def test_nonlegacy_nonempty_or_unknown_still_requires_secrets(self):
        for db in ["f", "error", "", "t\nf"]:
            with self.subTest(db=db):
                self.check_gate(db, self.base, None)

    def test_partial_configuration_never_qualifies(self):
        for key in MAIL | {"ORDER_GMAIL_USER"}:
            with self.subTest(key=key):
                self.check_gate("t", {**self.base, key: "synthetic"}, None)
        self.check_gate("t", {**self.base, **dict.fromkeys(MAIL, "")}, None)
        self.check_gate("t", self.base, None, "      ORDER_RESEND_SEND_KEY: prior")

    def test_provisioned_deployment_keeps_all_checks(self):
        complete = dict.fromkeys(self.required, "synthetic")
        self.check_gate("unexpected", complete, self.required)
        self.check_gate("unexpected", {**complete, "ORDER_RESEND_READ_KEY": "placeholder"}, None)
