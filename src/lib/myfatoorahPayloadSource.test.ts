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

  it("webhook and callback use composite event_reference with ignoreDuplicates: true", () => {
    const webhookSrc = readFileSync(
      join(process.cwd(), "supabase/functions/myfatoorah-webhook/index.ts"),
      "utf8",
    );
    const callbackSrc = readFileSync(
      join(process.cwd(), "supabase/functions/verify-myfatoorah-payment/index.ts"),
      "utf8",
    );

    expect(webhookSrc).toContain('webhook:${eventInfo.Reference}:${d.paymentId ?? ""}:${providerStatus}');
    expect(webhookSrc).toContain("ignoreDuplicates: true");
    expect(webhookSrc).toContain("receipt !== null && receipt?.handled !== false");

    expect(callbackSrc).toContain("callback:${payment_id}:${result.mapped.providerStatus}");
    expect(callbackSrc).toContain("ignoreDuplicates: true");
    expect(callbackSrc).toContain("const finalStatus = result.paymentStatus;");
  });
});
