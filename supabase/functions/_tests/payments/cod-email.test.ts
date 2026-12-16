import { assert, assertEquals, assertFalse, assertStringIncludes } from "jsr:@std/assert@1.0.19";
import { planLegs, type OrderEmailSettings } from "../../_shared/order-email-plan.ts";
import {
  buildOrderTokens,
  buildPlainText,
  COD_SUBJECTS,
  COD_TEMPLATES,
  DEFAULT_SUBJECTS,
  DEFAULT_TEMPLATES,
  isCodOrder,
  renderTemplate,
  resolveEmailTemplates,
  SAMPLE_ITEMS,
  SAMPLE_ORDER,
  TEMPLATE_KEYS,
  type TemplateKey,
} from "../../_shared/order-email-template.ts";

const codOrder = { ...SAMPLE_ORDER, payment_method: "cod", payment_online_method: null };
const paidOrder = SAMPLE_ORDER;
const customer = "sara@example.com";
const base = { mode: "order" as const, audience: "both" as const, customerEmail: customer };

const plan = (cfg: OrderEmailSettings, over: Partial<Parameters<typeof planLegs>[0]> = {}) =>
  planLegs({ cfg, ...base, ...over });
const reasons = (p: ReturnType<typeof planLegs>) =>
  Object.fromEntries(p.skipped.map((s) => [s.audience, s.reason]));
const legFor = (p: ReturnType<typeof planLegs>, a: "customer" | "admin") =>
  p.legs.find((l) => l.audience === a);

// --- audiences and settings --------------------------------------------------

Deno.test("both audiences enabled: one customer leg, one admin leg, nothing skipped", () => {
  const p = plan({ admin_emails: ["owner@curemed.test", "ops@curemed.test"] });
  assertEquals(p.legs.map((l) => l.audience), ["customer", "admin"]);
  assertEquals(legFor(p, "customer")?.to, [customer]);
  assertEquals(legFor(p, "customer")?.cc, []);
  assertEquals(legFor(p, "admin")?.to, ["owner@curemed.test"]);
  assertEquals(legFor(p, "admin")?.cc, ["ops@curemed.test"]);
  assertEquals(p.skipped, []);
});

Deno.test("notify_customer=false skips only the customer leg with its reason", () => {
  const p = plan({ notify_customer: false, admin_emails: ["owner@curemed.test"] });
  assertEquals(p.legs.map((l) => l.audience), ["admin"]);
  assertEquals(reasons(p), { customer: "notify_customer_disabled" });
});

Deno.test("notify_admins=false skips only the admin leg with its reason", () => {
  const p = plan({ notify_admins: false, admin_emails: ["owner@curemed.test"] });
  assertEquals(p.legs.map((l) => l.audience), ["customer"]);
  assertEquals(reasons(p), { admin: "notify_admins_disabled" });
});

Deno.test("both notify flags off: no legs, one skipped result per audience", () => {
  const p = plan({ notify_customer: false, notify_admins: false, admin_emails: ["owner@curemed.test"] });
  assertEquals(p.legs, []);
  assertEquals(reasons(p), { customer: "notify_customer_disabled", admin: "notify_admins_disabled" });
});

Deno.test("an order without a customer email skips the customer leg, admins still notified", () => {
  const p = plan({ admin_emails: ["owner@curemed.test"] }, { customerEmail: "" });
  assertEquals(p.legs.map((l) => l.audience), ["admin"]);
  assertEquals(reasons(p), { customer: "no_customer_email" });
});

Deno.test("an unconfigured admin list skips the admin leg", () => {
  const p = plan({});
  assertEquals(p.legs.map((l) => l.audience), ["customer"]);
  assertEquals(reasons(p), { admin: "no_admin_recipient" });
});

Deno.test("legacy to/cc still feeds the admin leg when admin_emails is empty", () => {
  const p = plan({ admin_emails: [], to: "Legacy@Curemed.test", cc: ["second@curemed.test"] });
  assertEquals(legFor(p, "admin")?.to, ["legacy@curemed.test"]);
  assertEquals(legFor(p, "admin")?.cc, ["second@curemed.test"]);
});

Deno.test("languages come from the per-audience settings, a request override wins", () => {
  const cfg: OrderEmailSettings = { customer_language: "ar", admin_language: "ar", admin_emails: ["owner@curemed.test"] };
  assertEquals(plan(cfg).legs.map((l) => l.lang), ["ar", "ar"]);
  assertEquals(plan({ admin_emails: ["owner@curemed.test"] }).legs.map((l) => l.lang), ["ar", "en"]);
  assertEquals(plan(cfg, { langOverride: "en" }).legs.map((l) => l.lang), ["en", "en"]);
});

Deno.test("a single audience request plans only that audience", () => {
  const cfg = { admin_emails: ["owner@curemed.test"] };
  assertEquals(plan(cfg, { audience: "customer" }).legs.map((l) => l.audience), ["customer"]);
  assertEquals(plan(cfg, { audience: "admin" }).legs.map((l) => l.audience), ["admin"]);
});

// --- no duplicate to the customer -------------------------------------------

Deno.test("customer listed as admin To: dropped, next admin is promoted to To", () => {
  const p = plan({ admin_emails: [customer, "ops@curemed.test", "owner@curemed.test"] });
  assertEquals(legFor(p, "customer")?.to, [customer]);
  assertEquals(legFor(p, "admin")?.to, ["ops@curemed.test"]);
  assertEquals(legFor(p, "admin")?.cc, ["owner@curemed.test"]);
});

Deno.test("customer listed as admin Cc: dropped from Cc", () => {
  const p = plan({ admin_emails: ["owner@curemed.test", customer.toUpperCase(), "ops@curemed.test"] });
  assertEquals(legFor(p, "admin")?.to, ["owner@curemed.test"]);
  assertEquals(legFor(p, "admin")?.cc, ["ops@curemed.test"]);
});

Deno.test("customer is the only admin: admin leg skipped with its own reason, customer still sent", () => {
  const p = plan({ admin_emails: [customer] });
  assertEquals(p.legs.map((l) => l.audience), ["customer"]);
  assertEquals(reasons(p), { admin: "admin_recipient_is_customer" });
});

Deno.test("the customer address is never in any order-mode envelope twice", () => {
  const p = plan({ admin_emails: ["owner@curemed.test", customer] });
  const everyone = p.legs.flatMap((l) => [...l.to, ...l.cc]);
  assertEquals(everyone.filter((e) => e === customer).length, 1);
});

Deno.test("customer leg disabled: an admin entry equal to the customer address is kept", () => {
  const p = plan({ notify_customer: false, admin_emails: [customer, "owner@curemed.test"] });
  assertEquals(legFor(p, "admin")?.to, [customer]);
  assertEquals(legFor(p, "admin")?.cc, ["owner@curemed.test"]);
});

Deno.test("customer without an email: admin list is untouched", () => {
  const p = plan({ admin_emails: ["owner@curemed.test"] }, { customerEmail: "" });
  assertEquals(legFor(p, "admin")?.to, ["owner@curemed.test"]);
});

Deno.test("admin-only request never strips the customer address", () => {
  const p = plan({ admin_emails: [customer, "owner@curemed.test"] }, { audience: "admin" });
  assertEquals(legFor(p, "admin")?.to, [customer]);
});

// --- test mode stays intact --------------------------------------------------

Deno.test("test mode: both legs go to test_to, even when the order's customer is test_to", () => {
  const p = plan(
    { admin_emails: ["owner@curemed.test"] },
    { mode: "test", testTo: customer, customerEmail: "real.customer@example.com" },
  );
  assertEquals(p.legs.map((l) => [l.audience, l.to, l.cc]), [
    ["customer", [customer], []],
    ["admin", [customer], []],
  ]);
  assertEquals(p.skipped, []);
});

Deno.test("test mode without test_to never reaches the real customer", () => {
  const p = plan({ admin_emails: ["owner@curemed.test"] }, { mode: "test", customerEmail: "real@example.com" });
  assertEquals(reasons(p).customer, "test_to_required");
  assertEquals(legFor(p, "customer"), undefined);
  assertEquals(legFor(p, "admin")?.to, ["owner@curemed.test"]);
});

// --- COD detection -----------------------------------------------------------

Deno.test("only payment_method cod is cash on delivery", () => {
  assert(isCodOrder({ payment_method: "cod" }));
  assert(isCodOrder({ payment_method: " COD " }));
  assertFalse(isCodOrder({ payment_method: "pay_by_link" }));
  assertFalse(isCodOrder({ payment_method: null }));
  assertFalse(isCodOrder({}));
});

// --- COD content -------------------------------------------------------------

const PAID_WORDING = [/paid/i, /received your payment/i, /payment confirmation/i, /مدفوع/, /دفعتك/, /تأكيد الدفع/];

Deno.test("COD defaults cover every template key", () => {
  for (const key of TEMPLATE_KEYS) {
    assert(COD_SUBJECTS[key].length > 0, `subject ${key}`);
    assert(COD_TEMPLATES[key].length > 0, `template ${key}`);
  }
});

Deno.test("COD subjects and HTML render fully and never claim the order is paid", () => {
  for (const key of TEMPLATE_KEYS) {
    const lang = key.endsWith("_ar") ? "ar" : "en";
    const tokens = buildOrderTokens(codOrder, SAMPLE_ITEMS, { lang });
    const subject = renderTemplate(COD_SUBJECTS[key], tokens);
    const html = renderTemplate(COD_TEMPLATES[key], tokens);
    assertFalse(/\{\{\w+\}\}/.test(subject + html), `unreplaced placeholder in ${key}`);
    for (const re of PAID_WORDING) {
      assertFalse(re.test(subject), `${key} subject matches ${re}`);
      assertFalse(re.test(html), `${key} html matches ${re}`);
    }
  }
});

Deno.test("COD subjects and HTML say cash on delivery in the right language and direction", () => {
  for (const key of TEMPLATE_KEYS) {
    const isAr = key.endsWith("_ar");
    const tokens = buildOrderTokens(codOrder, SAMPLE_ITEMS, { lang: isAr ? "ar" : "en" });
    const subject = renderTemplate(COD_SUBJECTS[key], tokens);
    const html = renderTemplate(COD_TEMPLATES[key], tokens);
    const marker = isAr ? "الدفع عند الاستلام" : "ash on delivery";
    assertStringIncludes(subject, marker);
    assertStringIncludes(html, marker);
    assertStringIncludes(html, isAr ? 'dir="rtl"' : 'dir="ltr"');
    assertStringIncludes(subject, "CM-10432");
  }
});

Deno.test("COD admin emails state the amount to collect", () => {
  for (const key of ["admin_en", "admin_ar"] as TemplateKey[]) {
    const tokens = buildOrderTokens(codOrder, SAMPLE_ITEMS, { lang: key.endsWith("_ar") ? "ar" : "en" });
    assertStringIncludes(renderTemplate(COD_TEMPLATES[key], tokens), "KD 22.000");
  }
});

Deno.test("a COD order's payment token is a localized label, never the raw enum", () => {
  assertEquals(buildOrderTokens(codOrder, [], { lang: "en" }).payment_method, "Cash on delivery");
  assertEquals(buildOrderTokens(codOrder, [], { lang: "ar" }).payment_method, "الدفع عند الاستلام");
  assertEquals(buildOrderTokens(paidOrder, [], { lang: "en" }).payment_method, "KNET");
});

Deno.test("COD plain text says cash on delivery; paid plain text is unchanged", () => {
  const cod = buildPlainText(buildOrderTokens(codOrder, SAMPLE_ITEMS, { lang: "en" }), "en", { cod: true });
  assertStringIncludes(cod, "Cash on delivery");
  assertFalse(/paid/i.test(cod));
  const codAr = buildPlainText(buildOrderTokens(codOrder, SAMPLE_ITEMS, { lang: "ar" }), "ar", { cod: true });
  assertStringIncludes(codAr, "الدفع عند الاستلام");
  const paidTokens = buildOrderTokens(paidOrder, SAMPLE_ITEMS, { lang: "en" });
  assertEquals(buildPlainText(paidTokens, "en"), buildPlainText(paidTokens, "en", { cod: false }));
  assertFalse(buildPlainText(paidTokens, "en").includes("Cash on delivery"));
});

// --- template selection ------------------------------------------------------

const savedPaidOverrides = {
  subjects: { customer_en: "Payment received for #{{order_number}}", admin_en: "PAID order {{order_number}}" },
  templates: { customer_en: "<p>We received your payment</p>", admin_en: "<p>Order paid</p>" },
};

Deno.test("a COD order ignores saved paid-wording overrides", () => {
  for (const key of TEMPLATE_KEYS) {
    const wording = key.endsWith("_ar") ? "تم استلام دفعتك" : "Payment received";
    const picked = resolveEmailTemplates(key, codOrder, {
      subjects: { [key]: wording },
      templates: { [key]: `<p>${wording}</p>` },
    });
    assertEquals(picked.subject, COD_SUBJECTS[key]);
    assertEquals(picked.html, COD_TEMPLATES[key]);
  }
});

Deno.test("a paid order still honours saved overrides, key by key", () => {
  const picked = resolveEmailTemplates("customer_en", paidOrder, savedPaidOverrides);
  assertEquals(picked.subject, savedPaidOverrides.subjects.customer_en);
  assertEquals(picked.html, savedPaidOverrides.templates.customer_en);
  const unsaved = resolveEmailTemplates("customer_ar", paidOrder, savedPaidOverrides);
  assertEquals(unsaved.subject, DEFAULT_SUBJECTS.customer_ar);
  assertEquals(unsaved.html, DEFAULT_TEMPLATES.customer_ar);
});

Deno.test("a paid order without overrides renders the unchanged defaults", () => {
  for (const key of TEMPLATE_KEYS) {
    const picked = resolveEmailTemplates(key, paidOrder, {});
    assertEquals(picked.subject, DEFAULT_SUBJECTS[key]);
    assertEquals(picked.html, DEFAULT_TEMPLATES[key]);
  }
});

Deno.test("blank saved overrides fall back to defaults, as before", () => {
  const picked = resolveEmailTemplates("admin_en", paidOrder, { subjects: { admin_en: "" }, templates: { admin_en: "" } });
  assertEquals(picked.subject, DEFAULT_SUBJECTS.admin_en);
  assertEquals(picked.html, DEFAULT_TEMPLATES.admin_en);
});

Deno.test("paid default wording is untouched (guards the existing admin preview)", () => {
  assertStringIncludes(DEFAULT_SUBJECTS.admin_en, "New paid order");
  assertStringIncludes(DEFAULT_TEMPLATES.customer_en, "received your payment");
});
