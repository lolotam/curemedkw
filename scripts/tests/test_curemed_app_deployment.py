"""Release contracts and offline Kong CORS edits on temporary fixtures."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]


class AppDeploymentContractTests(unittest.TestCase):
    def setUp(self):
        self.manifest = json.loads((ROOT / "ops/edge-env.manifest.example.json").read_text())

    def test_shipa_handler_is_declared_for_deployment_with_server_key(self):
        functions = {item["name"]: item for item in self.manifest["edgeFunctions"]}
        self.assertIn("shipa-admin", functions)
        self.assertIn("shipa-admin", self.manifest["deployFunctions"])
        self.assertIn("INTEGRATIONS_ENCRYPTION_KEY_V1", functions["shipa-admin"]["requiredSecrets"])
        self.assertIn("INTEGRATIONS_ENCRYPTION_KEY_V1", self.manifest["requiredSecrets"])
        self.assertNotIn("main", self.manifest["deployFunctions"])

    def test_schema_inventory_is_required_before_any_environment_or_function_change(self):
        lines = (ROOT / "scripts/supabase-post-deploy.sh").read_text().splitlines()
        self.assertIn("validate_schema_prerequisites", lines,
                      "No schema readiness gate exists before dependent application publication")
        gate = lines.index("validate_schema_prerequisites")
        for mutation in ["generate_runtime_env", "ensure_compose_env_values", "inject_compose_refs",
                         "persist_kong_cors", "deploy_functions", "apply_migrations"]:
            self.assertLess(gate, lines.index(mutation))
        self.assertEqual(self.manifest.get("schemaPrerequisites", {}).get("inventory"),
                         "docs/releases/curemed-schema-20261219b.json")

    def test_mailbox_consumers_and_server_configuration(self):
        functions = {item["name"]: item for item in self.manifest["edgeFunctions"]}
        send = "ORDER_RESEND_SEND_KEY"
        read = "ORDER_RESEND_READ_KEY"
        for name, keys in {
            "send-order-email": [send, read],
            "order-whatsapp-dispatch": [read],
            "order-inbox": [send, read, "ORDER_RESEND_WEBHOOK_SECRET", "ORDER_MAIL_PREVIEW_SECRET"],
        }.items():
            with self.subTest(function=name):
                self.assertIn(name, self.manifest["deployFunctions"])
                for key in keys:
                    self.assertIn(key, functions[name]["requiredSecrets"])
                    self.assertIn(key, self.manifest["requiredSecrets"])

    def test_gmail_is_optional_and_limited_to_the_two_senders(self):
        keys = {"ORDER_GMAIL_USER", "ORDER_GMAIL_APP_PASSWORD",
                "ORDER_GMAIL_CONFIG_REVISION", "ORDER_GMAIL_IDENTITY_PROOF"}
        self.assertTrue(keys.isdisjoint(self.manifest["requiredSecrets"]))
        for function in self.manifest["edgeFunctions"]:
            self.assertTrue(keys.isdisjoint(function.get("requiredSecrets", [])))
            expected = keys if function["name"] in {"send-order-email", "order-inbox"} else set()
            self.assertEqual(keys.intersection(function.get("optionalSecrets", [])), expected)

    def test_higgsfield_is_deployed_with_optional_provider_configuration(self):
        functions = {item["name"]: item for item in self.manifest["edgeFunctions"]}
        function = functions["curemed-higgsfield"]
        self.assertIn("curemed-higgsfield", self.manifest["deployFunctions"])
        self.assertFalse(function["verifyJwt"])
        self.assertEqual(set(function["methods"]), {"POST", "OPTIONS"})
        self.assertEqual(set(function["requiredSecrets"]), {"SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"})
        self.assertEqual(set(function["optionalSecrets"]), {
            "CUREMED_HIGGSFIELD_CALLBACK_URL",
            "CUREMED_HIGGSFIELD_ENCRYPTION_KEY",
            "CUREMED_HIGGSFIELD_REFERENCE_HOSTS",
            "CUREMED_HIGGSFIELD_OUTPUT_HOSTS",
        })
        for name in function["optionalSecrets"]:
            self.assertNotIn(name, self.manifest["requiredSecrets"])
            self.assertNotIn(name, self.manifest["defaults"])

    def test_product_atlas_deploys_with_optional_studio_configuration(self):
        functions = {item["name"]: item for item in self.manifest["edgeFunctions"]}
        function = functions["product-atlas"]
        self.assertTrue({"_shared", "curemed-higgsfield", "product-atlas"}.issubset(self.manifest["deployFunctions"]))
        self.assertFalse(function["verifyJwt"])
        self.assertEqual(set(function["methods"]), {"POST", "OPTIONS"})
        self.assertEqual(set(function["requiredSecrets"]), {"SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"})
        self.assertEqual(set(function["optionalSecrets"]), {
            "ATLASCLOUD_API_KEY",
            "SUPABASE_PUBLIC_URL",
            "CUREMED_PRODUCT_ATLAS_REFERENCE_HOSTS",
            "CUREMED_PRODUCT_ATLAS_OUTPUT_HOSTS",
        })
        for name in function["optionalSecrets"]:
            self.assertNotIn(name, self.manifest["defaults"])
        self.assertTrue((set(function["optionalSecrets"]) - {"ATLASCLOUD_API_KEY"})
                        .isdisjoint(self.manifest["requiredSecrets"]))
        self.assertIn("ATLASCLOUD_API_KEY", functions["atlascloud-models"]["requiredSecrets"])

    def test_model_sync_dependencies_and_their_runtime_secrets_are_deployed(self):
        functions = {item["name"]: item for item in self.manifest["edgeFunctions"]}
        self.assertIn("sync-provider-models", self.manifest["deployFunctions"])
        for provider in ["openrouter", "openai", "google", "anthropic", "atlascloud"]:
            name = provider + "-models"
            key = provider.upper() + "_API_KEY"
            with self.subTest(provider=provider):
                self.assertIn(name, self.manifest["deployFunctions"])
                self.assertIn(key, functions[name]["requiredSecrets"])
                self.assertIn(key, self.manifest["requiredSecrets"])
                self.assertIn('Deno.env.get("' + key + '")',
                              (ROOT / "supabase/functions" / name / "index.ts").read_text(encoding="utf-8"))
                source = (ROOT / "supabase/functions" / name / "index.ts").read_text(encoding="utf-8")
                self.assertIn('Deno.serve(withModelCatalogAuth(', source)
                self.assertIn("SUPABASE_URL", functions[name]["requiredSecrets"])
                self.assertIn("SUPABASE_SERVICE_ROLE_KEY", functions[name]["requiredSecrets"])


class KongCorsEditorTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        script = (ROOT / "scripts/supabase-post-deploy.sh").read_text(encoding="utf-8")
        function = script.split("persist_kong_cors() {\n", 1)[1]
        cls.editor = function.split("<<'PY'\n", 1)[1].split("\nPY\n", 1)[0]

    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.kong = Path(directory.name) / "kong.yml"

    def run_editor(self):
        return subprocess.run(
            [sys.executable, "-B", "-c", self.editor, str(self.kong)],
            env={**os.environ, "ALLOWED_ORIGINS_JSON": '["https://app.example.test"]'},
            capture_output=True, text=True, check=False,
        )

    def assert_edit(self, before, after):
        self.kong.write_bytes(before.encode("utf-8"))
        result = self.run_editor()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), "changed" if before != after else "unchanged")
        self.assertEqual(self.kong.read_bytes(), after.encode("utf-8"))
        rerun = self.run_editor()
        self.assertEqual(rerun.returncode, 0, rerun.stderr)
        self.assertEqual(rerun.stdout.strip(), "unchanged")
        self.assertEqual(self.kong.read_bytes(), after.encode("utf-8"))

    def test_bare_plugin_changes_only_functions_service(self):
        before = (
            "services:\n"
            "  - name: auth-v1\n"
            "    plugins:\n"
            "      - name: cors\n"
            "        config:\n"
            "          preflight_continue: true\n"
            "  - name: functions-v1\n"
            "    plugins:\n"
            "      - name: cors # Keep this comment\n"
            "      - name: key-auth\n"
            "  - name: storage-v1\n"
            "    plugins:\n"
            "      - name: cors\n"
            "        config:\n"
            "          exposed_headers: [X-Storage]\n"
        )
        after = before.replace(
            "      - name: key-auth\n",
            "        config:\n"
            '          origins: ["https://app.example.test"]\n'
            "          methods: [GET, POST, OPTIONS]\n"
            '          headers: ["Authorization", "apikey", "content-type", "x-client-info", '
            '"x-supabase-auth", "myfatoorah-signature", "Idempotency-Key", "Accept"]\n'
            "          exposed_headers: [Content-Length, X-Image-Type]\n"
            "          credentials: false\n"
            "          max_age: 86400\n"
            "          preflight_continue: false\n"
            "      - name: key-auth\n",
        )
        self.assert_edit(before, after)

    def test_reconciles_existing_plugin_and_preserves_settings_and_comments(self):
        prefix = (
            "services:\n"
            "- name: functions-v1\n"
            "  plugins:\n"
            "  - name: cors\n"
            "    config: # Keep configuration\n"
        )
        suffix = (
            "      preflight_continue: true\n"
            "      origins: [https://old.example.test]\n"
            "      methods: [POST, OPTIONS]\n"
            "      headers: [X-Custom]\n"
            "      credentials: true\n"
            "      max_age: 90\n"
            "  - name: other-plugin\n"
            "    config:\n"
            "      exposed_headers: [X-Other]\n"
            "plugins:\n"
            "- name: cors\n"
        )
        for old, new in (
            ("", "      exposed_headers: [Content-Length, X-Image-Type]\n"),
            ("      exposed_headers: []\n", "      exposed_headers: [Content-Length, X-Image-Type]\n"),
            ("      exposed_headers: [Content-Length]\n",
             "      exposed_headers: [Content-Length, X-Image-Type]\n"),
            ("      exposed_headers: ['content-length', X-Custom, ] # inline\n",
             "      exposed_headers: ['content-length', X-Custom, X-Image-Type, ] # inline\n"),
            ("      exposed_headers: # block\n        - X-Custom # item\n        # next\n        - X-Image-Type\n",
             "      exposed_headers: # block\n        - X-Custom # item\n        # next\n        - X-Image-Type\n"
             "        - Content-Length\n"),
            ("      exposed_headers:\n      - Content-Length\n",
             "      exposed_headers:\n      - Content-Length\n      - X-Image-Type\n"),
        ):
            with self.subTest(exposed_headers=old):
                self.assert_edit(prefix + old + suffix, prefix + new + suffix)

    def test_already_correct_plugin_is_byte_identical(self):
        before = (
            "services:\r\n"
            "  - name: 'functions-v1'\r\n"
            "    plugins:\r\n"
            '      - name: "cors"\r\n'
            "        config:\r\n"
            "          exposed_headers: [X-Custom, 'x-image-type', CONTENT-LENGTH] # opts"
        )
        self.assert_edit(before, before)
        self.assert_edit(
            before.replace(", 'x-image-type'", ""),
            before.replace(", 'x-image-type'", "").replace("CONTENT-LENGTH]", "CONTENT-LENGTH, X-Image-Type]"),
        )

    def test_unsupported_syntax_fails_without_overwriting(self):
        prefix = "services:\n- name: functions-v1\n  plugins:\n  - name: cors\n"
        for unsupported in (
            "    config: {exposed_headers: [Content-Length]}\n",
            "    config:\n      <<: *cors_defaults\n",
            "    config:\n      exposed_headers: *shared\n",
            "    config:\n      exposed_headers: [*shared]\n",
            "    config:\n      exposed_headers:\n        - *shared\n",
            "    config:\n      exposed_headers: Content-Length\n",
            "    config:\n      exposed_headers: [Content-Length,\n        X-Image-Type]\n",
            "    config:\n      exposed_headers:\n        - [Content-Length]\n",
            "    config:\n      exposed_headers: []\n      exposed_headers: [Content-Length]\n",
        ):
            with self.subTest(config=unsupported):
                before = (prefix + unsupported).encode("utf-8")
                self.kong.write_bytes(before)
                result = self.run_editor()
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("unsupported functions-v1 Kong CORS config", result.stderr)
                self.assertEqual(self.kong.read_bytes(), before)


if __name__ == "__main__":
    unittest.main()
