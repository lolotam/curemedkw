# Evolution administrator pairing

This contract describes repository behavior. Deployment and live-provider acceptance require separate verification.

The pairing handler accepts POST status/connect actions after verified administrator authorization, with a 4096-byte request cap and 15000 ms request fence. The fixed instance is curemed and the trusted origin is http://curemed-evolution:8080. Server configuration reads CUREMED_EVOLUTION_URL and CUREMED_EVOLUTION_API_KEY. The client uses the apikey header for GET /instance/connectionState/curemed or GET /instance/connect/curemed, without retry. Provider responses are capped at 512 KiB with a 10000 ms deadline. Browser output contains only safe connection state and optional QR data.

The webhook authenticates x-curemed-webhook-key, limits bodies to 1048576 bytes, accepts connection.update and messages.upsert/messages.update/messages.delete, and calls persistent ingestion. It is no longer an acknowledgement-only connection receiver. The entrypoint supplies CUREMED_EVOLUTION_WEBHOOK_SECRET. QR display and auth-change handling live in the pairing card; no instance reset/delete action is exposed by this pairing interface.

## Refused pairing and sync readiness

An upstream HTTP 400 or 404 on the fixed connect request returns HTTP 409 with the local code `pairing_rejected`. Administrators should check that Evolution has loaded the `curemed` instance. A successful status read alone does not prove that the instance can produce a QR. The application discards the upstream body and does not retry, provision, reset or delete the instance.

Refresh status reads both pairing and inbox state. Inbox sync requires a successful connected status. Before configuring or replacing the webhook, `whatsapp-inbox` rechecks the live connection and returns `session_disconnected` if the state is no longer open. A conflicting webhook still requires explicit confirmation.

## Source

- [supabase/functions/whatsapp-pairing/index.ts](../../supabase/functions/whatsapp-pairing/index.ts)
- [supabase/functions/whatsapp-pairing/handler.ts](../../supabase/functions/whatsapp-pairing/handler.ts)
- [supabase/functions/_shared/evolution-pairing.ts](../../supabase/functions/_shared/evolution-pairing.ts)
- [supabase/functions/whatsapp-pairing-webhook/handler.ts](../../supabase/functions/whatsapp-pairing-webhook/handler.ts)
- [supabase/functions/whatsapp-pairing-webhook/index.ts](../../supabase/functions/whatsapp-pairing-webhook/index.ts)
- [src/components/admin/EvolutionPairingCard.tsx](../../src/components/admin/EvolutionPairingCard.tsx)
