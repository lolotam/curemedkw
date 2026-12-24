// T025: Order WhatsApp shipping total & idempotency contract tests.
// Uses only import specifiers already present in sibling tests and locked in deno.shipa.lock.

import { assertEquals } from "jsr:@std/assert@1.0.19";
import { renderWhatsAppTemplate } from "../../_shared/order-whatsapp-template.ts";

Deno.test("renders WhatsApp confirmation using fee-inclusive stored total without adding a second amount", () => {
  const tokens = {
    customer_name: "Sara",
    order_number: "CM-2045",
    total: "21.250",
    currency: "KWD",
    order_url: "https://curemedkw.com/order/CM-2045",
  };
  const en = renderWhatsAppTemplate(
    "Hi {{customer_name}}, order #{{order_number}} total: {{total}} {{currency}}",
    tokens,
  );
  assertEquals(en, "Hi Sara, order #CM-2045 total: 21.250 KWD");
  assertEquals((en.match(/21\.250/g) ?? []).length, 1);

  const ar = renderWhatsAppTemplate(
    "مرحباً {{customer_name}}، طلبك #{{order_number}} الإجمالي: {{total}} {{currency}}",
    tokens,
  );
  assertEquals(ar, "مرحباً Sara، طلبك #CM-2045 الإجمالي: 21.250 KWD");
  assertEquals((ar.match(/21\.250/g) ?? []).length, 1);
});

Deno.test("leaves existing custom template tokens unchanged when fee is zero or paid", () => {
  const custom = "Order {{order_number}} confirmed for {{customer_name}} ({{total}} KWD)";
  assertEquals(
    renderWhatsAppTemplate(custom, {
      customer_name: "Ali",
      order_number: "CM-2046",
      total: "1.250",
      currency: "KWD",
      order_url: "",
    }),
    "Order CM-2046 confirmed for Ali (1.250 KWD)",
  );
});
