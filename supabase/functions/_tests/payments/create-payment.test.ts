import { assertEquals, assertExists, assertThrows } from "jsr:@std/assert@1.0.19";
import { createClient } from "npm:@supabase/supabase-js@2";
import { MyFatoorahError, myfatoorahRequest } from "../../_shared/myfatoorah.ts";
import {
  BodySchema,
  buildHostedPaymentRequest,
  handleCreatePayment,
  providerCustomerName,
  readCreatedPayment,
} from "../../create-myfatoorah-payment/handler.ts";

const ORDER_ID = "11111111-1111-4111-8111-111111111111";
const OWNER_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_USER_ID = "33333333-3333-4333-8333-333333333333";
const ATTEMPT_ID = "44444444-4444-4444-8444-444444444444";
const GUEST_TOKEN = "guest-session-token-123456";

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function withEnv(vars: Record<string, string>, fn: () => Promise<void>) {
  return async () => {
    const origGet = Deno.env.get;
    Deno.env.get = (name: string) => (name in vars ? vars[name] : origGet(name));
    try {
      await fn();
    } finally {
      Deno.env.get = origGet;
    }
  };
}

const DEFAULT_ENV = {
  MYFATOORAH_TOKEN: "test-token",
  MYFATOORAH_BASE_URL: "https://apitest.myfatoorah.com",
  MYFATOORAH_CURRENCY: "KWD",
  MYFATOORAH_COUNTRY_ISO: "KWT",
  APP_PUBLIC_URL: "https://curemed.test",
  MYFATOORAH_WEBHOOK_SECRET: "wh-secret",
  MYFATOORAH_MODE: "test",
  MYFATOORAH_PAYMENT_EXPIRY_MINUTES: "",
};

function makeAdmin(opts: {
  mode?: Record<string, unknown> | null;
  order?: Record<string, unknown> | null;
  authUserId?: string | null;
  onRpc?: (name: string, body: Record<string, unknown>) => unknown;
}) {
  return createClient("https://fixture.supabase.test", "fixture-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input));
        const method = init?.method ?? "GET";
        const body = init?.body ? await new Request(input, init).json() : {};
        if (url.pathname.endsWith("/auth/v1/user")) {
          if (!opts.authUserId) return Response.json({ message: "unauthorized" }, { status: 401 });
          return Response.json({ id: opts.authUserId, email: "user@example.test" });
        }
        if (url.pathname.endsWith("/rest/v1/site_settings")) {
          return Response.json(opts.mode === null ? null : { value: opts.mode ?? {} });
        }
        if (url.pathname.endsWith("/rest/v1/orders") && method === "GET") {
          return Response.json(opts.order ?? null);
        }
        if (url.pathname.includes("/rest/v1/rpc/")) {
          const name = url.pathname.split("/").pop()!;
          const result = opts.onRpc ? opts.onRpc(name, body) : null;
          return result instanceof Response ? result : Response.json(result);
        }
        throw new Error(`Unexpected admin request: ${method} ${url.pathname}`);
      },
    },
  });
}

function makeReq(body: unknown, auth?: string) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (auth) headers.Authorization = `Bearer ${auth}`;
  return new Request("https://curemed.test/functions/v1/create-myfatoorah-payment", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

Deno.test("BodySchema accepts omitted and optional payment_method for smoke-test compatibility", () => {
  assertEquals(BodySchema.safeParse({ order_id: ORDER_ID }).success, true);
  assertEquals(BodySchema.safeParse({ order_id: ORDER_ID, payment_method: "KNET" }).success, true);
  assertEquals(BodySchema.safeParse({ order_id: ORDER_ID, payment_method: "CARD" }).success, true);
  assertEquals(BodySchema.safeParse({ order_id: ORDER_ID, payment_method: "BITCOIN" }).success, false);
});

Deno.test("providerCustomerName strips slash separators and preserves safe punctuation", () => {
  assertEquals(providerCustomerName("شركة / فرع"), "شركة فرع");
  assertEquals(providerCustomerName(" / / "), null);
  assertEquals(providerCustomerName("Al-Noor (K.W.)"), "Al-Noor (K.W.)");
  assertEquals(providerCustomerName(""), null);
});

Deno.test("buildHostedPaymentRequest sends LINK without PaymentMethod or Customer.Mobile", () => {
  const body = buildHostedPaymentRequest({
    orderId: ORDER_ID,
    amountKwd: 18.000,
    customerName: "شركة / فرع",
    customerEmail: "buyer@example.test",
    redirectionUrl: `https://curemed.test/payment/callback?order_id=${ORDER_ID}`,
    currency: "KWD",
    paymentExpiryUtc: "2026-12-22T16:30:00Z",
  });

  assertEquals(body.NotificationOption, "LINK");
  assertEquals("PaymentMethod" in body, false);
  assertEquals(body.Order, { Amount: 18, Currency: "KWD", ExternalIdentifier: ORDER_ID });
  assertEquals(body.Customer, { Name: "شركة فرع", Email: "buyer@example.test" });
  assertEquals("Mobile" in (body.Customer as Record<string, unknown>), false);
  assertEquals(body.PaymentExpiry, "2026-12-22T16:30:00Z");

  // Slash-only name omits Name key
  const noName = buildHostedPaymentRequest({
    orderId: ORDER_ID,
    amountKwd: 5,
    customerName: " / / ",
    customerEmail: "buyer@example.test",
    redirectionUrl: "https://curemed.test/cb",
    currency: "KWD",
  });
  assertEquals(noName.Customer, { Email: "buyer@example.test" });
});

Deno.test("readCreatedPayment parses valid answer and flags missing link as uncertain", () => {
  assertEquals(
    readCreatedPayment({ InvoiceId: 99123, PaymentId: "p-1", PaymentURL: "https://pay.test/99123" }),
    { InvoiceId: "99123", PaymentId: "p-1", PaymentURL: "https://pay.test/99123" },
  );
  const err = assertThrows(
    () => readCreatedPayment({ InvoiceId: "99123", PaymentURL: "" }),
    MyFatoorahError,
  );
  assertEquals(err.kind, "uncertain");
});

Deno.test("handleCreatePayment enforces HOLD (503 ordering_disabled)", withEnv(DEFAULT_ENV, async () => {
  const admin = makeAdmin({ mode: { checkoutEnabled: false } });
  const res = await handleCreatePayment(makeReq({ order_id: ORDER_ID }), { admin });
  assertEquals(res.status, 503);
  const json = await res.json();
  assertEquals(json.error.code, "ordering_disabled");
}));

Deno.test("handleCreatePayment enforces owner auth and guest token ownership", withEnv(DEFAULT_ENV, async () => {
  // Wrong logged-in user -> 403
  const wrongUserAdmin = makeAdmin({
    authUserId: OTHER_USER_ID,
    order: { id: ORDER_ID, user_id: OWNER_ID, total: 10 },
  });
  const wrongUserRes = await handleCreatePayment(makeReq({ order_id: ORDER_ID }, "jwt"), { admin: wrongUserAdmin });
  assertEquals(wrongUserRes.status, 403);
  assertEquals((await wrongUserRes.json()).error.code, "unauthorized_order");

  // Guest order with invalid token -> 403
  const hash = await sha256Hex(GUEST_TOKEN);
  const badGuestAdmin = makeAdmin({
    order: { id: ORDER_ID, user_id: null, payment_session_token_hash: hash, total: 10 },
  });
  const badGuestRes = await handleCreatePayment(
    makeReq({ order_id: ORDER_ID, payment_session_token: "wrong-token-123456" }),
    { admin: badGuestAdmin },
  );
  assertEquals(badGuestRes.status, 403);
  assertEquals((await badGuestRes.json()).error.code, "invalid_guest_payment_token");
}));

Deno.test("handleCreatePayment creates hosted payment for owner and replays verbatim stored payload", withEnv(DEFAULT_ENV, async () => {
  const storedPayload = {
    Order: { Amount: 10, Currency: "KWD", ExternalIdentifier: ORDER_ID },
    NotificationOption: "LINK",
    PaymentExpiry: "2026-12-22T16:30:00Z",
    IntegrationUrls: { Redirection: `https://curemed.test/payment/callback?order_id=${ORDER_ID}` },
  };
  let sentBody: unknown = null;
  let sentKey: string | undefined;
  const admin = makeAdmin({
    authUserId: OWNER_ID,
    order: { id: ORDER_ID, user_id: OWNER_ID, total: 10, customer_name: "A / B", customer_email: "a@b.test" },
    onRpc: (name) => {
      if (name === "checkout_claim_payment") {
        return {
          state: "replay",
          attempt_id: ATTEMPT_ID,
          idempotency_key: `mf:checkout:${ATTEMPT_ID}`,
          request_payload: storedPayload,
        };
      }
      if (name === "checkout_finish_payment") {
        return { state: "ready" };
      }
      return null;
    },
  });

  const res = await handleCreatePayment(
    makeReq({ order_id: ORDER_ID, payment_method: "KNET" }, "jwt"),
    {
      admin,
      providerRequest: async (_cfg, _path, opts) => {
        sentBody = opts.body;
        sentKey = opts.idempotencyKey;
        return { IsSuccess: true, Message: "ok", Data: { InvoiceId: "inv-77", PaymentURL: "https://pay.test/77" } } as never;
      },
    },
  );
  assertEquals(res.status, 200);
  assertEquals(sentBody, storedPayload);
  assertEquals(sentKey, `mf:checkout:${ATTEMPT_ID}`);
  const json = await res.json();
  assertEquals(json.success, true);
  assertEquals(json.invoice_id, "inv-77");
  assertEquals(json.payment_url, "https://pay.test/77");
}));

Deno.test("handleCreatePayment classifies rejected vs uncertain provider errors", withEnv(DEFAULT_ENV, async () => {
  for (const kind of ["rejected", "uncertain"] as const) {
    const recorded: Record<string, unknown>[] = [];
    const admin = makeAdmin({
      authUserId: OWNER_ID,
      order: { id: ORDER_ID, user_id: OWNER_ID, total: 10, customer_name: "Buyer", customer_email: "b@example.test" },
      onRpc: (name, body) => {
        if (name === "checkout_claim_payment") {
          return {
            state: "created",
            attempt_id: ATTEMPT_ID,
            idempotency_key: `mf:checkout:${ATTEMPT_ID}`,
            request_payload: { Order: { Amount: 10, Currency: "KWD", ExternalIdentifier: ORDER_ID } },
          };
        }
        if (name === "checkout_record_payment_error") {
          recorded.push(body);
          return { ok: true };
        }
        return null;
      },
    });
    const res = await handleCreatePayment(makeReq({ order_id: ORDER_ID }, "jwt"), {
      admin,
      providerRequest: async () => {
        throw new MyFatoorahError("boom", null, kind, kind === "rejected" ? 400 : 503);
      },
    });
    assertEquals(res.status, kind === "rejected" ? 502 : 503);
    assertEquals(recorded.length, 1);
    assertEquals(recorded[0].p_error_class, kind === "rejected" ? "rejected_before_create" : "outcome_unknown");
  }
}));

Deno.test("handleCreatePayment maps claim states already_paid, order_cancelled, in_progress, unresolved", withEnv(DEFAULT_ENV, async () => {
  const cases = [
    { state: "already_paid", code: "order_already_paid" },
    { state: "order_cancelled", code: "order_cancelled" },
    { state: "in_progress", code: "payment_creation_in_progress" },
    { state: "unresolved", code: "payment_creation_unresolved" },
  ];
  for (const c of cases) {
    const admin = makeAdmin({
      authUserId: OWNER_ID,
      order: { id: ORDER_ID, user_id: OWNER_ID, total: 10, customer_name: "Buyer", customer_email: "b@example.test" },
      onRpc: (name) => (name === "checkout_claim_payment" ? { state: c.state } : null),
    });
    const res = await handleCreatePayment(makeReq({ order_id: ORDER_ID }, "jwt"), { admin });
    assertEquals(res.status, 409);
    const json = await res.json();
    assertExists(json.error.code);
    assertEquals(json.error.code, c.code);
  }
}));

Deno.test("HTTP 408 from myfatoorahRequest classifies as uncertain, returns 503 and records outcome_unknown", withEnv(DEFAULT_ENV, async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ IsSuccess: false, Message: "Request Timeout" }), { status: 408 });
  try {
    const recorded: Record<string, unknown>[] = [];
    const admin = makeAdmin({
      authUserId: OWNER_ID,
      order: { id: ORDER_ID, user_id: OWNER_ID, total: 10, customer_name: "Buyer", customer_email: "b@example.test" },
      onRpc: (name, body) => {
        if (name === "checkout_claim_payment") {
          return {
            state: "created",
            attempt_id: ATTEMPT_ID,
            idempotency_key: `mf:checkout:${ATTEMPT_ID}`,
            request_payload: { Order: { Amount: 10, Currency: "KWD", ExternalIdentifier: ORDER_ID } },
          };
        }
        if (name === "checkout_record_payment_error") {
          recorded.push(body);
          return { ok: true };
        }
        return null;
      },
    });
    const res = await handleCreatePayment(makeReq({ order_id: ORDER_ID }, "jwt"), {
      admin,
      providerRequest: myfatoorahRequest,
    });
    assertEquals(res.status, 503);
    assertEquals((await res.json()).error.code, "payment_gateway_unreachable");
    assertEquals(recorded.length, 1);
    assertEquals(recorded[0].p_error_class, "outcome_unknown");
  } finally {
    globalThis.fetch = originalFetch;
  }
}));

Deno.test("missing invoice/URL in provider answer records outcome_unknown exactly once", withEnv(DEFAULT_ENV, async () => {
  const recorded: Record<string, unknown>[] = [];
  const admin = makeAdmin({
    authUserId: OWNER_ID,
    order: { id: ORDER_ID, user_id: OWNER_ID, total: 10, customer_name: "Buyer", customer_email: "b@example.test" },
    onRpc: (name, body) => {
      if (name === "checkout_claim_payment") {
        return {
          state: "created",
          attempt_id: ATTEMPT_ID,
          idempotency_key: `mf:checkout:${ATTEMPT_ID}`,
          request_payload: { Order: { Amount: 10, Currency: "KWD", ExternalIdentifier: ORDER_ID } },
        };
      }
      if (name === "checkout_record_payment_error") {
        recorded.push(body);
        return { ok: true };
      }
      return null;
    },
  });
  const res = await handleCreatePayment(makeReq({ order_id: ORDER_ID }, "jwt"), {
    admin,
    providerRequest: async () => ({ IsSuccess: true, Message: "ok", Data: { InvoiceId: "inv-77" } }) as never,
  });
  assertEquals(res.status, 503);
  assertEquals((await res.json()).error.code, "payment_gateway_unreachable");
  assertEquals(recorded.length, 1);
  assertEquals(recorded[0].p_error_class, "outcome_unknown");
}));
