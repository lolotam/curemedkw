// Operator-only, never bundled into the storefront or exposed as an Edge route.
import { standardEvents } from "../supabase/functions/shipa-webhook/handler.ts";
import { SHIPA_BASE_URLS } from "../supabase/functions/_shared/shipa-contract.ts";
import { isPlainRecord } from "../supabase/functions/_shared/integration-credential-contract.ts";
import { readBoundedText } from "../supabase/functions/_shared/evolution-pairing-io.ts";

const callback =
  "https://shipa-sandbox.curemedkw.com/functions/v1/shipa-webhook";
type Transport = (url: string, init: RequestInit) => Promise<Response>;
class InvalidConfiguration extends Error {}

export async function installSandboxHooks(
  key: string,
  secret: string,
  apply: boolean,
  send: Transport,
) {
  if (
    !key.trim() || key.trim() !== key ||
    !/^[\x21-\x7e]{32,256}$/.test(secret) ||
    secret.includes(",") || key === secret
  ) throw new InvalidConfiguration("invalid_configuration");
  const api = new URL(SHIPA_BASE_URLS.sandbox + "/webhooks");
  api.searchParams.set("apikey", key);
  const request = async (url: string, init: RequestInit) => {
    const signal = AbortSignal.timeout(10000);
    const response = await send(url, { ...init, redirect: "error", signal });
    const raw = await readBoundedText(
      response.body,
      524288,
      response.headers.get("content-length"),
      signal,
    );
    return { status: response.status, data: JSON.parse(raw) as unknown };
  };
  async function list() {
    const { status, data } = await request(api.href, { method: "GET" });
    if (status !== 200) throw Error("listing_failed");
    const rows = Array.isArray(data) ? data : [data];
    const installed = new Set<string>();
    for (const row of rows) {
      if (
        !isPlainRecord(row) || typeof row.event !== "string" ||
        typeof row.url !== "string"
      ) throw Error("unverified_listing");
      if (!standardEvents.includes(row.event)) continue;
      if (
        row.url !== callback || installed.has(row.event) ||
        !isPlainRecord(row.headers)
      ) throw Error("existing_registration_conflict");
      const entries = Object.entries(row.headers).filter(([name]) =>
        name.toLowerCase() === "x-secret"
      );
      if (entries.length !== 1 || entries[0][1] !== secret) {
        throw Error("existing_header_unverified");
      }
      installed.add(row.event);
    }
    return installed;
  }
  const installed = await list();
  const missing = standardEvents.filter((event) => !installed.has(event));
  if (!apply) return { installed: installed.size, missing };

  // An intentionally unbound reference checks gateway routing and secret
  // enforcement. It cannot match a CureMed-generated booking.
  for (
    const [presented, expected] of [["invalid", 401], [secret, 200]] as const
  ) {
    const probe = await request(callback, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Secret": presented },
      body: JSON.stringify({
        date: new Date().toISOString(),
        shipaRef: "probe-" + crypto.randomUUID(),
        customerRef: "probe-" + crypto.randomUUID(),
        event: "order.pickup.initiated",
        storyStatusId: "5",
      }),
    });
    if (
      probe.status !== expected || !isPlainRecord(probe.data) ||
      probe.data.ok !== (expected === 200)
    ) throw Error("gateway_check_failed");
  }
  for (const event of missing) {
    const { status, data } = await request(api.href, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: callback,
        event,
        headers: { "X-Secret": secret },
      }),
    });
    if (
      status !== 200 || !isPlainRecord(data) || data.event !== event ||
      data.url !== callback || typeof data.objectId !== "string" ||
      !data.objectId
    ) throw Error("registration_unconfirmed");
  }
  const verified = await list();
  if (verified.size !== standardEvents.length) {
    throw Error("incomplete_registration");
  }
  return { installed: verified.size, missing: [] };
}

if (import.meta.main) {
  try {
    if (
      Deno.args.length !== 1 || !["--check", "--apply"].includes(Deno.args[0])
    ) throw Error("mode_required");
    const result = await installSandboxHooks(
      Deno.env.get("SHIPA_SANDBOX_API_KEY") ?? "",
      Deno.env.get("SHIPA_WEBHOOK_SECRET") ?? "",
      Deno.args[0] === "--apply",
      fetch,
    );
    console.log(JSON.stringify(result));
  } catch (error) {
    // Upstream errors may include the URL with the API key or callback headers.
    console.error(
      error instanceof InvalidConfiguration
        ? "Invalid Sandbox configuration. No request attempted."
        : "Sandbox registration unconfirmed. Check the list before any further changes.",
    );
    Deno.exitCode = 1;
  }
}
