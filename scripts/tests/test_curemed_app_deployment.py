"""Release declarations/order only: no shell, SQL, server or provider executes."""
import json
from pathlib import Path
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
                         "docs/releases/curemed-schema-20261216b.json")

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


if __name__ == "__main__":
    unittest.main()
