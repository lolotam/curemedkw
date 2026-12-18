# CureMed Product Image Studio release readiness

The Product Image Studio merged in PR #58. The follow-up corrects the Atlas table grants on base `94df368b91286febd3a0c63f7f0d59a93bea4d73`.

## Corrective migration brief

Waleed approved the Heavy tier for this permissions migration and selected Astra 6.3 for the plan, Sol for implementation and Carbon for manager review.

Supabase's default table privileges grant `service_role` broader access when the Atlas tables are created. The corrective migration resets that role's table privileges to `SELECT, INSERT` on quotes and `SELECT, INSERT, UPDATE` on jobs. The service role still reserves jobs through the existing RPC and quote inserts still trigger bounded cleanup.

Before opening the corrective PR, the manager must record a verified backup receipt and a passing isolated staging test against the real Supabase defaults with the provider disabled. Use a disposable database for [the Atlas SQL suite](../../supabase/tests/product-atlas.sql), including its two-session reservation check. Apply the correction in migration order and record the exact SQL and inventory checksums with the result. Production is outside this correction's authorization. Staging rollout, live provider calls and paid generation require separate owner authorization.

## Local verification

- Review the [studio contracts](../product-image-studio.md) and the [Landing Builder and Higgsfield runbook](curemed-landing-builder-20261218.md). Run the app TypeScript and build checks, scoped lint and [studio component tests](../../src/components/admin/ProductImageStudio.test.tsx) with existing local dependencies.
- Run the [Atlas handler suite](../../supabase/functions/product-atlas/handler.test.ts) with Deno and cached dependencies. Use the suite's fake provider. Cover missing credentials, admin authorization, quote validation and expiry, duplicate confirmation, unknown submission, polling and download.
- Run the Python checks below. They verify the inventory pin, all 34 SHA-256 checksums and Git blob IDs from LF-normalized migration bytes, the append-only order relative to the PR #58 inventory, the read-only prerequisite gate using a fake ledger, and the deployment manifest contracts.

```sh
python -B -m unittest discover -s scripts/tests -p 'test_curemed_schema_prerequisites.py'
python -B -m unittest discover -s scripts/tests -p 'test_curemed_app_deployment.py'
python -B -m unittest discover -s scripts/tests -p 'test_edge_import_specifiers.py'
```

## Atlas configuration and confirmation

Every Atlas POST validates the caller's Supabase session and database admin role. The browser sends the admin's access token. Keep provider credentials and `SUPABASE_SERVICE_ROLE_KEY` in the Edge runtime.

| Optional runtime input for Product Atlas | Purpose |
| --- | --- |
| `ATLASCLOUD_API_KEY` | Existing Atlas Cloud server key. With the key absent, the connection is disconnected and Atlas actions return `not_connected`. A connected indicator means a key is configured. |
| `SUPABASE_PUBLIC_URL` | Trusted public HTTPS gateway. Its hostname can be used for saved references when `SUPABASE_URL` is internal HTTP. |
| `CUREMED_PRODUCT_ATLAS_REFERENCE_HOSTS` | Comma-separated exact catalog-storage hostnames. The hostnames of HTTPS `SUPABASE_URL` and `SUPABASE_PUBLIC_URL` are also accepted on the default HTTPS port. |
| `CUREMED_PRODUCT_ATLAS_OUTPUT_HOSTS` | Comma-separated exact additional output hostnames. Defaults include `cdn.atlascloud.ai` and `atlas-media.oss-us-west-1.aliyuncs.com`. |

Use bare hostnames and isolate any fixture hosts from production. The optional manifest entries document runtime inputs. Provision optional values through the staging runtime's configuration and secret mechanism. The general manifest still requires the shared Atlas key for `atlascloud-models`. For the keyless staging pass, exclude that model-listing function and its Atlas key requirement from the isolated manifest, and keep all other consumers of the shared Atlas key disabled or unconfigured. Keep `product-atlas`, `_shared` and `curemed-higgsfield` together for the Atlas Edge imports.

GPT Image 2 Edit accepts 1 to 10 unique references selected from the product's saved main image or gallery. Text-to-image accepts zero. Reference URLs must use trusted HTTPS hosts and the default port, free of credentials, query strings and fragments. The handler checks saved membership before issuing a quote and again before submitting. Generation sends the selected URLs and the prompt to Atlas. Successful download uses the job's trusted output URL.

The Atlas quote is a local request record with a ten-minute expiry and `credits: null`. The studio displays that the price is unavailable and generation may incur a charge. Confirm the provider and model, then explicitly acknowledge the unknown charge before submission. Treat a missing provider receipt or `unknown` job as possible acceptance. Keep the quote/job ID and timestamp for reconciliation. Repeated confirmation of the same quote should recover its job without submitting a second chargeable request.

## Isolated staging rollout after merge

1. After exact-head review and CI and the required merge card, obtain staging authority. Verify the isolated app origin, Kong gateway, database container/user/name, Edge volume and storage. Use synthetic catalog records, two admins, a non-admin and an anonymous session. Use a staging manifest with verified staging URLs, including smoke tests, and confirm the app origin with both the gateway and the shared Edge allowlist. Disable unrelated workers and isolate provider traffic.
2. **Before applying any migration**, take a verified database snapshot including `public.self_hosted_migrations`. Retain the backup receipt, verify restoration in isolation, and record the previous app and Edge builds and the storage objects needed for recovery.
3. Compare the reviewed checkout and target ledger with the [frozen 34-migration inventory](curemed-schema-20261219b.json). It appends `20261219000200_product_atlas_service_grants.sql` to the [frozen 33-migration Atlas inventory](curemed-schema-20261219.json). Use a checkout with exact Git bytes. Confirm the staging target with `SUPABASE_DB_CONTAINER`, `SUPABASE_DB_USER` and `SUPABASE_DB_NAME`, then use the reviewed host migration procedure. Inspect its SQL file set first because the generic runner enumerates the migration directory. Pause on drift or partial application and reconcile the actual schema and ledger with the snapshot.
4. Before any dependent app or Edge rollout, run `scripts/check-curemed-schema-prerequisites.py` with the reviewed repository, staging manifest and staging database container. Require all 34 ledger checksums and the existing payment guards. Roll out only under staging authorization, with the matching app and Edge functions. Preserve the runtime router and verify forwarding of `OPTIONS` and authenticated `POST` to `product-atlas`.

## Isolated acceptance and rollback

- With provider settings absent, verify the disconnected state, refused Atlas actions and zero provider traffic. Confirm anonymous and non-admin calls cannot invoke Atlas and a second admin cannot read or operate the first admin's job. Verify direct browser access to the quote/job tables and reservation RPC is denied.
- Use a fake provider and synthetic images for the configured pass. Verify provider and model selection in Arabic and English, switching providers or references invalidating the quote, unsupported or unsaved references being refused, explicit unpriced confirmation, repeat confirmation creating one submission, and recovery after an ambiguous response. Verify the existing Higgsfield path stays usable and no fallback provider is called.
- Through the isolated public gateway and allowed app origin, verify browser preflight and an authenticated Atlas download. Confirm browser JavaScript can read `X-Image-Type`. Import a selected output into the gallery, verify the original and current main images remain available, then promote a gallery image and save through the standard product editor. Switch products with pending work and check that results stay bound to the original product. Record the tested build and synthetic results without tokens, signed URLs or customer media.
- For rollback, pause new generations and retain Atlas quote and job records for reconciliation. Roll back the app and Edge code to the recorded compatible builds. Keep the additive schema and existing media during app rollback. Scope any key or route change so shared Atlas consumers remain available as intended. Provider submissions already accepted require separate reconciliation.
- If schema recovery is required, restore the pre-migration snapshot in isolation with its inventory, ledger, compatible app/Edge builds and matching storage. Reconcile writes since the snapshot before any cutover. Re-run the checks for the restored release before reopening traffic.
