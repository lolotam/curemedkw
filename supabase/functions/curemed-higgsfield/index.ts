import { getAdminClient } from "../_shared/supabase-admin.ts";
import { createHandler } from "./handler.ts";
import { referenceHosts } from "./provider.ts";

const hosts = (name: string) => (Deno.env.get(name) ?? "").split(",").map((host) => host.trim().toLowerCase()).filter(Boolean);

Deno.serve(createHandler(getAdminClient(), () => ({
  callback: Deno.env.get("CUREMED_HIGGSFIELD_CALLBACK_URL") ?? "",
  key: Deno.env.get("CUREMED_HIGGSFIELD_ENCRYPTION_KEY") ?? "",
  referenceHosts: referenceHosts(
    Deno.env.get("SUPABASE_URL"),
    Deno.env.get("SUPABASE_PUBLIC_URL"),
    Deno.env.get("CUREMED_HIGGSFIELD_REFERENCE_HOSTS") ?? "",
  ),
  outputHosts: ["d8j0ntlcm91z4.cloudfront.net", ...hosts("CUREMED_HIGGSFIELD_OUTPUT_HOSTS")],
})));
