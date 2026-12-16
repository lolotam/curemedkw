import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1.0.19";
import { createOrderInboxHandler } from "../../order-inbox/handler.ts";
import { inboxConfirmation } from "../../send-order-email/inbox.ts";
import { type MailProvider, type MailRpc, reconcileOrderMail, resumeOrderMail } from "../../_shared/order-mail-delivery.ts";
import { createResend, MAILBOX } from "../../_shared/order-mail-resend.ts";

const id = "dc160000-0000-4000-8000-000000000001";
const actor = crypto.randomUUID();
const recipient = "buyer@example.test";
const legacy = "info@curemedkw.com";
const compose = { action: "compose", subject: "Subject", to: recipient, request_id: id, body: "Body" };
const request = (body: unknown, path = "") =>
  new Request("https://local.test/order-inbox" + path, { method: "POST", body: JSON.stringify(body) });

function fixture() {
  const posts: Parameters<MailProvider["resend"]["send"]>[0][] = [];
  const smtp: typeof posts = [];
  const calls: [string, Record<string, unknown>][] = [];
  const provider: MailProvider["resend"] = {
    send: (input) => {
      posts.push(input);
      return Promise.resolve({ status: "sent", provider_id: "resend-1" });
    },
    sentMessageId: () => Promise.resolve("<one@example.test>"),
    receive: () => Promise.reject(new Error("invalid_signature")),
  };
  const rpc: MailRpc = (name, args = {}) => {
    calls.push([name, args]);
    if (name === "omi_reserve") {
      return Promise.resolve({
        id, provider: "resend", to: args.p_to ?? recipient, subject: args.p_subject ?? "Re: Original",
        text: args.p_body, parent: args.p_kind === "reply" ? "<original@example.test>" : null,
      });
    }
    return Promise.resolve(true);
  };
  const options: Parameters<typeof createOrderInboxHandler>[0] = {
    provider: {
      resend: provider, resendReady: true,
      gmail: { ready: () => true, mailboxId: () => id, send: input => {
        smtp.push(input);
        return Promise.resolve({ status: "sent", provider_id: "<" + input.id + "@notify.curemedkw.com>" });
      } },
    },
    rpc, authorize: () => Promise.resolve({ ok: true, actor: { userId: actor } }),
    ai: () => Promise.reject(new Error("ai_unavailable")),
  };
  return { options, calls, posts, smtp, provider, handle: createOrderInboxHandler(options) };
}

Deno.test("Every admin action requires a verified admin before accessing storage or providers", async () => {
  const { handle, options, calls, posts } = fixture();
  options.authorize = () => Promise.resolve({ ok: false, status: 403, code: "forbidden" });
  for (const action of ["list", "open", "read", "compose", "reply", "forward", "download", "trash",
    "restore", "drafts", "saveDraft", "deleteDraft", "aiPreview", "aiApply", "delivery", "provider", "setProvider"]) {
    assertEquals((await handle(request({ action }))).status, 403);
  }
  assertEquals(calls, []);
  assertEquals(posts, []);
});

Deno.test("Mailbox forbids a client-supplied sender, copies, admin identity or reply recipient", async () => {
  const { handle, calls, posts } = fixture();
  for (const payload of [
    { ...compose, from: legacy }, { ...compose, cc: [legacy] }, { ...compose, bcc: [legacy] },
    { ...compose, actor }, { ...compose, provider: "gmail" }, { ...compose, to: "info+orders@CureMedKW.com" }, { ...compose, to: MAILBOX },
    { ...compose, to: legacy, action: "forward" }, { ...compose, subject: "Hello\r\nBcc: " + legacy },
    { action: "reply", request_id: id, id, body: "ok", to: recipient },
    { ...compose, files: [{ filename: "app.exe", content: "TVqQ" }] },
  ]) assertEquals((await handle(request(payload))).status, 400);
  assertEquals(calls, []);
  assertEquals(posts, []);
});

Deno.test("Reservation binds actor and content, formatting is escaped and reply follows stored address", async () => {
  const { handle, calls, posts } = fixture();
  const text = "# Heading\n1. First\n- Item\n> Quote\n**bold** *italics* ++under++ [site](https://example.test)\n<img> [no](data:x)";
  const response = await handle(request({ action: "reply", id, request_id: id, body: text }));
  assertEquals(response.headers.get("cache-control"), "no-store");
  assertEquals(await response.json(), { status: "sent" });
  assertEquals(calls.map(([name]) => name), ["omi_reserve", "omi_finish", "omi_link"]);
  assertEquals(calls[0][1].p_actor, actor);
  assertEquals(calls[0][1].p_to, null);
  assertEquals(calls[0][1].p_request_id, id);
  assertEquals(posts[0].to, recipient);
  assertEquals(posts[0].inReplyTo, "<original@example.test>");
  assertEquals(posts[0].text, text);
  for (const tag of ["<h2>", "<ol>", "<ul>", "<blockquote>", "<strong>", "<em>", "<u>", "&lt;img&gt;", 'href="https://example.test/"']) {
    assertStringIncludes(posts[0].html ?? "", tag);
  }
  assert(!posts[0].html?.includes("<img"));
  assert(!posts[0].html?.includes('href="data:'));
});

Deno.test("A lost receipt or repeated reservation never triggers a second POST, reconciliation uses GET", async () => {
  const { handle, options, posts, provider, calls } = fixture();
  const db = options.rpc;
  options.rpc = (name, args) => name === "omi_finish" ? Promise.reject(new Error("lost")) : db(name, args);
  assertEquals(await (await handle(request(compose))).json(), { status: "uncertain" });
  options.rpc = () => Promise.resolve({ status: "sending" });
  assertEquals(await (await handle(request(compose))).json(), { status: "sending" });
  options.rpc = () => Promise.resolve(null);
  assertEquals((await handle(request(compose))).status, 409);
  await reconcileOrderMail((name, args) => name === "omi_reconcile" ? Promise.resolve("resend-1") : db(name, args), provider);
  assertEquals(calls.at(-1), ["omi_link", { p_provider_id: "resend-1", p_message_id: "<one@example.test>" }]);
  assertEquals(posts.length, 1);
});

Deno.test("Deferred orders drain oldest first, without receiving duplicates or overrunning the scheduler", async () => {
  const resumed: string[] = [];
  const queue = [id, actor, crypto.randomUUID()];
  await resumeOrderMail((rpc, args) => {
    assertEquals(rpc, "omi_due");
    assertEquals(args?.p_exclude, resumed);
    return Promise.resolve(queue.shift());
  }, (uid) => { resumed.push(uid); return Promise.resolve(); }, () => resumed.length < 2);
  assertEquals(resumed, [id, actor]);
  assertEquals(queue.length, 1);
});

Deno.test("Draft lookup and delivery status use the authenticated actor and matching request and draft IDs", async () => {
  const { handle, calls } = fixture();
  const draft = crypto.randomUUID();
  await handle(request({ ...compose, draft_id: draft }));
  assertEquals(calls[0][1].p_draft_id, draft);
  await handle(request({ action: "delivery", request_id: id, draft_id: draft }));
  assertEquals(calls.at(-1), ["omi_delivery", { p_actor: actor, p_request_id: id, p_draft_id: draft }]);
});

Deno.test("Webhook rejects missing signature and only acknowledges eligible messages after a durable write", async () => {
  const { handle, options, calls, provider } = fixture();
  const event = () => request({}, "/webhook");
  assertEquals((await handle(event())).status, 401);
  provider.receive = () => Promise.resolve(null);
  assertEquals((await handle(event())).status, 200);
  assertEquals(calls, []);
  provider.receive = () => Promise.resolve({
    verified: false, subject: "Incoming", body: "Hello", sender: recipient, message_id: null,
    refs: [], attachments: [], provider_id: "inbound",
  });
  assertEquals((await handle(event())).status, 200);
  assertEquals(calls[0][0], "omi_receive");
  options.rpc = () => Promise.resolve(false);
  assertEquals((await handle(event())).status, 503);
});

const confirmation = {
  cfg: { from_email: legacy, reply_to: legacy, admin_emails: [legacy], cc: [legacy], to: legacy, notify_admins: true },
  mode: "order" as const, orderId: id, audience: "both" as const, customerEmail: recipient,
  render: () => ({ subject: "Order", text: "Confirmed", html: "<b>Confirmed</b>" }),
};

Deno.test("Captured order has one customer, fixed orders From and Reply-To, no legacy recipients even with admin copies enabled", async () => {
  const { options } = fixture();
  const payloads: Record<string, unknown>[] = [];
  const adapter = createResend({
    sendKey: "fake-send", readKey: "fake-read", webhookSecret: "test",
    fetcher: (_url, init) => {
      if (init?.method === "POST") payloads.push(JSON.parse(String(init.body)));
      return Promise.resolve(Response.json({ id, message_id: "<one@example.test>" }));
    },
  });
  const result = await inboxConfirmation(confirmation, options.rpc, { ...options.provider, resend: adapter });
  assertEquals(result.results?.map((r) => [r.audience, r.status]), [["admin", "skipped"], ["customer", "sent"]]);
  assertEquals(payloads.length, 1);
  assertEquals(payloads[0].to, [recipient]);
  assertEquals(payloads[0].from, "CureMed Kuwait <" + MAILBOX + ">");
  assertEquals(payloads[0].reply_to, MAILBOX);
  assert(!("cc" in payloads[0] || "bcc" in payloads[0] || JSON.stringify(payloads).includes(legacy)));
});

Deno.test("Sample needs an explicit external recipient and no real order. Admin and customer switches are honored", async () => {
  const { options, posts } = fixture();
  const { provider } = options;
  const sample = { ...confirmation, mode: "test" as const, orderId: undefined, actor, requestId: id };
  for (const input of [sample, { ...sample, testTo: legacy }, { ...sample, testTo: recipient, orderId: id },
    { ...sample, testTo: recipient, actor: undefined }, { ...sample, testTo: recipient, requestId: undefined },
    { ...confirmation, cfg: { notify_customer: false } }, { ...confirmation, audience: "admin" as const }]) {
    assertEquals((await inboxConfirmation(input, options.rpc, provider)).skipped, true);
  }
  assertEquals(posts, []);
  await inboxConfirmation({ ...sample, testTo: recipient }, options.rpc, provider);
  assertEquals(posts.map((p) => p.to), [recipient]);
});

Deno.test("Provider changes require readiness, current revision and the verified admin identity", async () => {
  const { handle, options, calls, posts, smtp } = fixture();
  const read = { action: "provider" };
  const change = { action: "setProvider", provider: "gmail", revision: 0 };
  const state = { provider: "resend", revision: 0, mode: "inbox" };
  options.rpc = (name, args = {}) => {
    calls.push([name, args]);
    return Promise.resolve(name === "omi_provider" ? { ...state, mailbox_id: id } : args.p_revision === 0
      ? { ...state, provider: args.p_provider, revision: 1, mailbox_id: id } : null);
  };
  options.provider.gmail.mailboxId = () => null;
  assertEquals(await (await handle(request(read))).json(), { ...state, ready: { gmail: false, resend: true } });
  assertEquals((await handle(request(change))).status, 409);
  for (const payload of [{ ...change, actor }, { ...change, mode: "inbox" }, { ...change, provider: "smtp" },
    { ...change, revision: -1 }, { ...change, verified: true }]) {
    assertEquals((await handle(request(payload))).status, 400);
  }
  assertEquals(calls, [["omi_provider", { p_actor: actor }]]);
  options.provider.gmail.mailboxId = () => actor;
  assertEquals(await (await handle(request(read))).json(), { ...state, ready: { gmail: false, resend: true } });
  options.provider.gmail.mailboxId = () => id;
  assertEquals(await (await handle(request(change))).json(), {
    ...state, provider: "gmail", revision: 1, ready: { gmail: true, resend: true },
  });
  assertEquals(calls.at(-1), ["omi_set_provider", { p_actor: actor, p_provider: "gmail", p_revision: 0, p_mailbox_id: id }]);
  assertEquals((await handle(request({ ...change, revision: 2 }))).status, 409);
  options.provider.resendReady = false;
  assertEquals((await handle(request({ ...change, provider: "resend" }))).status, 409);
  assertEquals([posts, smtp], [[], []]);
});

function gmailFixture() {
  const fixtureData = fixture();
  const { options } = fixtureData;
  const rpc = options.rpc;
  options.rpc = async (name, args) => {
    const result = await rpc(name, args);
    return name === "omi_reserve" ? { ...result as object, provider: "gmail" } : result;
  };
  return fixtureData;
}

Deno.test("All five outgoing paths share one reservation and use Gmail exclusively. Webhook still uses Resend", async () => {
  const { handle, options, posts, smtp, calls, provider } = gmailFixture();
  for (const payload of [compose, { ...compose, action: "forward" }, { action: "reply", body: "Answer", id, request_id: id }]) {
    assertEquals(await (await handle(request(payload))).json(), { status: "sent" });
  }
  for (const input of [confirmation, { ...confirmation, mode: "test" as const, orderId: undefined, actor, requestId: id, testTo: recipient }]) {
    assertEquals((await inboxConfirmation(input, options.rpc, options.provider)).success, true);
  }
  assertEquals(smtp.length, 5);
  assert(smtp.every(item => item.to === recipient && item.id === id));
  assertEquals(smtp[2].inReplyTo, "<original@example.test>");
  assertEquals(smtp[4].html, "<b>Confirmed</b>");
  assertEquals(calls.filter(([name]) => name === "omi_reserve").map(([,args]) => args.p_kind),
    ["compose", "forward", "reply", "confirmation", "test"]);
  assertEquals(calls.at(-2)?.[1].p_actor, actor);
  assertEquals(calls.at(-2)?.[1].p_request_id, id);
  assertEquals(String(calls.at(-2)?.[1].p_sample_hash).length, 64);
  assertEquals(calls.at(-1)?.[1].p_provider_id, "<" + id + "@notify.curemedkw.com>");
  assertEquals(calls.filter(([name]) => name === "omi_link"), []);
  provider.receive = () => Promise.resolve(null);
  assertEquals((await handle(request({}, "/webhook"))).status, 200);
  assertEquals(posts, []);
});

Deno.test("No fallback for expired Gmail, lost SMTP acknowledgment, failed receipt, or a repeated sample", async () => {
  const { options, posts, smtp } = gmailFixture();
  const sample = { ...confirmation, mode: "test" as const, orderId: undefined, actor, requestId: id, testTo: recipient };
  const send = () => inboxConfirmation(sample, options.rpc, options.provider);
  options.provider.gmail.ready = () => false;
  const failed = await send();
  assertEquals(failed.success, false);
  assertEquals(failed.results?.at(-1)?.status, "failed");
  assertEquals(smtp.length, 0);
  options.provider.gmail.ready = () => true;
  const reserve = options.rpc;
  options.rpc = (name, args) => name === "omi_finish" ? Promise.reject(new Error("lost")) : reserve(name, args);
  assertEquals((await send()).results?.at(-1)?.status, "uncertain");
  options.rpc = () => Promise.resolve({ status: "sending" });
  assertEquals((await send()).success, false);
  assertEquals(smtp.length, 1);
  options.rpc = reserve;
  options.provider.gmail.send = () => Promise.resolve({ status: "uncertain" });
  assertEquals((await send()).success, false);
  assertEquals(posts, []);
});

Deno.test("Only proof expiry before SMTP may defer a captured confirmation", async () => {
  for (const status of ["expired", "failed", "uncertain"] as const) {
    const { options, posts, calls } = gmailFixture();
    options.provider.gmail.send = () => Promise.resolve(status === "expired"
      ? { status: "failed" as const, beforeSmtp: "identity_unavailable" } : { status });
    const result = await inboxConfirmation(confirmation, options.rpc, options.provider);
    assertEquals(result.skipped, status === "expired");
    assertEquals(calls.at(-1)?.[1].p_status, status === "expired" ? "deferred" : status);
    assertEquals(posts, []);
  }
});

Deno.test("Unknown reservation transport or unavailable Resend cannot use the other provider", async () => {
  for (const provider of [undefined, "unexpected", "resend"]) {
    const { handle, options, posts, smtp } = fixture();
    const db = options.rpc;
    options.provider.resendReady = provider !== "resend";
    options.rpc = (name, args) => name === "omi_reserve"
      ? Promise.resolve({ id, provider, to: recipient, subject: "S", text: "Hello" }) : db(name, args);
    assertEquals(await (await handle(request(compose))).json(), { status: "failed" });
    assertEquals([posts, smtp], [[], []]);
  }
});
