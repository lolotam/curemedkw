# Shipa Delivery v2 Sandbox rollout

Waleed selected Heavy. After two Claude Fable 5.2 provider errors, Waleed chose Codex planning and one Codex Astra 6.2 medium debate. That review covered identity, clock ordering, polling leases, uncertain creates and rollout. Require Waleed’s approval on the reviewed commit before merge and approval before deployment. Keep the ministry HOLD, production, Live, payment authority and customer notifications unchanged.

## Provider contract

Checked in the signed-in portal on 2026-12-21. [Install webhooks](https://developer.shipadelivery.com/docs/v2-sandbox/1/routes/webhooks/post) takes a callback URL, one event and optional headers. [Examples](https://developer.shipadelivery.com/webhook-examples) carry an ISO UTC date, two references and a story status ID. X-Secret is a configured header shared with the provider. There is no documented body signature, event UUID, callback acknowledgement or retry schedule in the pages inspected. A successful installation response does not prove receipt of a callback.

| Event | Story codes | Local result |
| --- | --- | --- |
| order.pickup.initiated | 5 | OUT_FOR_PICKUP |
| order.pickup.completed | 11 | PICKED_UP |
| order.pickup.failed | 8, 81 | PICKUP_FAILED |
| order.dropoff.initiated | 16 | OUT_FOR_DELIVERY |
| order.dropoff.failed | 20, 82 | DELIVERY_FAILED |
| order.dropoff.completed | 19 | DELIVERED |
| order.return.initiated | 23 | RETURN_IN_PROGRESS |
| order.return.completed | 26 | RETURNED |
| order.cancelled | 10 | CANCELLED |

A return can carry top-level DELIVERED or CANCELLED. Match event and code together. Acknowledge duplicates, stale events and unknown references identically. An early notification before booking confirmation is ignored. The next [Story](https://developer.shipadelivery.com/docs/v2-sandbox/1/routes/orders/%7BorderId%7D/story/get) read by immutable Shipa reference recovers progress. Use Get Order only for identity reconciliation. GPS is unnecessary.

The receiver accepts JSON up to 16 KiB. Store normalized milestones and delivery receipts, omitting reason text and raw callback bodies. Both channels serialize on the created Sandbox shipment. Deduplication uses shipment, event, code and occurrence time. Story retains raw numeric dates. Only modern seconds and milliseconds are comparable. At equal times the more advanced milestone wins, with the first committed terminal result protected from subsequent notifications. Unrecognized codes do not assert delivery. Story codes 60, 68, 69 and 70 close polling and remain operator exceptions.

History compaction reserves space for the most recent mapped milestone before applying the 2,000-entry and byte limits. A late or equal lower-priority callback leaves a receipt without refreshing the check time, clearing a poll error or replacing a lease. A newer nonterminal callback updates a matching lease binding so Story can still finish. A terminal outcome ends the lease. A legacy Detail-only failure keeps its original observation time until newer dated evidence arrives.

## Isolated deployment

1. Use the dedicated shipa-sandbox environment and its own database, network, service credentials, integration encryption key and test admin. Expose only the HTTPS callback path through the reverse proxy. Keep Postgres, the scheduler and administration internal. Do not copy production data or mount production volumes. Disable real notification workers. No customer contacts or payments.
2. Record the isolated database snapshot and verify the base migration inventory and payment guards. Stop workers. Apply [the overlay](../../supabase/sandbox/shipa/20261221000200_shipa_sandbox_webhooks.sql) explicitly to the isolated database only, with session setting `curemed.shipa_sandbox=on`. It is outside the general migration glob. Log the filename and the SHA-256 of the LF Git bytes in the isolated `public.self_hosted_migrations` ledger after a successful transaction. Run the [synthetic callback proof](../../supabase/sandbox/shipa/webhook.test.sql) and [poll proof](../../supabase/tests/shipa/sandbox_operations.sql) against a disposable migrated fixture only.
3. Use [the paired manifest](../../ops/shipa-sync.sandbox.manifest.example.json) and the schema precheck. Set SHIPA_WEBHOOK_ENVIRONMENT to sandbox and supply a dedicated random SHIPA_WEBHOOK_SECRET of at least 32 printable characters, distinct from every other credential. Use a separate scheduler token and an authorized SHIPA_SYNC_ACTOR_ID. Disable JWT verification only for the two explicitly authenticated handlers. Do not log query strings, credentials, headers or payloads. Require full TLS verification from proxy to origin. Disable browser challenges and caching on the callback path.
4. With approved Sandbox credentials supplied through private operator environment variables, run the following from the checkout. Use the Sandbox app API key only. The first invocation lists subscriptions. The second verifies rejection of a fake secret and acceptance of an unbound probe before creating missing events. Inspect conflicts and uncertain responses manually. Never overwrite another integration's subscription.

```sh
deno run --config deno.shipa.json --frozen --cached-only \
  --allow-env=SHIPA_SANDBOX_API_KEY,SHIPA_WEBHOOK_SECRET \
  --allow-net=sandbox-api.shipadelivery.com,shipa-sandbox.curemedkw.com \
  scripts/shipa-sandbox-webhooks.ts --check
# Only after approval, set SHIPA_WEBHOOK_JOURNAL to a fresh file path in a
# private persistent directory outside the checkout. Do not reuse a file.
deno run --config deno.shipa.json --frozen --cached-only \
  --allow-env=SHIPA_SANDBOX_API_KEY,SHIPA_WEBHOOK_SECRET,SHIPA_WEBHOOK_JOURNAL \
  --allow-write="$SHIPA_WEBHOOK_JOURNAL" \
  --allow-net=sandbox-api.shipadelivery.com,shipa-sandbox.curemedkw.com \
  scripts/shipa-sandbox-webhooks.ts --apply
```

   The CLI flushes a planned event before each POST and a created receipt with the returned object ID after confirmation. Retain all journals. An interrupted write or planned-only record requires reconciliation with Shipa before any further changes. A list result alone cannot establish who created an entry.

   The portal does not establish whether GET returns header values in clear text. The installed count measures matching URLs and events. A missing, masked or different header produces an unverified event and exit code 2. Existing unverified entries block writes. Recheck the original registration with Shipa and obtain authenticated callback evidence before proceeding. Never log the headers or automatically replace an entry. A changed object ID during installation also stops verification.

5. Run the protected scheduler every five minutes. Each tick claims at most three shipments. A claim reserves six hours even on a crash. The lease lasts three minutes. Monitor backlog and stale counts. This cadence has capacity for 216 claims per six hours. Investigate a missed seven-hour update or an open booking older than 48 hours.
6. Use a synthetic paid fixture in the isolated store with an approved test phone, no real addresses or email, Next Day, autoConfirm and zero collection. Confirm once through the existing reviewed booking flow. Verify the created shipment and both references, then request provider simulations. A timeout leaves an uncertain booking. Reconcile the existing submission and never repost on a negative lookup. Identical reference replay is tested only with a simulated provider. A single terminal shipment cannot cover three independent endings without a provider reset or separately authorized additional bookings.
7. Capture redacted evidence of receipt and state for successful delivery, failed attempt then redelivery and failed attempts then return. Check one preview per milestone and channel, no customer outbox activity, no second booking and no terminal regression.

## Rollback

Stop the isolated scheduler. Under rollback authority, match each confirmed created receipt against the current object ID, event and callback URL before removal. Leave existing and uncertain subscriptions untouched pending provider confirmation. Disable the isolated ingress and integration, and retire the dedicated secret once unused. Preserve redacted audit records. Restore the paired worker version and database snapshot together if required. Reconcile provider bookings before further submission. Do not activate Live or change HOLD.
