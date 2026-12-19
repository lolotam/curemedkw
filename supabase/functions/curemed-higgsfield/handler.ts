import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { adminCallerId } from "../_shared/caller-auth.ts";
import { corsHeaders, isAllowedOrigin } from "../_shared/cors.ts";
import { dispatchBatch, hasBatchFields, itemOutcome, parseBatchItems } from "../_shared/productImageBatch.ts";
import { CatalogResponseError, clerkToken, type Connection, type OAuthClient, exchange, https, mcp, ProfileResponseError, providerFailures, randomString, readClerkSubject, record, startOAuth, uuid, vault } from "./provider.ts";
import {
  InvalidModel, isQuotableModelId, jobOutcome, modelPage, modelSpec, quoteDetails, submittedIds, svgRejectsReferences, validatedFolderId, validatedSettings,
} from "./schema.ts";

const tables = {
  states: "curemed_higgsfield_states",
  connection: "curemed_higgsfield_connection",
  quotes: "curemed_higgsfield_quotes",
  jobs: "curemed_higgsfield_jobs",
};

type Config = {
  callback: string;
  key: string;
  referenceHosts: string[];
  outputHosts: string[];
};
type Job = {
  id: string; owner_id: string; connection_id: string; created_at: string;
  status: string; provider_ids: string[]; outputs: string[];
};
type ConnectionRow = { connection_id: string | null; sealed: string | null; generation: string };
type ExpectedBinding = { p_generation: string; p_connection_id: string | null };
const mcpFinishStages = {
  initialize: "mcp_initialize",
  "notifications/initialized": "mcp_initialized",
  "tools/call": "mcp_profile",
} as const;
type FinishStage = typeof mcpFinishStages[keyof typeof mcpFinishStages]
  | "state_consume" | "open_or_config" | "token_exchange" | "clerk_userinfo" | "profile_validation" | "binding_read" | "seal" | "save";
class Refusal extends Error {}

const since = (ms = 0) => new Date(Date.now() + ms).toISOString();

const invalidMediaId = "Higgsfield media import returned no media ID";
function importedMediaId(payload: Record<string, unknown>): string {
  if (typeof payload.media_id !== "string" || !uuid.test(payload.media_id)) throw new Error(invalidMediaId);
  return payload.media_id;
}

// Cached media IDs stay valid six hours; the in-memory map holds at most this many entries.
const mediaIdTtl = 6 * 60 * 60 * 1000;
const mediaIdCacheLimit = 500;

// Known provider failures map to fixed reasons; anything else (network, timeout, redirect) is "transport".
const quoteFailureReasons: Record<string, string> = {
  [providerFailures.http]: "http_error",
  [providerFailures.response]: "invalid_response",
  [providerFailures.tool]: "tool_error",
  [providerFailures.payload]: "malformed_payload",
  [invalidMediaId]: "invalid_media_id",
};

// Log only fixed values when a quote step fails; provider replies may echo URLs or account details.
async function diagnosed<T>(stage: "quote_media_import" | "quote_estimate", run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!(error instanceof Refusal)) {
      const message = error instanceof Error ? error.message : "";
      console.error({ stage, status: null, reason: Object.hasOwn(quoteFailureReasons, message) ? quoteFailureReasons[message] : "transport" });
    }
    throw error;
  }
}
function callbackUrl(value: string): URL | null {
  const url = https(value);
  return url && url.href === `${url.origin}/admin/models` ? url : null;
}
const requireId = (value: unknown) => {
  if (typeof value !== "string" || !uuid.test(value)) throw new Refusal("invalid_request");
  return value;
};
function expectedBinding(body: Record<string, unknown>): ExpectedBinding {
  return {
    p_generation: requireId(body.expectedGeneration),
    p_connection_id: body.expectedConnectionId === null ? null : requireId(body.expectedConnectionId),
  };
}
function read<T>(result: { data: T; error: unknown }): T {
  if (result.error) throw new Error("Database request failed");
  return result.data;
}
function publicJob(job: Job) {
  const timedOut = job.status === "submitting" && Date.now() - Date.parse(job.created_at) > 90_000;
  return { id: job.id, status: timedOut ? "unknown" : job.status, outputs: job.outputs };
}

const imageTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif", "image/svg+xml"]);
const retryableDatabaseStatus = new Set([0, 408, 429, 502, 503, 504]);
const retryableDatabaseCode = new Set(["40001", "40P01", "55P03", "57014"]);

async function downloadImage(fetcher: typeof fetch, url: URL, headers: Record<string, string>) {
  const result = await fetcher(url, { redirect: "error", signal: AbortSignal.timeout(25_000) });
  const mime = (result.headers.get("Content-Type") ?? "").split(";")[0].toLowerCase();
  const limit = 50 * 1024 * 1024;
  if (!result.ok || !result.body || !imageTypes.has(mime) || Number(result.headers.get("Content-Length")) > limit) {
    await result.body?.cancel();
    throw new Refusal("invalid_output");
  }
  let size = 0;
  const stream = result.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      size += chunk.byteLength;
      if (size > limit) throw new Error("Image too large");
      controller.enqueue(chunk);
    },
  }));
  return new Response(stream, { headers: {
    ...headers, "Content-Type": "application/octet-stream", "X-Image-Type": mime,
    "Access-Control-Expose-Headers": "Content-Length, X-Image-Type",
  } });
}

export function createHandler(db: SupabaseClient, configuration: () => Config, fetcher = fetch, identify = adminCallerId) {
  // In-memory only: each handler instance (and each test fixture) owns its own cache,
  // keyed per connection binding so disconnects or another account never share IDs.
  const mediaCache = new Map<string, { mediaId: string; expiresAt: number }>();
  const bindingKey = (provider: { id: string | null; generation: string }) => `${provider.id}\n${provider.generation}\n`;
  // A failed generation may mean the provider dropped an imported image; forget this binding's IDs.
  const forgetBindingMedia = (provider: { id: string | null; generation: string }) => {
    const prefix = bindingKey(provider);
    for (const key of [...mediaCache.keys()]) if (key.startsWith(prefix)) mediaCache.delete(key);
  };
  const connection = () => db.from(tables.connection);
  const loadConnection = async (onStatus?: (status: number) => void): Promise<ConnectionRow> => {
    const result = await connection().select("connection_id,sealed,generation").eq("singleton", true).single();
    onStatus?.(result.status);
    const row = read(result);
    if (!row) throw new Error("Connection state missing");
    return row;
  };

  async function changeConnection(
    expected: ExpectedBinding, id: string | null, sealed: string | null,
    { reauthorization, onStatus }: { reauthorization?: { previous: string; sealed: string }; onStatus?: (status: number) => void } = {},
  ) {
    const response = await db.rpc("curemed_higgsfield_change_connection", {
      ...expected, p_new_connection_id: id, p_sealed: sealed,
      ...(reauthorization && { p_expected_sealed: reauthorization.previous, p_reauthorized_sealed: reauthorization.sealed }),
    });
    onStatus?.(response.status);
    const result = read(response);
    if (result === "reauthorized") return expected.p_connection_id;
    if (result !== "ok") throw new Refusal(result);
    return id;
  }

  async function client(config: Config, expectedConnection?: string, observe?: Parameters<typeof mcp>[2]) {
    const stored = await loadConnection();
    if (!stored.connection_id || !stored.sealed) throw new Refusal("not_connected");
    if (expectedConnection && stored.connection_id !== expectedConnection) throw new Refusal("connection_changed");
    const crypt = await vault(config.key);
    let credential = await crypt.open<Connection>(stored.sealed, stored.connection_id);
    const remaining = credential.tokens.expires - Date.now();
    if (remaining <= 0 && !credential.tokens.refresh) throw new Refusal("reconnect_required");
    if (remaining <= 60_000 && credential.tokens.refresh) {
      const lease = crypto.randomUUID();
      const claimed = read(await connection().update({ refresh_lease: lease, refresh_until: since(30_000) })
        .eq("connection_id", stored.connection_id).eq("sealed", stored.sealed)
        .or("refresh_until.is.null,refresh_until.lt." + since()).select("connection_id").maybeSingle());
      if (!claimed) throw new Refusal("refresh_in_progress");
      try {
        const refresh = credential.tokens.refresh;
        const tokens = await exchange(fetcher, credential.client, { grant_type: "refresh_token", refresh_token: refresh }, { previous: refresh });
        credential = { ...credential, tokens };
        const saved = read(await connection().update({
          sealed: await crypt.seal(credential, stored.connection_id), refresh_lease: null, refresh_until: null,
        }).eq("connection_id", stored.connection_id).eq("refresh_lease", lease).select("connection_id").maybeSingle());
        if (!saved) throw new Refusal("connection_changed");
      } finally {
        await connection().update({ refresh_lease: null, refresh_until: null }).eq("refresh_lease", lease);
      }
    }
    return { ...mcp(fetcher, credential.tokens.access, observe), id: stored.connection_id, generation: stored.generation };
  }

  async function catalogRequest<T>(
    config: Config,
    tool: "models_list" | "models_get",
    load: (provider: ReturnType<typeof mcp>) => Promise<Record<string, unknown>>,
    validate: (payload: Record<string, unknown>) => T,
  ) {
    const stages = {
      initialize: "catalog_mcp_initialize",
      "notifications/initialized": "catalog_mcp_initialized",
      "tools/list": "catalog_mcp_discovery",
      "tools/call": tool,
      catalog_explore: "catalog_models_explore",
      catalog_alias: "catalog_alias_retry",
    } as const;
    let stage: "catalog_connection" | typeof stages[keyof typeof stages] = "catalog_connection";
    let status: number | null = null;
    try {
      const provider = await client(config, undefined, (method, value) => {
        stage = stages[method];
        status = value !== null && Number.isInteger(value) && value >= 100 && value <= 599 ? value : null;
      });
      const payload = await load(provider);
      return { provider, value: validate(payload) };
    } catch (error) {
      if (error instanceof Refusal) throw error;
      const reason = error instanceof CatalogResponseError ? error.reason
        : stage === "catalog_connection" ? "connection_failed" : "invalid_catalog_schema";
      console.error({ stage, status, reason });
      if (error instanceof InvalidModel) throw new Refusal("invalid_model");
      throw error;
    }
  }

  async function savedReferences(config: Config, productId: unknown, inputs: unknown[], includeGallery: boolean) {
    const id = requireId(productId);
    const product = read(await db.from("products").select("main_image,gallery").eq("id", id).maybeSingle());
    const gallery: unknown[] = includeGallery && Array.isArray(product?.gallery) ? product.gallery : [];
    const trustedUrl = (input: unknown) => {
      const url = https(input);
      return url && config.referenceHosts.includes(url.hostname) && !/[?#]/.test(url.href) ? url.href : null;
    };
    const saved = new Set([product?.main_image, ...gallery].map(trustedUrl));
    const urls = new Set<string>();
    for (const input of inputs) {
      const url = trustedUrl(input);
      if (!url || !saved.has(url) || urls.has(url)) throw new Refusal("invalid_reference");
      urls.add(url);
    }
    return [...urls];
  }

  async function getJob(id: string, owner: string): Promise<Job | null> {
    return read(await db.from(tables.jobs).select("*").eq("id", id).eq("owner_id", owner).maybeSingle()) as Job | null;
  }

  async function saveSubmission(id: string, owner: string, update: Partial<Job>) {
    const attempts = update.provider_ids?.length ? 3 : 1;
    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        const { data, error, status } = await db.from(tables.jobs).update(update).eq("id", id)
          .eq("owner_id", owner).eq("status", "submitting").select("*").maybeSingle();
        if (error) {
          if (retryableDatabaseStatus.has(status) || retryableDatabaseCode.has(error.code) || error.code.startsWith("08")) continue;
          break;
        }
        const saved = (data as Job | null) ?? await getJob(id, owner);
        if (saved) return publicJob(saved);
      } catch {
        // Retry recording the same receipt if the write or its response was lost.
      }
    }
    throw new Error("Generation receipt storage failed");
  }

  async function modelRequest(config: Config, body: Record<string, unknown>, owner: string) {
    const id = body.model;
    if (!isQuotableModelId(id)) throw new Refusal("invalid_model");
    const { provider, value: spec } = await catalogRequest(config, "models_get",
      (client) => client.call("models_get", { model_id: id }), (payload) => modelSpec(payload, id));
    if (body.action === "model") return spec;
    if (spec.unsupportedReference) throw new Refusal("unsupported_reference");
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    if (!prompt || prompt.length > 8000) throw new Refusal("invalid_prompt");
    let settings;
    let folderId: string | null | undefined;
    try {
      settings = validatedSettings(spec.fields, body.settings);
      folderId = validatedFolderId(spec.folderField, body.folderId);
    } catch {
      throw new Refusal("invalid_settings");
    }
    const hasSingleReference = body.reference !== undefined;
    const hasReferenceList = body.references !== undefined;
    if (hasReferenceList && (hasSingleReference || !Array.isArray(body.references) || !body.references.length)) {
      throw new Refusal("invalid_reference");
    }
    const references: unknown[] = Array.isArray(body.references) ? body.references : hasSingleReference ? [body.reference] : [];
    if (references.length && settings.output_format === "svg" && svgRejectsReferences(spec)) {
      throw new Refusal("svg_output_with_reference");
    }
    const slot = spec.referenceRoles.find((item) => item.role === body.role);
    if (references.length ? !slot || references.length < slot.min || references.length > slot.max
      : spec.referenceRoles.some((item) => item.required)) {
      throw new Refusal("invalid_reference");
    }
    if (id === "ideogram_vector" && settings.operation === "vectorize") {
      if (references.length !== 1) throw new Refusal("invalid_reference");
      if (settings.batch_size !== undefined && settings.batch_size !== 1) throw new Refusal("invalid_settings");
    }
    const urls = slot && references.length
      ? await savedReferences(config, body.productId, references, hasReferenceList)
      : [];
    // Higgsfield takes media IDs, not URLs, in params.medias: import each saved image first.
    // Cache IDs per connection binding so repeat quotes skip reimporting the same image.
    const mediaKey = (url: string) => bindingKey(provider) + url;
    const mediaId = async (url: string) => {
      const hit = mediaCache.get(mediaKey(url));
      if (hit && hit.expiresAt > Date.now()) return hit.mediaId;
      const value = importedMediaId(await provider.call("media_import_url", { url, type: "image" }));
      // Delete first so a re-imported key moves to the newest insertion slot; past the cap, evict in insertion (FIFO) order.
      mediaCache.delete(mediaKey(url));
      mediaCache.set(mediaKey(url), { mediaId: value, expiresAt: Date.now() + mediaIdTtl });
      while (mediaCache.size > mediaIdCacheLimit) mediaCache.delete(mediaCache.keys().next().value!);
      return value;
    };
    const importAll = () => slot && urls.length
      ? diagnosed("quote_media_import", async () => {
        // allSettled keeps the IDs that did import cached even when a sibling import fails.
        const results = await Promise.allSettled(urls.map(mediaId));
        const failed = results.find((result) => result.status === "rejected");
        if (failed) throw failed.reason;
        return results.map((result) => ({ role: slot.role, value: (result as PromiseFulfilledResult<string>).value }));
      })
      : Promise.resolve(undefined);
    const reused = urls.some((url) => (mediaCache.get(mediaKey(url))?.expiresAt ?? 0) > Date.now());
    let medias = await importAll();
    const estimate = async () => {
      try {
        return await provider.call("estimate_image_cost", {
          params: {
            ...settings, model: id, prompt,
            ...(folderId !== undefined ? { folder_id: folderId } : {}),
            ...(medias ? { medias } : {}),
          },
        });
      } catch (error) {
        // Drop the entries this quote used (not ones another quote replaced meanwhile) so later quotes import fresh.
        urls.forEach((url, index) => {
          if (mediaCache.get(mediaKey(url))?.mediaId === medias?.[index]?.value) mediaCache.delete(mediaKey(url));
        });
        throw error;
      }
    };
    let estimated: Awaited<ReturnType<typeof estimate>>;
    if (reused) {
      try {
        estimated = await estimate();
      } catch {
        // The provider may have dropped a cached ID before its TTL: import fresh copies and retry once.
        medias = await importAll();
        estimated = await diagnosed("quote_estimate", estimate);
      }
    } else estimated = await diagnosed("quote_estimate", estimate);
    const quote = quoteDetails(estimated);
    const expiresAt = since(300_000);
    read(await db.from(tables.quotes).delete().lt("expires_at", since()));
    const row = read(await db.from(tables.quotes).insert({
      owner_id: owner, connection_id: provider.id, params: { ref: quote.ref }, credits: quote.credits, expires_at: expiresAt,
    }).select("id").single());
    if (!row) throw new Error("Quote storage failed");
    return { id: row.id, credits: quote.credits, adjusted: quote.adjusted, expiresAt };
  }

  async function finishOAuth(body: Record<string, unknown>, owner: string) {
    const diagnostic: { stage: FinishStage; status: number | null } = { stage: "open_or_config", status: null };
    function step(next: FinishStage) {
      diagnostic.stage = next;
      diagnostic.status = null;
    }
    function observeStatus(value: number | null) {
      // PostgREST reports status 0 when no HTTP response arrived.
      diagnostic.status = value !== null && Number.isInteger(value) && value >= 100 && value <= 599 ? value : null;
    }
    try {
      const config = configuration();
      step("state_consume");
      if (typeof body.state !== "string" || !/^[\w-]{43}$/.test(body.state) ||
          typeof body.code !== "string" || !body.code || body.code.length > 2048) throw new Refusal("oauth_failed");
      const consumed = await db.from(tables.states).delete().eq("id", body.state).eq("owner_id", owner)
        .gt("expires_at", since()).select("sealed").maybeSingle();
      observeStatus(consumed.status);
      const state = read(consumed);
      if (!state) throw new Refusal("oauth_failed");
      step("open_or_config");
      const crypt = await vault(config.key);
      const pending = await crypt.open<{ verifier: string; client: OAuthClient; callback: string; expected: ExpectedBinding }>(
        state.sealed, body.state + owner,
      );
      if (callbackUrl(config.callback)?.href !== pending.callback) throw new Refusal("oauth_failed");
      step("token_exchange");
      const tokens = await exchange(fetcher, pending.client, {
        grant_type: "authorization_code", code: body.code, code_verifier: pending.verifier, redirect_uri: pending.callback,
      }, { onStatus: observeStatus });
      let credential: Connection;
      if (pending.client.tokenEndpoint === clerkToken) {
        step("clerk_userinfo");
        const id = await readClerkSubject(fetcher, tokens.access, observeStatus);
        if (id === null) throw new Refusal("account_identity_unverified");
        credential = { client: pending.client, tokens, identity: { source: "clerk_userinfo", id } };
      } else {
        const profile = await mcp(fetcher, tokens.access, (method, httpStatus) => {
          if (!Object.hasOwn(mcpFinishStages, method)) return;
          step(mcpFinishStages[method as keyof typeof mcpFinishStages]);
          observeStatus(httpStatus);
        }).call("get_profile", {});
        step("profile_validation");
        const profileId = profile.id;
        if (typeof profileId !== "string" || !profileId.trim()) throw new Refusal("account_identity_unverified");
        credential = { client: pending.client, tokens, profileId };
      }
      step("binding_read");
      const binding = await loadConnection(observeStatus);
      if (binding.generation !== pending.expected.p_generation || binding.connection_id !== pending.expected.p_connection_id) {
        throw new Refusal("connection_changed");
      }
      let reauthorization;
      if (binding.connection_id && binding.sealed) {
        step("open_or_config");
        const previous = await crypt.open<Connection>(binding.sealed, binding.connection_id);
        // Untagged profile IDs belong to the legacy MCP identity source.
        const sameAccount = credential.identity
          ? previous.identity?.source === credential.identity.source && previous.identity.id === credential.identity.id
          : previous.identity === undefined && previous.profileId === credential.profileId;
        if (sameAccount) {
          step("seal");
          reauthorization = { previous: binding.sealed, sealed: await crypt.seal(credential, binding.connection_id) };
        }
      }
      step("seal");
      const id = crypto.randomUUID();
      const sealed = await crypt.seal(credential, id);
      step("save");
      const connectionId = await changeConnection(pending.expected, id, sealed, { reauthorization, onStatus: observeStatus });
      return { connected: true, connectionId };
    } catch (error) {
      console.error({
        ...diagnostic,
        ...(diagnostic.stage === "mcp_profile" && error instanceof ProfileResponseError && { reason: error.reason }),
      });
      throw error;
    }
  }

  // One studio click maps to one independent generation per quote. The reservation arbitrates
  // concurrent replays per ID, so a replay can recover a job but never resubmits a reserved quote.
  async function generation(id: string, credits: unknown, owner: string, config: Config) {
    const previous = await getJob(id, owner);
    if (previous) return publicJob(previous);
    const quote = read(await db.from(tables.quotes).select("*").eq("id", id).eq("owner_id", owner)
      .gt("expires_at", since()).maybeSingle());
    if (!quote) throw new Refusal("quote_expired");
    if (credits !== quote.credits) throw new Refusal("quote_changed");
    const provider = await client(config, quote.connection_id);
    try {
      await provider.initialize();
    } catch {
      const existing = await getJob(id, owner);
      if (existing) return publicJob(existing);
      throw new Refusal("generation_setup_failed");
    }
    const reserved = read(await db.rpc("curemed_higgsfield_reserve_job", {
      p_id: id, p_owner_id: owner, p_connection_id: provider.id, p_generation: provider.generation,
    }));
    if (reserved === "existing") {
      const existing = await getJob(id, owner);
      if (!existing) throw new Error("Generation reservation failed");
      return publicJob(existing);
    }
    if (reserved !== "reserved") throw new Refusal(reserved);

    let update: Partial<Job> = { status: "unknown" };
    try {
      const result = await provider.call("generate_image", { params: { ref: quote.params.ref } });
      const providerIds = submittedIds(result);
      if (result.submitted === false) update = { status: "failed" };
      else if (providerIds.length) update = { status: "running", provider_ids: providerIds };
    } catch {
      // A paid tool call can fail after the provider has accepted it.
    }
    // Only a definite failure points at bad media; an unknown outcome may still be an accepted job.
    if (update.status === "failed") forgetBindingMedia(provider);
    return await saveSubmission(id, owner, update);
  }

  async function handle(req: Request, owner: string, headers: Record<string, string>) {
    const body = record(await req.json().catch(() => null));
    if (body.action === "finish") return finishOAuth(body, owner);
    const config = configuration();
    switch (body.action) {
      case "connection": {
        const stored = await loadConnection();
        return { connected: !!stored.connection_id, connectionId: stored.connection_id ?? undefined, generation: stored.generation };
      }
      case "connect": {
        const callback = callbackUrl(config.callback);
        if (!callback) throw new Refusal("not_configured");
        const expected = expectedBinding(body);
        const binding = await loadConnection();
        if (binding.generation !== expected.p_generation || binding.connection_id !== expected.p_connection_id) {
          throw new Refusal("connection_changed");
        }
        const crypt = await vault(config.key);
        const state = randomString();
        const verifier = randomString();
        const pending = await startOAuth(fetcher, callback.href, state, verifier);
        const saved = read(await db.rpc("curemed_higgsfield_store_state", {
          ...expected, p_id: state, p_owner_id: owner, p_expires_at: since(600_000),
          p_sealed: await crypt.seal({ verifier, client: pending.client, callback: callback.href, expected }, state + owner),
        }));
        if (saved !== "ok") throw new Refusal(saved);
        return { url: pending.url };
      }
      case "disconnect":
        await changeConnection(expectedBinding(body), null, null);
        return { connected: false };
      case "models": {
        const after = body.after;
        if (after !== undefined && (typeof after !== "string" || after.length > 2000)) throw new Refusal("invalid_request");
        const { value } = await catalogRequest(config, "models_list",
          (client) => client.call("models_list", { type: "image", limit: 40, ...(typeof after === "string" && after ? { after } : {}) }),
          (payload) => modelPage(payload, after));
        return value;
      }
      case "model":
      case "quote":
        return modelRequest(config, body, owner);
      case "generate": {
        if (hasBatchFields(body)) throw new Refusal("invalid_request");
        return await generation(requireId(body.id), body.credits, owner, config);
      }
      case "generate_batch": {
        let items;
        try {
          items = parseBatchItems(body, "higgsfield");
        } catch {
          throw new Refusal("invalid_request");
        }
        return await dispatchBatch(items, ({ id, credits }) => itemOutcome(id,
          () => generation(id, credits, owner, config),
          async () => {
            const job = await getJob(id, owner);
            return job ? publicJob(job) : null;
          }));
      }
      case "download": {
        const job = await getJob(requireId(body.id), owner);
        const index = body.index;
        const url = job?.status === "succeeded" && typeof index === "number" && Number.isInteger(index)
          ? https(job.outputs[index]) : null;
        if (!url || !config.outputHosts.includes(url.hostname)) throw new Refusal("invalid_output");
        return await downloadImage(fetcher, url, headers);
      }
      case "job": {
        const id = requireId(body.id);
        const job = await getJob(id, owner);
        if (!job) throw new Refusal("job_not_found");
        if (job.status !== "running") return publicJob(job);
        const provider = await client(config, job.connection_id);
        const snapshot = jobOutcome(await provider.call("jobs_wait", {
          jobs: job.provider_ids.map((job_id, index) => ({ job_id, index })), timeout_seconds: 0,
        }), job.provider_ids, config.outputHosts);
        if (snapshot.status === "running") return publicJob(job);
        if (snapshot.status === "failed") forgetBindingMedia(provider);
        const saved = read(await db.from(tables.jobs).update(snapshot).eq("id", id).eq("status", "running")
          .select("*").maybeSingle()) as Job | null;
        return publicJob(saved ?? (await getJob(id, owner)) ?? job);
      }
      default:
        throw new Refusal("invalid_request");
    }
  }

  return async (req: Request) => {
    const origin = req.headers.get("Origin");
    const allowed = origin !== null && isAllowedOrigin(origin);
    const headers: Record<string, string> = {
      ...(allowed ? corsHeaders(req) : { Vary: "Origin" }),
      "Cache-Control": "no-store",
    };
    const response = (data: unknown, status = 200) => Response.json(data, { status, headers });
    if (origin !== null && !allowed) return response({ error: "forbidden" }, 403);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (req.method !== "POST") return response({ error: "invalid_request" }, 405);
    try {
      const owner = await identify(req, db);
      if (!owner) return response({ error: "forbidden" }, 403);
      const result = await handle(req, owner, headers);
      return result instanceof Response ? result : response(result);
    } catch (error) {
      // Never return provider payloads, URLs, or OAuth material from failed calls.
      if (error instanceof Refusal) return response({ error: error.message }, 400);
      return response({ error: "provider_unavailable" }, 502);
    }
  };
}
