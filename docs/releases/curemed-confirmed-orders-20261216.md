# Confirmed order notifications

Heavy. Waleed selected verified online payment or first confirmed cash-on-delivery order, once per order. The implementation lane switched to Sol 6.2 medium at the owner's request. The original Heavy plan and one debate preceded implementation.

## Operator setup

In **Order Messages** at `/admin/order-email`, use **Email** for the existing SMTP and audience settings. **WhatsApp** controls customer messages. Turn on the master switch and **Order confirmation** for automatic Evolution confirmations. **Team alerts** is a separate switch, off by default. Add up to 20 authorized recipients, check each number and save. Local eight-digit numbers are normalized to Kuwait. The database accepts canonical international digits only. Labels are optional.

Team alerts share the customer name, phone, delivery address, product names, quantities, line totals and order total. Check permission to share these details before enabling any number. A queued alert checks membership again when the worker claims it. Removing a recipient cannot recall a message already in flight. Newly added numbers never receive earlier confirmations. Only admins can read the setting and the recent alert history. The history masks numbers in the UI and omits message bodies. Evolution may independently echo sent messages to the existing admin inbox.

## Delivery rules

- A new online payment with an eligible first-success record can enter verification. A signed webhook or an admin change to a payment status alone cannot release any channel. Strict evidence for the same order, amount and currency releases the event. Manual-only and historical payments stay excluded.
- Cash on delivery enters processing on the first admin transition from new to confirmed with saved line items. The store checkout still offers only its existing online method. No order-entry switch or Ministry hold changes. COD uses separate built-in copy in Arabic and English so a paid-order template cannot incorrectly acknowledge payment.
- A paid callback and the existing scheduled worker compete for a single claim. Email goes through the existing send-order-email function, with separate outcome flags for customer and admin. The worker can process email while Evolution is disconnected. The browser cannot claim or finish notifications.
- The customer tab uses the existing Evolution queue. When it is off, a legacy-owned online order keeps its configured Postora path. No Postora fallback occurs on a failed or ambiguous claim. An overlapping team number gets the dedicated Evolution alert only. Distinct legacy admins keep their existing alert. An active durable owner retains other audiences. Disabled durable automation is respected.
- Staff alerts have a unique order and recipient pair. The customer's own phone never gets an internal alert. Both Evolution queues claim one message at a time and stop starting work after 50 seconds of a 75-second scheduler window. Unclaimed work stays queued until expiry. If a send may already have happened, it is never automatically retried. Claims abandoned for ten minutes become uncertain. Pending work expires after 24 hours. This limits attempts and cannot guarantee delivery or a read receipt.
- Keep the scheduler running. The existing status and log screens, SMTP configuration, paired Evolution instance and scheduler credentials remain prerequisites. No production readiness is inferred from local tests.

## Controlled release and rollback

The new inventory is **curemed-schema-20261216.json**. It retains the previous 26 entries and adds **20261216000100_confirmed_order_notifications.sql**. No production action is authorized here.

1. After the Heavy review and CI gates, obtain Waleed's merge card and independent release permission. Follow the existing deployment-trigger holds and record the required database snapshot before migration.
2. Coordinate the migration and Edge cutover under the existing release procedure. Record the new checksum in the ledger and verify payment guards. Do not run mixed worker versions. Deploy the shared files and consumers together, including verify-myfatoorah-payment, myfatoorah-webhook, shipa-dispatch, send-order-email and order-whatsapp-dispatch. Keep the existing server-owned router and scheduler credentials.
3. Verify the existing scheduler and admin-only access before publishing the UI. Leave team alerts off until the owner reviews the recipients. Only an authorized controlled test can verify actual SMTP and Evolution delivery.
4. To suspend team alerts, disable the switch. For code rollback, stop claims first and reconcile pending, sending and uncertain rows with the previous order marker. Preserve all receipts. Never replay ambiguous sends or drop the queues as a shortcut.

## Local checks

Run the new rollback-only SQL proof in `supabase/tests/whatsapp/confirmed_orders.sql` on a disposable fixture after the migration. It covers strict evidence, mismatched totals, duplicate events, COD, overlapping durable and legacy recipients, customer exclusion, removed numbers, expiry, stale sends and role restrictions. Reapply the migration and run existing payment-owner, strict-verification, unbound-payment and order-message proofs. Exercise competing workers on synthetic data only. The local fixture uses stand-in auth and storage schemas and excludes a historical identity seed. It does not certify production parity.

The Vitest suite covers settings and masked history. Deno tests use mock transports, including a disconnected session, partial email outcomes, ambiguous claims, COD wording and independent recipients. The schema prerequisite tests require all 27 source hashes and retain both active payment checks.
