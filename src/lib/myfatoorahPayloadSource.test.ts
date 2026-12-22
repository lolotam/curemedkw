import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("create-myfatoorah-payment deployed payload", () => {
  const indexSource = readFileSync(
    join(process.cwd(), "supabase/functions/create-myfatoorah-payment/index.ts"),
    "utf8",
  );
  const handlerSource = readFileSync(
    join(process.cwd(), "supabase/functions/create-myfatoorah-payment/handler.ts"),
    "utf8",
  );

  it.each([
    { file: "index.ts", source: indexSource },
    { file: "handler.ts", source: handlerSource },
  ])("$file does not send Customer.Mobile to MyFatoorah v3 payments", ({ source }) => {
    expect(source).not.toContain("Customer.Mobile");
    expect(source).not.toContain("customer.Mobile");
    expect(source).not.toContain("customer.mobile");
    expect(source).not.toMatch(/Mobile\s*:/);
  });

  it("handler.ts builds a hosted multi-method invoice without setting PaymentMethod in the payload", () => {
    expect(handlerSource).toContain('NotificationOption: "LINK"');
    expect(handlerSource).not.toMatch(/requestBody\s*\.\s*PaymentMethod\s*=/);
    expect(handlerSource).not.toMatch(/PaymentMethod\s*:/);
  });

  it("webhook and callback insert payment_events with composite event_reference and tolerate 23505 (no upsert)", () => {
    const webhookSrc = readFileSync(
      join(process.cwd(), "supabase/functions/myfatoorah-webhook/index.ts"),
      "utf8",
    );
    const callbackSrc = readFileSync(
      join(process.cwd(), "supabase/functions/verify-myfatoorah-payment/index.ts"),
      "utf8",
    );

    expect(webhookSrc).toContain('webhook:${eventInfo.Reference}:${d.paymentId ?? ""}:${providerStatus}');
    expect(webhookSrc).toContain('from("payment_events").insert(');
    expect(webhookSrc).toContain('eventError.code !== "23505"');
    expect(webhookSrc).not.toContain(".upsert(");
    expect(webhookSrc).not.toContain("ignoreDuplicates");
    expect(webhookSrc).toContain("receipt !== null && receipt?.handled !== false");

    expect(callbackSrc).toContain("callback:${payment_id}:${result.mapped.providerStatus}");
    expect(callbackSrc).toContain('from("payment_events").insert(');
    expect(callbackSrc).toContain('eventError.code !== "23505"');
    expect(callbackSrc).not.toContain(".upsert(");
    expect(callbackSrc).not.toContain("ignoreDuplicates");
    expect(callbackSrc).toContain("const finalStatus = result.paymentStatus;");
  });
});
