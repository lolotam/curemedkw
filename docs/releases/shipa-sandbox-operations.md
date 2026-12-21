# Shipa Sandbox operations — Heavy

The steps below describe the December 17 polling release. Use the [December 21 webhook and Story rollout](shipa-sandbox-webhooks.md) for current code, including the paired database overlay, fallback frequency and stale threshold.

Owner selection: Heavy, separate branch, local verification and GET access to the previous Sandbox booking only. Sol implementation and Astra debate. No deployment, Live activation, new provider booking, payment, or customer contact in this task.

## Operator flow

- Open Admin → Integrations → Shipa. Settings remains the default. Overview, Shipments, Tracking, Activity logs, Exceptions and Daily report use the Sandbox projection. The order list includes paid unbooked orders. No names, addresses, phones, credential bindings or provider bodies are in the projection.
- Ready for Pickup in Orders opens manual review. Preview is read-only. Final confirmation is a real Sandbox booking operation if enabled. Do not confirm during this review. Payment verification, immutable items, current review revision and fingerprint remain server requirements. An uncertain booking requires reconciliation. A negative lookup never permits resending.
- Daily report is a current backlog snapshot dated in Asia/Kuwait. It includes previous days' paid orders still outstanding. Cancelled and delivered orders and orders with an accepted booking are excluded from the unshipped metric. It is not historical reconstruction. Open the unshipped list to triage. Stale flags a missed hour of polling or an open booking older than 48 hours. Review unknown, rejected, expired submissions, carrier exceptions and sync failures before retrying anything.
- The dashboard fetches local data every 30 seconds when visible. The scheduler is independent. Events show accepted attempts, outcomes and poll results. Raw carrier dates are not interpreted as seconds or milliseconds. Only exact recognized carrier milestones produce local previews, one per shipment, milestone and channel. No message worker consumes these previews.
- GPS and labels remain unavailable. Confirm GPS entitlement, label endpoint, polling limits, status meanings and webhook support with Shipa before expanding the scope.

## Isolated installation and rollback

1. Verify a disposable schema with the migration inventory including 20261217000100. Run supabase/tests/shipa/sandbox_operations.sql under the isolated fixture. Existing accepted shipments use their own Sandbox references. Do not import the external test booking into a paid production order.
2. The scheduler is opt-in. Install shipa-sync only in the isolated Edge runtime with its own database, a dedicated SHIPA_SYNC_TOKEN, SHIPA_SYNC_ACTOR_ID of an authorized test administrator, and that environment's integration key. No production secrets. The sample script documents the protected curl config. The scheduler route accepts POST and validates its own token and current admin role. It is intentionally excluded from automatic production deployment.
3. Enable only isolated Sandbox fixtures. Each tick claims up to three due bookings with a three-minute lease and a fifteen-minute polling interval. GET detail and story use customerRef. Both references must match. Lost leases, changed credentials or a changed booking invalidate completion. Workers never submit bookings. Disable the cron to stop polling, then disable the isolated integration and retain evidence.
4. Before any real release obtain the separate owner decision, verified database backup, migration ledger checks and approved scheduling configuration. Do not change HOLD or Live as part of Sandbox work.
