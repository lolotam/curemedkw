import { getAdminClient } from "../_shared/supabase-admin.ts";
import { requireShipaAdmin } from "../_shared/shipa-auth.ts";
import { createShipaRuntimeClient } from "../_shared/shipa-runtime.ts";
import { mailStorage, mailProvider } from "../_shared/order-mail-delivery.ts";
import { createOrderInboxHandler } from "./handler.ts";
import { createMailAI } from "./ai.ts";

const admin = getAdminClient();
Deno.serve(createOrderInboxHandler({
  rpc: mailStorage(admin),
  ai: createMailAI(admin),
  provider: mailProvider(),
  authorize: (request) => requireShipaAdmin(request, createShipaRuntimeClient(admin)),
}));
