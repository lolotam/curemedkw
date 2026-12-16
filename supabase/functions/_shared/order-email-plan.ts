// Pure decision logic for send-order-email: which emails go to whom.
//
// Kept apart from the function entrypoint so it can be tested without loading
// Deno.serve, the SMTP client or the database. Dependency-free by design.
import type { EmailAudience, EmailLang, TemplateKey } from "./order-email-template.ts";

export interface OrderEmailSettings {
  enabled?: boolean;
  smtp_host?: string;
  smtp_port?: number | string;
  smtp_secure?: boolean;
  smtp_user?: string;
  smtp_pass?: string;
  from_email?: string;
  from_name?: string;
  reply_to?: string;
  storefront_url?: string;
  /** Legacy single recipient — still honoured when admin_emails is empty. */
  to?: string;
  /** Legacy carbon copies — still honoured when admin_emails is empty. */
  cc?: string[];
  admin_emails?: string[];
  notify_customer?: boolean;
  notify_admins?: boolean;
  customer_language?: EmailLang;
  admin_language?: EmailLang;
  subjects?: Partial<Record<TemplateKey, string>>;
  templates?: Partial<Record<TemplateKey, string>>;
}

export interface LegResult {
  audience: EmailAudience;
  lang: EmailLang;
  to: string;
  cc: string[];
  status: "sent" | "failed" | "skipped";
  error: string | null;
  reason?: string;
}

/** One email to actually send: an audience, a language and an envelope. */
export interface Leg {
  audience: EmailAudience;
  lang: EmailLang;
  to: string[];
  cc: string[];
}

interface PlanLegsInput {
  cfg: OrderEmailSettings;
  mode: "order" | "test";
  audience: "customer" | "admin" | "both";
  langOverride?: EmailLang;
  testTo?: string;
  customerEmail: string;
}

function cleanEmails(values: unknown[]): string[] {
  const seen = new Set<string>();
  for (const raw of values) {
    const value = String(raw ?? "").trim().toLowerCase();
    if (value.includes("@")) seen.add(value);
  }
  return [...seen];
}

/** admin_emails is canonical; fall back to the legacy to/cc pair. */
function resolveAdminEmails(cfg: OrderEmailSettings): string[] {
  if (Array.isArray(cfg.admin_emails) && cfg.admin_emails.length > 0) {
    return cleanEmails(cfg.admin_emails);
  }
  return cleanEmails([cfg.to ?? "", ...(Array.isArray(cfg.cc) ? cfg.cc : [])]);
}

/**
 * Decide which emails to actually send. Everything not sent is returned as a
 * `skipped` result with a reason, so the caller can always explain itself.
 *
 * Every requested audience yields exactly one entry, in `legs` or `skipped`.
 */
export function planLegs(input: PlanLegsInput): { legs: Leg[]; skipped: LegResult[] } {
  const { cfg, mode, audience, langOverride, testTo, customerEmail } = input;
  const legs: Leg[] = [];
  const skipped: LegResult[] = [];
  const skip = (a: EmailAudience, lang: EmailLang, reason: string) =>
    skipped.push({ audience: a, lang, to: "", cc: [], status: "skipped", error: null, reason });

  if (audience === "customer" || audience === "both") {
    const lang = langOverride ?? cfg.customer_language ?? "ar";
    // In test mode the customer leg is redirected to testTo and skipped
    // entirely without one — a test must never reach a real customer.
    const recipient = mode === "test" ? String(testTo ?? "").trim() : customerEmail;
    if (cfg.notify_customer === false) skip("customer", lang, "notify_customer_disabled");
    else if (!recipient.includes("@")) {
      skip("customer", lang, mode === "test" ? "test_to_required" : "no_customer_email");
    } else legs.push({ audience: "customer", lang, to: [recipient], cc: [] });
  }

  if (audience === "admin" || audience === "both") {
    const lang = langOverride ?? cfg.admin_language ?? "en";
    let recipients = mode === "test" && testTo ? cleanEmails([testTo]) : resolveAdminEmails(cfg);
    // A real order must not mail the customer twice. Only when their leg is
    // really going out — otherwise an admin who shares the address keeps it.
    // Test mode is exempt: both legs deliberately share `testTo`.
    const customerRecipient = mode === "order" ? legs[0]?.to[0].trim().toLowerCase() : undefined;
    const removedCustomer = customerRecipient !== undefined && recipients.includes(customerRecipient);
    if (removedCustomer) recipients = recipients.filter((email) => email !== customerRecipient);

    if (cfg.notify_admins === false) skip("admin", lang, "notify_admins_disabled");
    else if (recipients.length === 0) {
      skip("admin", lang, removedCustomer ? "admin_recipient_is_customer" : "no_admin_recipient");
    } else legs.push({ audience: "admin", lang, to: [recipients[0]], cc: recipients.slice(1) });
  }

  return { legs, skipped };
}
