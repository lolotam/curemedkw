# CureMed Homepage Builder and Higgsfield release readiness

Heavy release. This runbook covers offline validation and a separately authorized rehearsal on isolated staging. It grants no production, deployment, live OAuth, paid generation, or HOLD authority.

The changes cover the `/curemed` homepage, its editor at `/admin/landing/homepage`, and the Higgsfield connection at `/admin/models`. The legacy homepage serves until the first explicit, confirmed publication. Saving, uploading, generating or selecting an image, and restoring a revision affect the draft only. Existing per-brand landing editors stay available.

## Schema and isolated staging order

1. Complete the Heavy review and exact-head CI gates. Obtain the required owner merge card and separate staging authority. Identify the isolated Supabase stack, database container, database name and user, storage, Edge volume, gateway, and app origin. Use synthetic users and catalog data, including two admins, a signed-in non-admin, and an anonymous visitor. Remove inherited provider credentials and keep unrelated workers and outbound integrations paused. The general example manifest has production-shaped URLs. Use an environment-specific copy with every target and smoke-test URL checked against the isolated stack.
2. Before any migration, take a verified database snapshot that includes the migration ledger. Keep the snapshot receipt and prove it can be restored in isolation. Record the previous app and Edge builds, and preserve any storage objects needed by the snapshot. Keep the IDs and checksums in the release record and keep credentials and user data out of it.
3. Apply the reviewed migration set with the existing guarded schema procedure and a Git-byte checkout. Explicitly select the verified staging target with `SUPABASE_DB_CONTAINER`, `SUPABASE_DB_USER`, and `SUPABASE_DB_NAME`. The new [frozen inventory](curemed-schema-20261218.json) retains the 30 entries from [20261217b](curemed-schema-20261217b.json) and appends `20261218000100_landing_builder.sql` and `20261218000200_curemed_higgsfield.sql` in that order. The new entries reflect Git-normalized migration bytes on the recorded base. Reconcile any source drift before release.
4. Verify the 32 exact ledger checksums with `scripts/check-curemed-schema-prerequisites.py` against the same target and manifest. The existing payment guard checks still apply. The checker runs read-only and refuses deployment if the prerequisites fail. Stop before any dependent app or Edge rollout if the ledger or guards fail. If DDL was applied and the ledger write failed, keep the rollout paused and reconcile against the snapshot and actual schema before attempting any recovery.
5. In authorized staging only, roll out the matching app and `curemed-higgsfield` function with its shared dependencies. Preserve the runtime's existing router. Verify the stage gateway routes preflight and POST to the handler with the authorization header intact. Leave the Higgsfield provider settings absent for the first pass. Confirm the fresh connection is disconnected and Connect returns `not_configured` without provider traffic. Confirm the public homepage still uses the legacy experience.

## Auth and optional Higgsfield setup

The browser uses the signed-in Supabase user's bearer token. Although the function declares `verifyJwt: false`, every accepted POST validates the token through Supabase Auth and checks the user's database `admin` role. The function uses the shared CureMed origin allowlist for browser requests and OPTIONS preflight. Confirm the intended app origin is on that list before the rehearsal. `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` belong to the Edge runtime, with the service role key kept server-side.

Provision optional values only for a separately approved provider test and through the environment's secret mechanism. The example lists names for operators. Its optional declarations do not inject Compose environment references.

| Runtime input | Value |
| --- | --- |
| `CUREMED_HIGGSFIELD_CALLBACK_URL` | Exact HTTPS app URL at `/admin/models`, with no credentials, custom port, query or fragment. The same initiating admin session completes the callback. |
| `CUREMED_HIGGSFIELD_ENCRYPTION_KEY` | A dedicated random 32-byte key encoded in standard Base64. Retain it securely for the corresponding encrypted connection data. |
| `SUPABASE_PUBLIC_URL` | Trusted HTTPS gateway URL when the Edge runtime uses an internal HTTP `SUPABASE_URL`. The public gateway hostname is eligible for catalog references when this URL uses the default HTTPS port. |
| `CUREMED_HIGGSFIELD_REFERENCE_HOSTS` | Comma-separated exact hostnames for additional approved HTTPS catalog storage. Enter bare hostnames. The function also accepts the hostnames from HTTPS `SUPABASE_URL` and `SUPABASE_PUBLIC_URL` on the default HTTPS port. If neither covers the public catalog storage hostname, list it explicitly here. Each reference must match the product's stored URL and use HTTPS without credentials, a custom port, query or fragment. |
| `CUREMED_HIGGSFIELD_OUTPUT_HOSTS` | Optional comma-separated additional trusted output hostnames. `d8j0ntlcm91z4.cloudfront.net` is included by default. |

Use a dedicated CureMed staging provider account and callback. Keep Postora configuration and credentials out of this stack. Start Connect from Image Models and complete the callback as the initiating admin. The server uses PKCE and one-use state that expires after 10 minutes. Keep authorization codes, tokens, signed URLs, and key material out of logs and release receipts. A staging snapshot containing Higgsfield connection data must stay paired with its protected staging key.

### Higgsfield Clerk OAuth compatibility

Waleed approved this Heavy fix with the Astra 6.3 plan, Sol implementation, and manager-coordinated Carbon review. The brief covers the CureMed Higgsfield Edge function and offline verification.

When MCP protected-resource discovery advertises `https://higgsfield.ai/_clerk` exactly, the function reads `https://higgsfield.ai/.well-known/oauth-authorization-server/_clerk`. Before registering a client, it checks the exact issuer and all three exact endpoints at `https://higgsfield.ai/_clerk/oauth/{authorize,token,register}`. Code exchange and refresh accept only the exact Clerk token URL on that origin. Legacy MCP and FNF OAuth, PKCE, one-use state, and redirect refusal remain in effect.

The Postora OAuth handler and its shared helpers use the same MCP resource, PKCE S256, and form-encoded token requests. Postora's helper recognizes only the legacy MCP and FNF hosts, appends the well-known path to the issuer, and validates metadata endpoints by hostname. Its token requests resolve the endpoint through cached discovery, and its HTTP helper uses the default redirect behavior. CureMed uses Clerk's path-aware discovery URL and exact endpoint checks, stores the validated token endpoint with the registered client, and rejects redirects.

Run `deno test --cached-only --no-lock supabase/functions/curemed-higgsfield/` with cached dependencies. The provider tests mock discovery, registration, code exchange, and refresh. They verify that mismatched issuers, paths, and mixed-provider metadata are refused before registration. The handler suite covers admin and state enforcement. Live OAuth and rollout require separate authority.

### Recover a generation after authorization expires

1. In Image Models, choose **Reconnect** and authorize the original Higgsfield account. If the provider offers an account picker, confirm the account before granting access. The server reads the Clerk subject for Clerk grants and the MCP profile ID for legacy grants. The evidence stays encrypted with the credentials. Existing MCP identities cannot be matched to Clerk subjects by string equality alone. An email match supplies no account evidence.
2. Return to the original draft in the same browser session and select **Check generation status** when shown. The existing job keeps its binding and provider receipt, so this check does not generate another image or spend credits.
3. If different or missing identity is reported, retry with the original account. If the connection is refreshing, wait for that attempt and check the original job again. If the stored credentials predate account verification and still refresh successfully, use them to finish polling before reconnecting. If they cannot refresh, or the provider receipt is unresolved, escalate to support with the CureMed request ID. Preserve the connection and job records while support confirms the provider outcome. Keep provider identities, OAuth material, and signed URLs out of the support receipt.

## Acceptance checks

- Offline, run the two Python suites below. They cover the pinned inventory, exact migrations, bounded ledger lookup with a mocked process, sample manifest contracts, and the embedded Kong CORS editor on temporary YAML fixtures.
- In a disposable database, run `supabase/tests/landing/landing_builder.sql` and `supabase/tests/landing/publication_visibility.sql` after the landing bootstrap fixture and the Landing Builder migration. Verify role boundaries, stale writes, revision restore, published snapshot visibility, and draft versus published storage access. Run `supabase/tests/curemed-higgsfield.sql` on a disposable Supabase schema with the Higgsfield migration applied. Keep the lightweight bootstrap fixture separate from an already initialized Supabase stack.
- Run the full app build, TypeScript, scoped lint, and the builder/component Vitest suites. Run `supabase/functions/curemed-higgsfield/handler.test.ts` in Deno using its fake provider. Cover denied access, wrong-admin and expired or reused OAuth state, model pagination and settings, quote and generation deduplication, job polling, and image import into the draft. Use mock responses for provider checks.
- On isolated staging, verify anonymous and non-admin POST refusal, admin-only editing and drafts, and anonymous access only to referenced published media. Check Arabic RTL, English, keyboard operation, and mobile/desktop previews. Exercise section ordering, catalog links, video/reels, the existing per-brand editors, and essential account, search, cart, checkout, and language paths.
- From the staging app's allowed browser origin, use the public Kong gateway on a different origin to run the authenticated Higgsfield download flow with a synthetic result and a mock provider. Verify preflight allows the app origin, POST, and the request headers the browser sends. Inspect the download POST response for `Access-Control-Expose-Headers` containing both `Content-Length` and `X-Image-Type`. Confirm browser JavaScript can read `X-Image-Type` and the image imports into the draft. Include a reference from the public HTTPS catalog storage hostname when staging uses an internal HTTP `SUPABASE_URL`.
- On isolated staging, save a synthetic draft, upload media, restore a revision to draft, and confirm a second browser still sees the legacy homepage. Deliberately publish through the confirmation dialog. Confirm that a fresh anonymous session sees the published snapshot and its referenced media. Edit the draft again and confirm the public version stays fixed. Record the staging build, fixture and results.
- Real OAuth, model availability, and a paid generation attempt are separate rollout gates. Run them only with explicit authorization. Reconcile an ambiguous submission using the job status and provider receipt before considering another generation.

```sh
python -B -m unittest discover -s scripts/tests -p 'test_curemed_schema_prerequisites.py'
python -B -m unittest discover -s scripts/tests -p 'test_curemed_app_deployment.py'
```

## Review regression checks

- Save a draft with all sections hidden. Publishing must refuse it and keep the previous snapshot and its media grants. Duplicate section types must be rejected. Verify a reel without an eligible Instagram link exposes neither its poster nor its video.
- Check header navigation while the publication query is pending. Cancel a sidebar navigation with unsaved edits and verify the changes survive.
- In two admin sessions, verify a stale disconnect cannot remove a newer connection and an earlier OAuth attempt cannot restore a disconnected account. Finish recoverable work before replacing a connection.
- A setup failure before submission permits retry of the same confirmation. After possible provider acceptance, never resubmit to obtain a receipt. If provider IDs never arrive or all receipt writes fail, retain the quote ID and timestamp for provider support and reconcile billing before considering a new request.

### Diagnosing a failed Higgsfield callback

Heavy authentication follow-up to #60. Waleed selected Astra 6.3 planning, Sol 6.2 implementation and Carbon High review. Scope is failure diagnostics for the existing OAuth finish action. No database change, generation, credential rotation or storefront deployment is needed.

After review and owner approval, deploy only the compatible curemed-higgsfield function. Confirm the deployed provider still supports Clerk. Start a **fresh** Connect attempt from Image Models. Let the account owner complete consent. Never copy a callback URL into a ticket, replay an authorization code or collect request and response bodies.

For a failed finish, inspect only the diagnostic stage, HTTP status and, for profile failures, the fixed failure category when present. A null status means no relevant HTTP response was recorded for that stage. Interpret the status in the context of the failed operation.

- For `state_consume`, `binding_read` and `save`, HTTP 200 means PostgREST answered successfully. The callback may still be refused because the state is missing or expired, the binding changed, or a recoverable job or active refresh prevented replacement.
- For `token_exchange`, `mcp_initialize`, `mcp_initialized` and `mcp_profile`, a 2xx response can still accompany an invalid provider payload.
- Local stages `open_or_config`, `profile_validation` and `seal` report null even if the previous request succeeded.

Check the reported stage before changing credentials or retrying. A successful finish should emit no failure diagnostic. Verify the saved connection and load the image model catalog without starting a generation.

If reverting this diagnostic change, retain the Clerk-compatible implementation from #60 or later and preserve all encrypted bindings and job receipts.

### Profile response compatibility after #61

Heavy authentication fix. Waleed selected Astra 6.3 planning, Sol 6.2 implementation, Carbon High review and merge after green checks. Only the curemed-higgsfield function is in deployment scope.

A 200 at `mcp_profile` confirms an HTTP response, not a usable identity. Distinguish JSON-RPC failures from tool failures and unreadable results. The [MCP tool contract](https://modelcontextprotocol.io/specification/2025-06-18/server/tools) supports structured output and text content. A separate connector's successful profile read cannot verify the store's OAuth grant. Postora's payload extraction is a compatibility reference only. Never substitute a display label, email, workspace or JSON-RPC request ID for the provider's opaque account ID.

The optional `reason` field at `mcp_profile` uses a fixed vocabulary. `transport` covers request, HTTP and response-read failures. `method_not_found` denotes JSON-RPC -32601 and `rpc_error` covers other valid RPC errors. `tool_error` means the tool reported failure. `malformed_envelope` and `malformed_payload` identify unusable framing and content respectively. `conflicting_identity` means the supplied IDs disagree. Never bypass identity checks to resolve a failure.

Before rollout, verify the function backup and keep the storefront unchanged. After rollout, start one new consent flow. Confirm a saved binding and read the image model catalog. If the provider rejects the tool, stop and verify availability for that integration. Do not retry paid work or retain profile data in logs. Roll back to #61 if needed.

### Clerk account verification after #62

Heavy follow-up under the approved OAuth repair. Astra 6.3 planning, Sol 6.2 implementation and Carbon High review. Deploy only `curemed-higgsfield` after checks. No schema change or image generation.

The store received a JSON-RPC error from `get_profile` after a successful Clerk exchange. The upstream reason is unknown. For Clerk grants, use the [Higgsfield issuer metadata](https://higgsfield.ai/_clerk/.well-known/openid-configuration) to verify the pinned [UserInfo](https://openid.net/specs/openid-connect-core-1_0.html#UserInfo) endpoint during release checks. The expected issuer is `https://higgsfield.ai/_clerk` and the expected endpoint is `https://higgsfield.ai/_clerk/oauth/userinfo`. Stop if they change. Never derive an endpoint from callback parameters. Do not log response bodies or credentials.

Check the function backup before rollout. Confirm fresh owner consent, a saved connection and a successful read of the store's image model catalog separately. A failure at `clerk_userinfo` requires checking the status of the identity read. Do not fall back to email. If a previous binding uses another identity source, reconcile its jobs with the original credentials before replacing it. For rollback keep all encrypted records and review credential compatibility before resuming generation.

### Saving the connection under safeupdate after #63

Waleed approved a Heavy database correction. Astra 6.3 prepared the plan, Sol 6.2 Medium owns implementation and tests, and Carbon High reviews the change. Scope is migration `20261219000300_higgsfield_safeupdate.sql` only. Keep automatic deployment disabled and keep the current homepage and provider configuration unchanged.

The PostgREST authenticator loads `safeupdate` at login. An unconditional deletion of pending OAuth states aborts the transaction at the save stage even after Clerk succeeds. Both invalidation paths must still clear every pending state across administrators because the provider binding is shared. The primary key is non-null. Preserve the function signature, caller privileges, lock order, generation check and paid-job protections.

1. Reproduce the failure on a disposable Supabase PostgreSQL instance with safeupdate active. Apply the correction after the original Higgsfield migration. Run [the existing suite](../../supabase/tests/curemed-higgsfield.sql) and [the safeupdate regression](../../supabase/tests/curemed-higgsfield-safeupdate.sql) only in isolation.
2. Verify the release [inventory](curemed-schema-20261219c.json), all existing migration checksums and the function definition. Before production DDL, take a fresh protected database backup, restore it into an isolated instance and verify the restored schema and ledger. Keep a receipt without customer data.
3. Apply only the reviewed SQL and its matching ledger entry in one transaction. On error roll back. Check the function privileges, both predicates, migration checksum and continued safeupdate enforcement. Do not run synthetic fixture SQL on production.
4. Start a fresh consent flow. Verify a saved encrypted binding and a separate catalog read. If recovery is needed, preserve job receipts and use a reviewed forward correction. Reverting to the original body restores the known save failure. Never disable safeupdate.

## Image catalog verification after #64

Heavy scope approved for the CureMed image catalog. Keep the existing OAuth binding, deployment limited to `curemed-higgsfield`, and no paid requests. A successful connection check confirms a stored binding only. It does not prove MCP catalog access.

1. In Admin > AI Models > Image Models choose Higgsfield without saving a default. Verify that the first list request returns image models and subsequent pages append unique IDs. A separate provider account or a cached catalog is insufficient evidence.
2. Open Product image studio on a saved product, choose Higgsfield, select an explicit model and verify the detail request and corresponding settings. Check that switching models changes the available controls. Leave the product and default unchanged. Do not request a quote or generate images.
3. If a request fails, record only `stage` (`catalog_connection`, `catalog_mcp_initialize`, `catalog_mcp_initialized`, `models_list`, `models_get`), `status` (HTTP code or null) and `reason` (`connection_failed`, `transport`, `method_not_found`, `rpc_error`, `tool_error`, `malformed_envelope`, `malformed_payload`, `conflicting_payload`, `invalid_catalog_schema`). Never copy account details, authorization headers, callback parameters, cursors or provider response bodies into logs or tickets. Verify the same action after the fix. Preserve the previous function source for rollback.

### Catalog compatibility check after #65

On the connected store, a successful MCP handshake followed by HTTP 200 with an RPC error at `models_list` still produced a failed catalog request. Preserve the stored connection while investigating. Postora's `supabase/functions/higgsfield-oauth/index.ts` reads `models_explore` with the list action and image type. The store must validate returned descriptors before displaying model settings, regardless of which read returned them.

The function keeps trying `models_list` and `models_get` first. When either returns a JSON-RPC error, it reads `models_explore` with `action: "list"`, `type: "image"` and `limit: 100`, and finds a model's details by its id in at most three list pages. A complete scan without a match fails with `model_not_found`. Otherwise it reads `tools/list` and retries allowlisted aliases whose input schema it can satisfy, including `models_explore` with `action: "get"` when the advertised schema allows it. The added stages are `catalog_models_explore` (a `models_explore` call), `catalog_mcp_discovery` (`tools/list`) and `catalog_alias_retry` (an alias retry). The added reasons are `invalid_params`, `tool_absent`, `incompatible_input_schema`, `unchanged_arguments`, `model_not_found`, `discovery_limit_reached`, and `discovery_` followed by `transport`, `method_not_found`, `invalid_params`, `rpc_error`, `tool_error`, `malformed_envelope`, `malformed_payload` or `conflicting_payload`.

For a function-only release, back up the previous function directory and verify the archive. Check the deployed files against the merged tree. In the live product studio, compare at least two models with different settings. Record the option count and control names only. Do not save a default, edit the product, submit an estimate or generate an image. A passing offline catalog test alone does not verify the connected account.

### Quote reference import

Higgsfield's `estimate_image_cost` accepts uploaded media IDs in `params.medias`, not raw HTTPS URLs. Before each estimate, the function imports every selected saved product image with `media_import_url` (`type: "image"`) and sends the returned `media_id` values with the model's reference role. A missing or non-UUID `media_id` stops the quote before any estimate call. The function keeps each validated `media_id` in memory for 6 hours, keyed by connection ID, connection generation and image URL, with at most 500 entries. Repeat estimates for the same image reuse it. A reconnect, an Edge restart, an expired entry or a failed estimate imports the image again. When an estimate that used a cached ID fails, the function imports fresh copies and retries the estimate once before it reports the failure. A rejected or failed generation clears the cached IDs for that connection; an unknown outcome does not. When one import of several fails, the IDs that imported stay cached. Store uploads use a new file name each time. An image replaced in place at the same URL keeps its old `media_id` until the entry expires. The provider may keep each import in the connected account's media library.

A failed import or estimate returns `provider_unavailable` and logs only `stage` (`quote_media_import` or `quote_estimate`), `status: null` and `reason`. The reasons are `http_error` (a non-success HTTP reply), `invalid_response` (no matching JSON-RPC result, or a JSON-RPC error), `tool_error`, `malformed_payload`, `invalid_media_id` and `transport` (any other fault, such as a network error, timeout or redirect). One failed import stops the quote even when other images imported.

The catalog checks above stop before a quote. This check comes after them. In the live product studio, select saved images, give consent and request an estimate. A credit quote and the Generate button confirm the fix. An estimate spends no credits. Do not click Generate without the account owner's approval.

### Publishing under safeupdate

PostgREST API sessions load pg-safeupdate, which rejects a `DELETE` or `UPDATE` without a `WHERE` clause. The first `landing_publish` cleared the published asset list with an unqualified `DELETE`. Every publish from the editor failed with `DELETE requires a WHERE clause`, and the editor showed only its generic error. `20261219000400_landing_publish_safeupdate.sql` qualifies that delete. In a disposable `supabase/postgres` database, run [the publish regression](../../supabase/tests/landing/publish_safeupdate.sql) after the landing bootstrap fixture and both migrations. Run it as a superuser such as `supabase_admin`, because the suite loads `safeupdate`.

The same migration adds `landing_unpublish()`, which only admins can call. It deletes the publication row and the published asset list. The draft and its revisions stay. With no publication, `/curemed` renders the legacy homepage again. The editor shows **Return to classic homepage** while a page is published, and asks for confirmation before it calls the function.

## Rollback rehearsal

Pause staging publication and generation first. For content recovery, restore a known-good revision into the draft, verify it in preview, then explicitly confirm publication. To return to the legacy homepage after a publish, use **Return to classic homepage** in the editor, then verify the legacy renderer and shopper journeys. Roll back the app to the recorded compatible build only when the editor itself is unavailable. Keep compatible additive schema and media during an app rollback.

For a provider rollback, record and reconcile accepted jobs while the connection is available. Use the admin Disconnect action while the compatible Edge version is available, then remove its optional runtime configuration or restrict its route under the staging change authority. Handle provider-side revocation separately if needed. Disconnecting cannot recall accepted provider work.

If schema recovery is required, rehearse restoration from the verified pre-migration snapshot in isolation, with the matching app, Edge, ledger, and storage. Check for data written since the snapshot before any approved cutover. Keep the rollout paused until the restored stack passes the readiness and shopper checks appropriate to its release. Preserve the published snapshot and its referenced media until recovery is verified.
