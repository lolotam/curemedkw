// Select the captured inbox route before consulting legacy SMTP (denomailer).
//
// Public endpoint (verify_jwt = false) — gated server-side via site_settings
// ("order_email"), which is admin-RLS protected and editable from
// /admin/order-email. SMTP credentials live in the database so they can be
// rotated without a deploy; ORDER_EMAIL_SMTP_* env vars act as a fallback.
//
// Legacy SMTP has two independent legs per order. In inbox mode only the
// customer is emailed, with the order itself visible to admins in the app.
//   customer -> the address on the order, never cc'd (that would disclose
//               internal admin addresses to the customer)
//   admin    -> settings.admin_emails, first as To and the rest as Cc
//
// The confirmed-order dispatcher invokes this once for both audiences and
// records per-leg outcomes from `results`. A partial failure still responds
// 200 so the dispatcher can record each outcome.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { z } from "npm:zod@3";
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";
import { handleOptions, jsonError, jsonResponse } from "../_shared/cors.ts";
import { adminCallerId, secretsMatch } from "../_shared/caller-auth.ts";
import { mailStorage } from "../_shared/order-mail-delivery.ts";
import { mailProvider } from "../_shared/order-mail-providers.ts";
import { inboxConfirmation } from "./inbox.ts";
import {
  buildOrderTokens,
  buildPlainText,
  isCodOrder,
  renderTemplate,
  resolveEmailTemplates,
  SAMPLE_ITEMS,
  SAMPLE_ORDER,
  type OrderItemLike,
  type OrderLike,
  type TemplateKey,
} from "../_shared/order-email-template.ts";
import {
  planLegs,
  type Leg,
  type LegResult,
  type OrderEmailSettings,
} from "../_shared/order-email-plan.ts";

const BodySchema = z.object({
  mode: z.enum(["order", "test"]).default("order"),
  request_id: z.string().uuid().optional(),
  order_id: z.string().uuid().optional(),
  audience: z.enum(["customer", "admin", "both"]).default("both"),
  lang: z.enum(["ar", "en"]).optional(),
  test_to: z.string().email().optional(),
});

interface SmtpConfig {
  host: string;
  user: string;
  pass: string;
  port: number;
  /** True only when the port expects TLS from the first byte (implicit TLS). */
  implicitTls: boolean;
  fromEmail: string;
  /** Doubles as the From display name and the {{store_name}} token. */
  storeName: string;
  replyTo?: string;
}

interface OrderContext {
  order: OrderLike;
  items: OrderItemLike[];
}

interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

Deno.serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  if (req.method !== "POST") {
    console.error("send-order-email: method_not_allowed");
    return jsonError(req, "method_not_allowed", "Method not allowed.", 405);
  }

  try {
    const parsed = BodySchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      console.error("send-order-email: invalid_request_body");
      return jsonError(req, "invalid_request_body", "Invalid request body.", 400);
    }
    const { mode, order_id, audience, lang: langOverride, test_to } = parsed.data;

    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { persistSession: false } },
    );

    // verify_jwt = false so the payment path can invoke this. Without a caller
    // check, anyone could render a real order — customer name, address, phone —
    // to an address of their choosing via mode:"test" + test_to.
    const dispatcher = secretsMatch(req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "").trim() ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
    const actor = dispatcher ? null : await adminCallerId(req, admin);
    if (!dispatcher && !actor) {
      console.error("send-order-email: untrusted_caller_rejected");
      return jsonError(req, "unauthorized", "Unauthorized.", 401);
    }

    const { data: settingRow, error: settingsError } = await admin
      .from("site_settings")
      .select("value")
      .eq("key", "order_email")
      .maybeSingle();
    if (settingsError) {
      console.error("send-order-email: settings_unavailable");
      return jsonError(req, "settings_unavailable", "Order email settings are unavailable.", 500);
    }
    const cfg = (settingRow?.value as OrderEmailSettings) ?? {};

    if (cfg.enabled === false) {
      return jsonResponse(req, { success: true, skipped: true, reason: "disabled" });
    }

    const rpc = mailStorage(admin);
    const route = await rpc("omi_route", { p_order_id: order_id ?? null });
    if (route === "paused") return jsonResponse(req, { success: true, skipped: true, reason: "inbox_paused" });
    if (route !== "legacy" && route !== "inbox") throw new Error("unknown_order_email_route");
    if (route === "legacy" && parsed.data.request_id) {
      // A stale inbox sample must never cross back to legacy SMTP after rollback.
      return jsonError(req, "mailbox_mode_changed", "Refresh the current mail settings.", 409);
    }
    if (route === "inbox" && mode === "order" && !dispatcher) {
      return jsonError(req, "unauthorized", "Only the order dispatcher can send confirmations.", 403);
    }
    if (route === "inbox" && mode === "test" && (!actor || !parsed.data.request_id || order_id)) {
      return jsonError(req, "sample_required", "Use an admin sample with a test request ID.", 400);
    }
    const smtp = route === "legacy" ? resolveSmtp(cfg) : null;
    if (route === "legacy" && !smtp) {
      return jsonResponse(req, { success: true, skipped: true, reason: "smtp_not_configured" });
    }

    const context = await loadOrderContext(admin, order_id, mode);
    if (!context) {
      const code = order_id ? "order_not_found" : "order_id_required";
      console.error(`send-order-email: ${code}`);
      return jsonError(req, code, order_id ? "Order not found." : "order_id is required.", order_id ? 404 : 400);
    }

    if (route === "inbox") {
      const receipt = await inboxConfirmation({
        mode, orderId: order_id, cfg, audience, langOverride, testTo: test_to,
        actor: actor ?? undefined, requestId: parsed.data.request_id,
        customerEmail: String(context.order.customer_email ?? "").trim(),
        render: (leg) => renderLeg(leg, context, cfg, "CureMed Kuwait"),
      }, rpc, mailProvider());
      return jsonResponse(req, receipt);
    }
    if (!smtp) throw new Error("smtp_unavailable");
    const { legs, skipped } = planLegs({
      cfg,
      mode,
      audience,
      langOverride,
      testTo: test_to,
      customerEmail: String(context.order.customer_email ?? "").trim().toLowerCase(),
    });
    const results: LegResult[] = [...skipped];

    if (legs.length === 0) {
      return jsonResponse(req, { success: true, skipped: true, reason: "no_recipient", results });
    }

    const client = new SMTPClient({
      connection: {
        hostname: smtp.host,
        port: smtp.port,
        tls: smtp.implicitTls,
        auth: { username: smtp.user, password: smtp.pass },
      },
    });

    try {
      for (const leg of legs) {
        const rendered = renderLeg(leg, context, cfg, smtp.storeName);
        const result = await sendLeg(client, leg, rendered, smtp);
        results.push(result);
        await logSend(admin, { orderId: order_id ?? null, leg, subject: rendered.subject, result });
      }
    } finally {
      // close() is typed `void | Promise<void>`; awaiting it inside its own
      // try keeps a teardown error from masking an otherwise successful send.
      try {
        await client.close();
      } catch (err) {
        console.error("send-order-email: smtp_close_failed:", (err as Error).message);
      }
    }

    return jsonResponse(req, {
      success: true,
      mode,
      order_id: order_id ?? null,
      skipped: false,
      results,
    });
  } catch (err) {
    console.error("send-order-email: unhandled_error:", (err as Error).message);
    return jsonError(req, "unhandled_error", "Unexpected server error.", 500);
  }
});

/** Database config wins; env vars are the fallback for a fresh install. */
function resolveSmtp(cfg: OrderEmailSettings): SmtpConfig | null {
  const host = (cfg.smtp_host || Deno.env.get("ORDER_EMAIL_SMTP_HOST") || "").trim();
  const user = (cfg.smtp_user || Deno.env.get("ORDER_EMAIL_SMTP_USER") || "").trim();
  const pass = (cfg.smtp_pass || Deno.env.get("ORDER_EMAIL_SMTP_PASS") || "").trim();
  const port = Number(cfg.smtp_port ?? Deno.env.get("ORDER_EMAIL_SMTP_PORT") ?? 587) || 587;
  const fromEmail = (cfg.from_email || user).trim();
  if (!host || !user || !pass || !fromEmail) return null;
  // Implicit TLS is a property of the PORT, never a free-standing flag. Sending
  // a TLS ClientHello to 587 (a STARTTLS port) makes the server reply with its
  // plaintext "220" greeting, which the TLS layer reports as the misleading
  // "received corrupt message of type InvalidContentType". Deriving it here
  // means a bad smtp_secure value in settings can no longer break delivery.
  const implicitTls = port === 465 ? true : port === 587 ? false : cfg.smtp_secure === true;
  if (cfg.smtp_secure === true && port !== 465) {
    console.error(`send-order-email: smtp_secure_ignored port=${port} (implicit TLS only on 465)`);
  }
  return {
    host,
    user,
    pass,
    port,
    implicitTls,
    fromEmail,
    storeName: (cfg.from_name || "Curemed").trim(),
    replyTo: cfg.reply_to?.trim() || undefined,
  };
}

/**
 * A test send may name a real order — the cheapest way to prove the template
 * handles real line items — and falls back to the shared sample order.
 * Returns null when the order is required but unavailable.
 */
async function loadOrderContext(
  admin: SupabaseClient,
  orderId: string | undefined,
  mode: "order" | "test",
): Promise<OrderContext | null> {
  if (!orderId) {
    return mode === "test" ? { order: SAMPLE_ORDER, items: SAMPLE_ITEMS } : null;
  }
  const { data: orderRow } = await admin
    .from("orders").select("*").eq("id", orderId).maybeSingle();
  if (!orderRow) return null;
  const { data: itemRows } = await admin
    .from("order_items").select("*").eq("order_id", orderId)
    .order("created_at", { ascending: true });
  return { order: orderRow as OrderLike, items: (itemRows ?? []) as OrderItemLike[] };
}

function renderLeg(
  leg: Leg,
  context: OrderContext,
  cfg: OrderEmailSettings,
  storeName: string,
): RenderedEmail {
  const key = `${leg.audience}_${leg.lang}` as TemplateKey;
  const tokens = buildOrderTokens(context.order, context.items, {
    lang: leg.lang,
    storefrontUrl: String(cfg.storefront_url ?? "").trim(),
    storeName,
  });
  // Cash-on-delivery orders get their own wording; see resolveEmailTemplates.
  const chosen = resolveEmailTemplates(key, context.order, cfg);
  return {
    subject: renderTemplate(chosen.subject, tokens),
    html: renderTemplate(chosen.html, tokens),
    text: buildPlainText(tokens, leg.lang, { cod: isCodOrder(context.order) }),
  };
}

/** Sends one leg. A failure is returned, never thrown — the other leg must still go. */
async function sendLeg(
  client: SMTPClient,
  leg: Leg,
  rendered: RenderedEmail,
  smtp: SmtpConfig,
): Promise<LegResult> {
  const shape = { audience: leg.audience, lang: leg.lang, to: leg.to.join(", "), cc: leg.cc };
  try {
    await client.send({
      from: `${smtp.storeName} <${smtp.fromEmail}>`,
      to: leg.to,
      cc: leg.cc.length ? leg.cc : undefined,
      replyTo: smtp.replyTo,
      subject: rendered.subject,
      content: rendered.text,
      html: rendered.html,
    });
    return { ...shape, status: "sent", error: null };
  } catch (err) {
    const message = (err as Error).message ?? String(err);
    console.error(`send-order-email: send_failed audience=${leg.audience} ${message}`);
    return { ...shape, status: "failed", error: message };
  }
}

/** Best-effort audit row. Never let logging break a successful send. */
async function logSend(
  admin: SupabaseClient,
  entry: { orderId: string | null; leg: Leg; subject: string; result: LegResult },
): Promise<void> {
  const { orderId, leg, subject, result } = entry;
  try {
    // order_email_logs post-dates the generated types, so the row shape is
    // asserted here rather than inferred.
    await admin.from("order_email_logs").insert({
      order_id: orderId,
      audience: leg.audience,
      lang: leg.lang,
      recipient: [...leg.to, ...leg.cc].join(", "),
      subject,
      status: result.status,
      error_message: result.error,
    } as never);
  } catch (err) {
    console.error("send-order-email: log_insert_failed:", (err as Error).message);
  }
}
