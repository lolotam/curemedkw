import { assertEquals } from "jsr:@std/assert@1.0.19";
import { createClient } from "npm:@supabase/supabase-js@2";
import { dispatchOrderNotifications } from "../../_shared/apply-payment.ts";
import { drainOrderConfirmations } from "../../_shared/confirmed-order.ts";

const orderId = "8b000000-0000-4000-8000-000000000001";
const receipt = { order_id: orderId, order_number: "CM-7", customer_name: "Sara", phone: "96550000001",
  legacy_customer: false, legacy_admins: ["96550000002"], total: "12.500", storefront: "https://shop.example.test" };

function confirmedOrder(claim: typeof receipt | null, options: { rejectEmail?: boolean; loseClaim?: boolean } = {}) {
  const events: string[] = [];
  const results: unknown[] = [];
  let pending = claim;
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const path = new URL(request.url).pathname;
    const body = await request.json();
    if (path.endsWith("/rpc/oc_claim")) {
      const job = pending;
      pending = null;
      if (options.loseClaim) return new Response("lost", { status: 503 });
      return Response.json(job);
    }
    if (path.endsWith("/rpc/oc_finish")) {
      results.push(body);
      return Response.json(true);
    }
    if (path.endsWith("/send-order-email")) {
      events.push("email:" + body.audience);
      if (options.rejectEmail) return new Response("unauthorized", { status: 401 });
      return Response.json({ success: true, results: [{ audience: "admin", status: "failed" },
        { audience: "customer", status: "sent" }] });
    }
    if (path.endsWith("/send-whatsapp")) {
      events.push(body.event + ":" + body.to.join(","));
      return Response.json({ ok: true });
    }
    throw new Error("Unexpected call " + path);
  };
  const admin = createClient("https://fixture.supabase.test", "fixture-service-key", {
    auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: fetchImpl as typeof fetch } });
  return { admin, events, results };
}

Deno.test("customer Evolution route and overlapping callbacks preserve only distinct Postora admins", async () => {
  const test = confirmedOrder(receipt);
  await Promise.all([dispatchOrderNotifications(test.admin, orderId), dispatchOrderNotifications(test.admin, orderId)]);
  assertEquals(test.events.sort(), ["admin.new_order:96550000002", "email:both"]);
  assertEquals(test.results, [{ p_order_id: orderId, p_customer: "sent", p_admin: "failed" }]);
});

Deno.test("only explicit legacy customer ownership permits a Postora fallback, independent of email failure", async () => {
  const test = confirmedOrder({ ...receipt, legacy_customer: true, legacy_admins: [] }, { rejectEmail: true });
  await dispatchOrderNotifications(test.admin, orderId);
  assertEquals(test.events.sort(), ["email:both", "order.paid:96550000001"]);
  assertEquals(test.results, [{ p_order_id: orderId, p_customer: "uncertain", p_admin: "uncertain" }]);
});

Deno.test("no event or a lost claim response never enables Postora or replays an earlier payment", async () => {
  for (const test of [confirmedOrder(null), confirmedOrder(receipt, { loseClaim: true })]) {
    await dispatchOrderNotifications(test.admin, orderId);
    assertEquals(test.events, []);
  }
});

Deno.test("cron alone delivers a confirmed COD email once, without the online paid Postora message", async () => {
  const test = confirmedOrder({ ...receipt, legacy_admins: [] });
  await drainOrderConfirmations(test.admin, () => false);
  assertEquals(test.events, []);
  await drainOrderConfirmations(test.admin, () => true);
  await drainOrderConfirmations(test.admin, () => true);
  assertEquals(test.events, ["email:both"]);
  assertEquals(test.results, [{ p_order_id: orderId, p_customer: "sent", p_admin: "failed" }]);
});
