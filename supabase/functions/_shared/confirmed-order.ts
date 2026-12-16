import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

type EmailResult = "sent" | "skipped" | "failed" | "uncertain";
interface Confirmation {
  order_id: string;
  legacy_admins: string[];
  legacy_customer: boolean;
  phone: string | null;
  order_number: string;
  customer_name: string;
  total: string;
  storefront: string | null;
  items_summary: string | null;
}

function emailStatus(response: PromiseSettledResult<{ data: unknown; error: unknown }>, audience: string): EmailResult {
  if (response.status !== "fulfilled" || response.value.error) return "uncertain";
  const data = response.value.data as { skipped?: boolean; results?: { audience: string; status: string }[] } | null;
  const status = Array.isArray(data?.results) && data.results.find((leg) => leg?.audience === audience)?.status;
  if (status === "sent" || status === "failed" || status === "skipped") return status;
  return data?.skipped === true ? "skipped" : "uncertain";
}

/** The database fixes each channel's route at confirmation. Failure to read it never authorizes a fallback. */
async function deliverNext(admin: SupabaseClient, orderId: string | null): Promise<boolean> {
  const { data, error } = await admin.rpc("oc_claim", { p_order_id: orderId });
  if (error) throw new Error("confirmation_claim_failed");
  if (!data) return false;
  const job = data as Confirmation;
  if (typeof job.order_id !== "string" || (orderId && job.order_id !== orderId) || !Array.isArray(job.legacy_admins)) {
    throw new Error("invalid_confirmation");
  }
  const headers = { Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""}` };
  const invoke = async (name: string, body: Record<string, unknown>) =>
    await admin.functions.invoke(name, { headers, body: { ...body, order_id: job.order_id } });
  const tasks = [invoke("send-order-email", { mode: "order", audience: "both" })];
  const common = { customer_name: job.customer_name, order_number: job.order_number, total: job.total };
  if (job.legacy_customer === true && job.phone) {
    const storefront = job.storefront?.replace(/\/+$/, "");
    tasks.push(invoke("send-whatsapp", { event: "order.paid", to: [job.phone],
      data: { ...common, invoice_url: storefront ? `${storefront}/order/${job.order_number}` : "" } }));
  }
  if (job.legacy_admins.length) {
    tasks.push(invoke("send-whatsapp", { event: "admin.new_order", to: job.legacy_admins,
      data: { ...common, customer_phone: job.phone ?? "", items_summary: job.items_summary ?? "" } }));
  }
  const [email, ...legacy] = await Promise.allSettled(tasks);
  if (legacy.some((result) => result.status === "rejected" || result.value.error)) {
    console.error("order_confirmation_legacy_unconfirmed");
  }
  const { error: finishError, data: recorded } = await admin.rpc("oc_finish", {
    p_order_id: job.order_id, p_customer: emailStatus(email, "customer"), p_admin: emailStatus(email, "admin"),
  });
  if (finishError || recorded !== true) throw new Error("confirmation_receipt_failed");
  return true;
}

// An unavailable claim remains pending for the scheduler. Never fail a paid callback or
// retry an ambiguous external send. The scheduler marks abandoned claims uncertain.
export async function dispatchOrderNotifications(admin: SupabaseClient, orderId: string): Promise<void> {
  try { await deliverNext(admin, orderId); }
  catch { console.error("order_confirmation_unavailable"); }
}

export async function drainOrderConfirmations(admin: SupabaseClient, canStart: () => boolean): Promise<void> {
  for (let i = 0; i < 5 && canStart(); i++) {
    if (!await deliverNext(admin, null)) break;
  }
}
