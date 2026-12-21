import { getAdminClient } from "../_shared/supabase-admin.ts";
import { createShipaWebhookHandler } from "./handler.ts";

const secret: string = Deno.env.get("SHIPA_WEBHOOK_SECRET") ?? "";
Deno.serve(createShipaWebhookHandler({
  environment: Deno.env.get("SHIPA_WEBHOOK_ENVIRONMENT") ?? "",
  actorId: Deno.env.get("SHIPA_SYNC_ACTOR_ID") ?? "",
  secret,
  async record(args) {
    const { data, error } = await getAdminClient().rpc(
      "shipa_sandbox_webhook",
      args,
    ).abortSignal(AbortSignal.timeout(3000));
    return error ? null : data;
  },
}));
