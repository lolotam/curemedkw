import { assertEquals } from "jsr:@std/assert@1.0.19";
import { createClient } from "npm:@supabase/supabase-js@2";
import { applyPaymentToOrder } from "../../_shared/apply-payment.ts";
import { readPaymentExpiryMinutes, paymentExpiryUtc } from "../../_shared/myfatoorah.ts";

const ORDER_ID = "87000000-0000-4000-8000-000000000001";
const RAW_PAID = {
  Invoice: { Id: "inv-1", ExternalIdentifier: ORDER_ID, Status: "PAID" },
  Transaction: { PaymentId: "pay-1", Status: "SUCCESS" },
  Amount: { BaseCurrency: "KWD", ValueInBaseCurrency: "10.000" },
};

function makeAdmin(paymentStatus: string) {
  return createClient("https://fixture.supabase.test", "fixture-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input) => {
        const path = new URL(String(input)).pathname;
        if (path.endsWith("wa_find_canonical_payment_attempt")) {
          return Response.json({ state: "found", attempt_id: ORDER_ID, order_id: ORDER_ID });
        }
        if (path.endsWith("wa_record_provider_payment_outcome")) {
          return Response.json({
            outcome_id: ORDER_ID,
            owner_snapshot: {},
            changed: false,
            payment_status: paymentStatus,
            order_status: "confirmed",
            verification_pending: false,
          });
        }
        if (path.endsWith("oc_claim")) return Response.json(null);
        return Response.json(null);
      },
    },
  });
}

Deno.test("applyPaymentToOrder returns actual paymentStatus from payment owner (not hardcoded paid)", async () => {
  for (const status of ["paid", "refunded", "partially_refunded"]) {
    const res = await applyPaymentToOrder(
      makeAdmin(status),
      { id: ORDER_ID, payment_status: status },
      RAW_PAID,
    );
    assertEquals(res.paymentStatus, status);
  }
});

Deno.test("readPaymentExpiryMinutes and paymentExpiryUtc validate bounds and format UTC", () => {
  const origGet = Deno.env.get;
  try {
    Deno.env.get = () => "";
    assertEquals(readPaymentExpiryMinutes(), null);

    Deno.env.get = () => "30";
    assertEquals(readPaymentExpiryMinutes(), 30);

    assertEquals(
      paymentExpiryUtc(30, new Date("2026-12-22T16:00:00.123Z")),
      "2026-12-22T16:30:00Z",
    );
  } finally {
    Deno.env.get = origGet;
  }
});
