import { getAdminClient } from "../_shared/supabase-admin.ts";
import { referenceHosts } from "../curemed-higgsfield/provider.ts";
import { createHandler } from "./handler.ts";

Deno.serve(createHandler(getAdminClient(), () => ({
  key: Deno.env.get("ATLASCLOUD_API_KEY")?.trim() ?? "",
  referenceHosts: referenceHosts(
    Deno.env.get("SUPABASE_URL"),
    Deno.env.get("SUPABASE_PUBLIC_URL"),
    Deno.env.get("CUREMED_PRODUCT_ATLAS_REFERENCE_HOSTS") ?? "",
  ),
  outputHosts: ["cdn.atlascloud.ai", "atlas-media.oss-us-west-1.aliyuncs.com", ...referenceHosts(
    undefined,
    undefined,
    Deno.env.get("CUREMED_PRODUCT_ATLAS_OUTPUT_HOSTS") ?? "",
  )],
})));
