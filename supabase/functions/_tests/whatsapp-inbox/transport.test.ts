import { assertEquals } from "jsr:@std/assert@1.0.19";
import { createClient } from "npm:@supabase/supabase-js@2";
import { createInboxHandler } from "../../whatsapp-inbox/handler.ts";
import { ingestInboxEvent } from "../../_shared/whatsapp-inbox-webhook.ts";
import { recordIntegrationPayment } from "../../_shared/integration-payment.ts";
import { hideIgnoredInboxContent, repairUnsupportedInboxContent } from "../../_shared/whatsapp-inbox-content.ts";

const actor = "87000000-0000-4000-8000-000000000001";
const chat = "87000000-0000-4000-8000-000000000002";
const requestId = "87000000-0000-4000-8000-000000000003";

Deno.test("history sync repairs unsupported content without touching unread, ACKs or deleted messages", async () => {
  const requests: { url: URL; method: string; body: unknown }[] = [];
  const admin = createClient("https://fixture.supabase.test", "fixture-key", { auth: { persistSession: false, autoRefreshToken: false }, global: {
    fetch: async (input, init) => {
      const request = new Request(input, init);
      requests.push({ url: new URL(request.url), method: request.method, body: request.method === "PATCH" ? await request.json() : null });
      return request.method === "GET" ? Response.json([{ id: requestId, provider_message_id: "sticker-1" }]) : new Response(null, { status: 204 });
    },
  } });
  const content = { provider_message_id: "sticker-1", message_type: "image", body: "", provider_media: { message: { stickerMessage: { mimetype: "image/webp" } } } };
  await repairUnsupportedInboxContent(admin, [content]);
  assertEquals(requests.length, 2);
  for (const request of requests) {
    assertEquals(request.url.searchParams.get("message_type"), "eq.unsupported");
    assertEquals(request.url.searchParams.get("remote_deleted_at"), "is.null");
    assertEquals(request.url.searchParams.get("locally_deleted_at"), "is.null");
    assertEquals(request.url.searchParams.get("instance_identity"), "eq.curemed");
  }
  assertEquals(requests[1].body, { message_type: "image", body: "", provider_media: content.provider_media });
});

Deno.test("history sync hides stored bookkeeping bubbles without touching unread, ACKs or deleted messages", async () => {
  const requests: { url: URL; method: string; body: unknown }[] = [];
  const admin = createClient("https://fixture.supabase.test", "fixture-key", { auth: { persistSession: false, autoRefreshToken: false }, global: {
    fetch: async (input, init) => {
      const request = new Request(input, init);
      requests.push({ url: new URL(request.url), method: request.method, body: await request.json() });
      return new Response(null, { status: 204 });
    },
  } });
  await hideIgnoredInboxContent(admin, []);
  assertEquals(requests.length, 0);
  await hideIgnoredInboxContent(admin, ["protocol-1", "album-1"]);
  assertEquals(requests.length, 1);
  const [request] = requests;
  assertEquals(request.method, "PATCH");
  assertEquals(request.url.pathname, "/rest/v1/whatsapp_messages");
  assertEquals(Object.fromEntries(request.url.searchParams), { instance_identity: "eq.curemed", message_type: "eq.unsupported",
    remote_deleted_at: "is.null", locally_deleted_at: "is.null", provider_message_id: "in.(protocol-1,album-1)" });
  assertEquals(Object.keys(request.body as Record<string, unknown>), ["locally_deleted_at"]);
});

// Only HTTP is replaced. Authentication, SDK query construction, validation,
// provider dispatch and response handling execute their production code.
function fixture(options: { hook?: unknown; isAdmin?: boolean; providerFails?: boolean; failSyncSave?: boolean; ingestSkips?: boolean;
  history?: unknown[]; connectionState?: string } = {}) {
  const calls: { path: string; body: Record<string, unknown>; search?: URLSearchParams }[] = [];
  let reserved = false;
  let providerSends = 0;
  const admin = createClient("https://fixture.supabase.test", "fixture-service-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => {
      const { pathname: path, searchParams: search } = new URL(String(input));
      const body = init?.body ? await new Request(input, init).json() : {};
      calls.push({ path, body, search });
      if (path === "/auth/v1/user") return Response.json({ id: actor });
      if (path === "/rest/v1/user_roles") return Response.json(options.isAdmin === false ? [] : [{ user_id: actor, role: "admin" }]);
      if (path === "/rest/v1/whatsapp_chats") return Response.json({ id: chat, remote_jid: "123456789012345@lid", normalized_phone: null });
      if (path.endsWith("/wa_reserve_inbox_send")) {
        const first = !reserved; reserved = true; return Response.json(first);
      }
      if (path.endsWith("/wa_ingest_messages")) return Response.json(options.ingestSkips ? { inserted: 0, skipped: 1 } : { inserted: 1, skipped: 0 });
      if (path.endsWith("/wa_mark_chat_read")) return Response.json(true);
      if (path.endsWith("/wa_claim_inbox_sync")) return Response.json({ id: requestId, lease_token: actor,
        cursor_json: { stage: "messages", page: 2 }, processed_count: 100, unresolved_count: 0 });
      if (path === "/rest/v1/whatsapp_sync_runs") return Response.json(options.failSyncSave ? null : { id: requestId });
      if (path === "/rest/v1/whatsapp_messages") return Response.json([]);
      throw new Error(`Unexpected database request: ${path}`);
    } },
  });
  const handler = createInboxHandler({ admin,
    readConfig: () => ({ origin: "http://curemed-evolution:8080", apiKey: "fixture-key", webhookSecret: "fixture-hk", storagePublicUrl: "" }),
    fetchImpl: (input, init) => {
      const path = new URL(String(input)).pathname;
      calls.push({ path, body: init?.body ? JSON.parse(String(init.body)) : {} });
      if (path === "/webhook/find/curemed") return Promise.resolve(Response.json(options.hook ?? {}));
      if (path === "/webhook/set/curemed") return Promise.resolve(Response.json({}));
      if (path === "/instance/connectionState/curemed") return Promise.resolve(Response.json({ instance: { state: options.connectionState ?? "open" } }));
      if (path === "/message/sendText/curemed") {
        providerSends++;
        return Promise.resolve(options.providerFails ? new Response("provider secret", { status: 500 }) : Response.json({
          key: { id: "sent-1", remoteJid: "96550000001@s.whatsapp.net", fromMe: true }, messageTimestamp: 1793872800,
          message: { conversation: "Hello" },
        }));
      }
      if (path === "/chat/findMessages/curemed") return Promise.resolve(Response.json({ messages: { pages: 2, records: options.history ?? [{
        key: { id: "history-1", remoteJid: "123456789012345@lid", fromMe: false }, messageTimestamp: 1793872800,
        message: { conversation: "History" },
      }] } }));
      throw new Error(`Unexpected provider request: ${path}`);
    },
  });
  return { calls, sends: () => providerSends,
    request: (body: unknown, authenticated = true) => handler(new Request("https://fixture.test/whatsapp-inbox", {
      method: "POST", headers: authenticated ? { authorization: "Bearer fixture-user-token" } : {}, body: JSON.stringify(body),
    })) };
}

Deno.test("inbox rejects anonymous and non-admin callers before reading or sending customer data", async () => {
  const anonymous = fixture();
  assertEquals((await anonymous.request({ action: "send", chatId: chat, requestId, text: "Hello" }, false)).status, 401);
  assertEquals(anonymous.calls.length, 0);
  const ordinary = fixture({ isAdmin: false });
  assertEquals((await ordinary.request({ action: "send", chatId: chat, requestId, text: "Hello" })).status, 403);
  assertEquals(ordinary.calls.map(call => call.path), ["/auth/v1/user", "/rest/v1/user_roles"]);
});

Deno.test("an uncertain send keeps its reservation and retries cannot send a second customer message", async () => {
  const test = fixture({ providerFails: true });
  const input = { action: "send", chatId: chat, requestId, text: "Hello" };
  const first = await test.request(input);
  assertEquals(first.status, 502);
  assertEquals((await first.json()).error.code, "send_uncertain");
  assertEquals((await test.request(input)).status, 409);
  assertEquals(test.sends(), 1);
  assertEquals(test.calls.some(call => call.path.endsWith("/wa_ingest_messages")), false);
});

Deno.test("a successful reply preserves LID addressing and persists before acknowledging", async () => {
  const test = fixture();
  assertEquals((await test.request({ action: "send", chatId: chat, requestId, text: "Hello" })).status, 200);
  assertEquals(test.calls.find(call => call.path === "/message/sendText/curemed")?.body.number, "123456789012345@lid");
  assertEquals(test.calls.at(-1)?.path, "/rest/v1/rpc/wa_ingest_messages");
  assertEquals((test.calls.at(-1)?.body.p_rows as Record<string, unknown>[])[0].remote_jid, "123456789012345@lid");
  assertEquals(test.sends(), 1);
});

Deno.test("a provider-accepted reply that storage skipped is reported uncertain", async () => {
  const test = fixture({ ingestSkips: true });
  assertEquals((await test.request({ action: "send", chatId: chat, requestId, text: "Hello" })).status, 502);
  assertEquals(test.sends(), 1);
});

Deno.test("native keyId acknowledgements update outgoing messages only", async () => {
  const calls: unknown[] = [];
  const admin = createClient("https://fixture.supabase.test", "fixture-key", { auth: { persistSession: false, autoRefreshToken: false }, global: {
    fetch: async (input, init) => { calls.push({ path: new URL(String(input)).pathname, body: await new Request(input, init).json() }); return Response.json(null); },
  } });
  await ingestInboxEvent(admin, "messages.update", [{ keyId: "sent-1", fromMe: true, status: "READ" }, { keyId: "received-1", fromMe: false, status: "READ" }]);
  assertEquals(calls, [{ path: "/rest/v1/rpc/wa_update_ack", body: { p_message_id: "sent-1", p_state: "read" } }]);
});

Deno.test("committed payment receipt survives a pending verification outage", async () => {
  const admin = createClient("https://fixture.supabase.test", "fixture-key", { auth: { persistSession: false, autoRefreshToken: false }, global: {
    fetch: (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith("wa_find_canonical_payment_attempt")) return Promise.resolve(Response.json({ state: "found", order_id: actor, attempt_id: chat }));
      if (path.endsWith("wa_record_provider_payment_outcome")) return Promise.resolve(Response.json({ changed: true, payment_status: "paid", verification_pending: true }));
      return Promise.resolve(Response.json({ message: "offline" }, { status: 503 }));
    },
  } });
  const receipt = await recordIntegrationPayment(admin, { Invoice: { Id: "1", ExternalIdentifier: actor, Status: "PAID" }, Transaction: { PaymentId: "payment-1", Status: "SUCCESS" } }, "signed_webhook");
  assertEquals(receipt?.payment_status, "paid");
  assertEquals(receipt?.changed, true);
});

Deno.test("sync resumes its durable cursor, imports history without unread increments, and detects lost leases", async () => {
  for (const failSyncSave of [false, true]) {
    const test = fixture({ failSyncSave });
    const response = await test.request({ action: "sync" });
    assertEquals(response.status, failSyncSave ? 409 : 200);
    assertEquals(test.calls.find(call => call.path === "/chat/findMessages/curemed")?.body, { page: 2, offset: 100 });
    const rows = test.calls.find(call => call.path.endsWith("/wa_ingest_messages"))?.body.p_rows as Record<string, unknown>[];
    assertEquals(rows[0].count_unread, false);
    assertEquals(test.calls.at(-1)?.body.processed_count, 101);
  }
});

Deno.test("sync ingests real messages, hides bookkeeping and counts only invalid records as unresolved", async () => {
  const history = (id: string, remoteJid: string, message: Record<string, unknown>) =>
    ({ key: { id, remoteJid, fromMe: false }, messageTimestamp: 1793872800, message });
  const test = fixture({ history: [
    history("text-1", "96550000001@s.whatsapp.net", { conversation: "Hello" }),
    history("protocol-1", "96550000001@s.whatsapp.net", { protocolMessage: { type: 3 } }),
    history("group-1", "12345@g.us", { protocolMessage: { type: 3 } }),
    history("unknown-1", "96550000001@s.whatsapp.net", { pollUpdateMessage: { vote: {} } }),
  ] });
  assertEquals((await test.request({ action: "sync" })).status, 200);
  const rows = test.calls.find(call => call.path.endsWith("/wa_ingest_messages"))?.body.p_rows as Record<string, unknown>[];
  assertEquals(rows.map(row => [row.provider_message_id, row.message_type]), [["text-1", "text"], ["unknown-1", "unsupported"]]);
  const hide = test.calls.find(call => call.path === "/rest/v1/whatsapp_messages" && "locally_deleted_at" in call.body);
  assertEquals(hide?.search?.get("provider_message_id"), "in.(protocol-1)");
  const saved = test.calls.at(-1)?.body;
  assertEquals([saved?.processed_count, saved?.unresolved_count], [102, 1]);
});

Deno.test("a stale connected screen cannot replace a webhook after the phone disconnects", async () => {
  for (const force of [false, true]) {
    const test = fixture({ connectionState: "close" });
    const response = await test.request({ action: "webhook.ensure", force });
    assertEquals(response.status, 409);
    assertEquals((await response.json()).error.code, "session_disconnected");
    assertEquals(test.calls.filter(call => call.path.startsWith("/webhook/")), []);
  }
});

Deno.test("webhook merges events and preserves custom headers using the v2 DTO", async () => {
  const test = fixture({ hook: { events: ["CALL", "MESSAGES_UPSERT"], headers: { custom: "value", "X-Curemed-Webhook-Key": "old" } } });
  assertEquals((await test.request({ action: "webhook.ensure" })).status, 200);
  const calls = test.calls.filter(call => call.path.startsWith("/webhook/"));
  assertEquals(calls.map(call => call.path), ["/webhook/find/curemed", "/webhook/set/curemed"]);
  assertEquals(calls[1].body, { webhook: { enabled: true,
    url: "http://cloud-supabase-hns8fw-supabase-edge-functions:9000/whatsapp-pairing-webhook",
    headers: { custom: "value", "x-curemed-webhook-key": "fixture-hk" }, byEvents: false, base64: false,
    events: ["CALL", "MESSAGES_UPSERT", "CONNECTION_UPDATE", "MESSAGES_UPDATE", "MESSAGES_DELETE"] } });
});
Deno.test("webhook conflicts require explicit force", async () => {
  for (const force of [false, true]) {
    const test = fixture({ hook: { url: "https://other.test/hook", events: ["CALL"] } });
    const response = await test.request({ action: "webhook.ensure", force });
    assertEquals(response.status, force ? 200 : 409);
    if (!force) assertEquals((await response.json()).error.code, "webhook_conflict");
    assertEquals(test.calls.some(call => call.path === "/webhook/set/curemed"), force);
  }
});
