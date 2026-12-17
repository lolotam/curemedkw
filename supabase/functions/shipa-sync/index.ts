import { importIntegrationMasterKey } from "../_shared/integration-credentials.ts";
import { SHIPA_RUNTIME_KEY_VERSION } from "../_shared/shipa-runtime.ts";
import { getAdminClient } from "../_shared/supabase-admin.ts";
import { createShipaSyncHandler } from "./handler.ts";

const admin = getAdminClient();
const databaseTimeout = () => AbortSignal.timeout(3_000);

const schedulerToken: string = Deno.env.get("SHIPA_SYNC_TOKEN") ?? "";
Deno.serve(createShipaSyncHandler({
  schedulerToken,
  actorId: Deno.env.get("SHIPA_SYNC_ACTOR_ID") ?? "",
  client: {
    async rpc(name, args) {
      const { data, error } = await admin.rpc(name, args)
        .abortSignal(databaseTimeout());
      return { data, error };
    },
  },
  async isAdmin(actorId) {
    const { data, error } = await admin.from("user_roles").select("role")
      .eq("user_id", actorId).eq("role", "admin")
      .abortSignal(databaseTimeout()).maybeSingle();
    if (error) throw new Error("admin_lookup_unavailable");
    return data?.role === "admin";
  },
  async loadKeyring() {
    const encoded = Deno.env.get("INTEGRATIONS_ENCRYPTION_KEY_V1") ?? "";
    const key = await importIntegrationMasterKey(encoded.trim());
    return new Map([[SHIPA_RUNTIME_KEY_VERSION, key]]);
  },
}));
