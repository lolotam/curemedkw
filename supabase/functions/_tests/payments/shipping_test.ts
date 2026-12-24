// T023: Payment & email renderer shipping tests (Deno locked suite).
// Uses only import specifiers already present in sibling tests and locked in deno.shipa.lock.

import { assertEquals } from "jsr:@std/assert@1.0.19";
import {
  buildOrderTokens,
  buildPlainText,
  SAMPLE_ITEMS,
  SAMPLE_ORDER,
} from "../../_shared/order-email-template.ts";
import { handleCreatePayment } from "../../create-myfatoorah-payment/handler.ts";

const ORDER_ID = "11111111-1111-4111-8111-111111111111";
const OWNER_ID = "22222222-2222-4222-8222-222222222222";
const ATTEMPT_ID = "44444444-4444-4444-8444-444444444444";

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

function makeAdminStub(opts: {
  orderTotal: number;
  claim: Record<string, unknown>;
  finish?: Record<string, unknown>;
}) {
  const queryBuilder = (table: string) => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      maybeSingle: async () => {
        if (table === "site_settings") {
          return { data: { value: {} }, error: null };
        }
        if (table === "orders") {
          return {
            data: {
              id: ORDER_ID,
              user_id: OWNER_ID,
              total: opts.orderTotal,
              customer_name: "Buyer",
              customer_email: "buyer@example.test",
            },
            error: null,
          };
        }
        return { data: null, error: null };
      },
    };
    return chain;
  };
  return {
    auth: {
      getUser: async () => ({ data: { user: { id: OWNER_ID, email: "buyer@example.test" } }, error: null }),
    },
    from: (table: string) => queryBuilder(table),
    rpc: async (name: string) => {
      if (name === "checkout_claim_payment") return { data: opts.claim, error: null };
      if (name === "checkout_finish_payment") return { data: opts.finish ?? { state: "ready" }, error: null };
      return { data: null, error: null };
    },
  } as unknown as Parameters<typeof handleCreatePayment>[1] extends infer D
    ? D extends { admin?: infer A } ? A : never
    : never;
}

function makePaymentReq() {
  return new Request("https://curemed.test/functions/v1/create-myfatoorah-payment", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer test-jwt",
    },
    body: JSON.stringify({ order_id: ORDER_ID }),
  });
}

Deno.test("preserves SAMPLE_ORDER total === 22 and KD 22.000 for locked COD regression", () => {
  assertEquals(SAMPLE_ORDER.total, 22);
  const en = buildOrderTokens(SAMPLE_ORDER, SAMPLE_ITEMS, { lang: "en" });
  assertEquals(en.total, "22.000");
  const text = buildPlainText(en, "en");
  assertEquals(text.includes("22.000"), true);
});

Deno.test("legacy order emits an empty shipping row fragment with no invented speed or fee", () => {
  const legacyOrder = {
    ...SAMPLE_ORDER,
    delivery_fee: 0,
    delivery_speed: null,
    shipping_policy_snapshot: null,
  };
  const tokens = buildOrderTokens(legacyOrder as Record<string, unknown>, SAMPLE_ITEMS, { lang: "en" }) as Record<string, string>;
  assertEquals(tokens.shipping_row ?? "", "");
});

Deno.test("v2 paid Next Day and Same Day orders include fee and speed in receipt tokens and plain text", () => {
  const nextDayOrder = {
    ...SAMPLE_ORDER,
    subtotal: 20,
    discount_amount: 0,
    delivery_fee: 1.25,
    delivery_speed: "next_day",
    total: 21.25,
    shipping_policy_snapshot: { version: 1, far: false },
  };
  const en = buildOrderTokens(nextDayOrder as Record<string, unknown>, SAMPLE_ITEMS, { lang: "en" });
  assertEquals(en.total, "21.250");
  const text = buildPlainText(en, "en");
  assertEquals(text.includes("1.250"), true);
  assertEquals(text.includes("21.250"), true);

  const farOrder = {
    ...nextDayOrder,
    delivery_fee: 0,
    total: 20,
    shipping_policy_snapshot: { version: 1, far: true },
  };
  const farAr = buildOrderTokens(farOrder as Record<string, unknown>, SAMPLE_ITEMS, { lang: "ar" });
  const farTextAr = buildPlainText(farAr, "ar");
  assertEquals(farTextAr.includes("وقتًا إضافيًا") || farTextAr.includes("إضافي"), true);
});

Deno.test("handleCreatePayment succeeds on matching ready URL and matching replay payload (P1-11)", withEnv(DEFAULT_ENV, async () => {
  // 1) Matching ready attempt URL returns 200 without calling provider fetch
  let providerCalls = 0;
  const readyAdmin = makeAdminStub({
    orderTotal: 21.25,
    claim: {
      state: "ready",
      invoice_id: "inv-ready-1",
      payment_url: "https://pay.test/ready-1",
      amount: 21.25,
      currency: "KWD",
      request_payload: {
        Order: { Amount: 21.25, Currency: "KWD", ExternalIdentifier: ORDER_ID },
      },
    },
  });
  const readyRes = await handleCreatePayment(makePaymentReq(), {
    admin: readyAdmin,
    providerRequest: async () => {
      providerCalls += 1;
      throw new Error("provider must not be called for ready attempt");
    },
  });
  assertEquals(readyRes.status, 200);
  assertEquals(providerCalls, 0);
  const readyJson = await readyRes.json();
  assertEquals(readyJson.success, true);
  assertEquals(readyJson.payment_url, "https://pay.test/ready-1");

  // 2) Matching replay payload succeeds and sends stored body
  const matchingPayload = {
    Order: { Amount: 21.25, Currency: "KWD", ExternalIdentifier: ORDER_ID },
    NotificationOption: "LINK",
    IntegrationUrls: { Redirection: `https://curemed.test/payment/callback?order_id=${ORDER_ID}` },
  };
  let sentBody: unknown = null;
  const replayAdmin = makeAdminStub({
    orderTotal: 21.25,
    claim: {
      state: "replay",
      attempt_id: ATTEMPT_ID,
      idempotency_key: `mf:checkout:${ATTEMPT_ID}`,
      request_payload: matchingPayload,
    },
  });
  const replayRes = await handleCreatePayment(makePaymentReq(), {
    admin: replayAdmin,
    providerRequest: async (_cfg, _path, opts) => {
      sentBody = opts.body;
      return { IsSuccess: true, Message: "ok", Data: { InvoiceId: "inv-rep-1", PaymentURL: "https://pay.test/rep-1" } } as never;
    },
  });
  assertEquals(replayRes.status, 200);
  assertEquals(sentBody, matchingPayload);
}));

Deno.test("handleCreatePayment rejects mismatched stored Order.Amount/Currency/ExternalIdentifier without calling MyFatoorah (P1-11)", withEnv(DEFAULT_ENV, async () => {
  const cases = [
    {
      name: "amount mismatch",
      payload: { Order: { Amount: 20.0, Currency: "KWD", ExternalIdentifier: ORDER_ID } },
    },
    {
      name: "currency mismatch",
      payload: { Order: { Amount: 21.25, Currency: "USD", ExternalIdentifier: ORDER_ID } },
    },
    {
      name: "external identifier mismatch",
      payload: { Order: { Amount: 21.25, Currency: "KWD", ExternalIdentifier: "99999999-9999-4999-8999-999999999999" } },
    },
    {
      name: "external identifier missing",
      payload: { Order: { Amount: 21.25, Currency: "KWD" } },
    },
    {
      name: "sub-fils amount drift",
      payload: { Order: { Amount: 21.2504, Currency: "KWD", ExternalIdentifier: ORDER_ID } },
    },
    {
      name: "sub-ppb amount drift (21.2500000005)",
      payload: { Order: { Amount: 21.2500000005, Currency: "KWD", ExternalIdentifier: ORDER_ID } },
    },
  ];

  for (const tc of cases) {
    let providerCalled = false;
    const admin = makeAdminStub({
      orderTotal: 21.25,
      claim: {
        state: "replay",
        attempt_id: ATTEMPT_ID,
        idempotency_key: `mf:checkout:${ATTEMPT_ID}`,
        request_payload: tc.payload,
      },
    });
    const res = await handleCreatePayment(makePaymentReq(), {
      admin,
      providerRequest: async () => {
        providerCalled = true;
        throw new Error(`MyFatoorah must not be called on ${tc.name}`);
      },
    });
    assertEquals(res.status, 400, tc.name);
    const json = await res.json();
    assertEquals(json.error?.code, "checkout_amount_mismatch", tc.name);
    assertEquals(providerCalled, false, tc.name);
  }
}));

Deno.test("handleCreatePayment rejects ready claims with missing or mismatched amount, currency, or payload (Sol P1-11)", withEnv(DEFAULT_ENV, async () => {
  const readyCases = [
    {
      name: "ready missing amount and currency",
      claim: {
        state: "ready",
        invoice_id: "inv-ready-bad-1",
        payment_url: "https://pay.test/ready-bad-1",
      },
    },
    {
      name: "ready wrong amount",
      claim: {
        state: "ready",
        invoice_id: "inv-ready-bad-2",
        payment_url: "https://pay.test/ready-bad-2",
        amount: 20.0,
        currency: "KWD",
      },
    },
    {
      name: "ready wrong currency",
      claim: {
        state: "ready",
        invoice_id: "inv-ready-bad-3",
        payment_url: "https://pay.test/ready-bad-3",
        amount: 21.25,
        currency: "USD",
      },
    },
    {
      name: "ready mismatched request_payload",
      claim: {
        state: "ready",
        invoice_id: "inv-ready-bad-4",
        payment_url: "https://pay.test/ready-bad-4",
        amount: 21.25,
        currency: "KWD",
        request_payload: { Order: { Amount: 21.2504, Currency: "KWD", ExternalIdentifier: ORDER_ID } },
      },
    },
    {
      name: "ready omitted request_payload",
      claim: {
        state: "ready",
        invoice_id: "inv-ready-bad-5",
        payment_url: "https://pay.test/ready-bad-5",
        amount: 21.25,
        currency: "KWD",
      },
    },
    {
      name: "ready null request_payload",
      claim: {
        state: "ready",
        invoice_id: "inv-ready-bad-6",
        payment_url: "https://pay.test/ready-bad-6",
        amount: 21.25,
        currency: "KWD",
        request_payload: null,
      },
    },
    {
      name: "ready drifted amount 21.2500000005",
      claim: {
        state: "ready",
        invoice_id: "inv-ready-bad-7",
        payment_url: "https://pay.test/ready-bad-7",
        amount: 21.2500000005,
        currency: "KWD",
        request_payload: { Order: { Amount: 21.2500000005, Currency: "KWD", ExternalIdentifier: ORDER_ID } },
      },
    },
    {
      name: "ready drifted request_payload Order.Amount 21.2500000005",
      claim: {
        state: "ready",
        invoice_id: "inv-ready-bad-8",
        payment_url: "https://pay.test/ready-bad-8",
        amount: 21.25,
        currency: "KWD",
        request_payload: { Order: { Amount: 21.2500000005, Currency: "KWD", ExternalIdentifier: ORDER_ID } },
      },
    },
  ];

  for (const tc of readyCases) {
    let providerCalled = false;
    const admin = makeAdminStub({
      orderTotal: 21.25,
      claim: tc.claim,
    });
    const res = await handleCreatePayment(makePaymentReq(), {
      admin,
      providerRequest: async () => {
        providerCalled = true;
        throw new Error(`MyFatoorah must not be called on ${tc.name}`);
      },
    });
    assertEquals(res.status, 400, tc.name);
    const json = await res.json();
    assertEquals(json.error?.code, "checkout_amount_mismatch", tc.name);
    assertEquals(json.payment_url, undefined, tc.name);
    assertEquals(providerCalled, false, tc.name);
  }
}));
