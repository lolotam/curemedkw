// deno-lint-ignore no-import-prefix
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { adminCallerId } from "../_shared/caller-auth.ts";
import { corsHeaders, isAllowedOrigin } from "../_shared/cors.ts";
import { hasDuplicateTopLevelMember } from "../_shared/json-unique-members.ts";
import { dispatchBatch, hasBatchFields, itemOutcome, parseBatchItems } from "../_shared/productImageBatch.ts";
import { record } from "../curemed-higgsfield/provider.ts";
import { modelCatalog, type Params, Refusal, requireId, requireModel, trustedReference, validateQuote } from "./models.ts";
import { atlas, downloadImage, outputUrl } from "./provider.ts";

type Config = { key: string; referenceHosts: string[]; outputHosts: string[] };
type Job = {
  id: string;
  status: string;
  created_at: string;
  provider_id: string | null;
  outputs: string[];
};
type Quote = { product_id: string; params: Params };

const jobs = "product_atlas_jobs";
const quotes = "product_atlas_quotes";

function read<T>(result: { data: T; error: unknown }): T {
  if (result.error) throw new Error("Database request failed");
  return result.data;
}

function publicJob(job: Job) {
  const staleSubmission = job.status === "submitting" && Date.now() - Date.parse(job.created_at) > 90_000;
  return { id: job.id, status: staleSubmission ? "unknown" : job.status, outputs: job.outputs };
}

async function parseAction(req: Request) {
  // Ten references, each at most 2 KiB, plus a 8,000-character prompt and JSON.
  const maxBytes = 96 * 1024;
  const reader = req.body?.getReader();
  if (!reader) throw new Refusal("invalid_request");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new Error("Request too large");
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    const parsed: unknown = JSON.parse(text);
    if (record(parsed) !== parsed || hasDuplicateTopLevelMember(text)) throw new Error("Invalid request");
    return record(parsed);
  } catch {
    await reader.cancel().catch(() => {});
    throw new Refusal("invalid_request");
  }
}

export function createHandler(db: SupabaseClient, configuration: () => Config, fetcher = fetch, identify = adminCallerId) {
  const getJob = async (id: string, owner: string): Promise<Job | null> =>
    read(await db.from(jobs).select("*").eq("id", id).eq("owner_id", owner).maybeSingle());

  async function verifySavedReferences(productId: string, params: Params, hosts: string[]) {
    const product = read(await db.from("products").select("main_image,gallery").eq("id", productId).maybeSingle());
    if (!product) throw new Refusal("invalid_product");
    const gallery: unknown[] = Array.isArray(product.gallery) ? product.gallery : [];
    const saved = new Set([product.main_image, ...gallery].map((url) => trustedReference(url, hosts)));
    if (params.references.some((url) => !saved.has(url))) throw new Refusal("invalid_reference");
  }

  async function generate(body: Record<string, unknown>, owner: string, config: Config) {
    const id = requireId(body.id);
    if (body.credits !== null) throw new Refusal("quote_changed");
    const previous = await getJob(id, owner);
    if (previous) return publicJob(previous);
    const quote: Quote | null = read(await db.from(quotes).select("product_id,params").eq("id", id).eq("owner_id", owner)
      .gt("expires_at", new Date().toISOString()).maybeSingle());
    if (!quote) throw new Refusal("quote_expired");
    await verifySavedReferences(quote.product_id, quote.params, config.referenceHosts);
    const reserved: Job | null = read(await db.rpc("reserve_product_atlas_job", { quote_id: id, actor_id: owner }).maybeSingle());
    if (!reserved) {
      const existing = await getJob(id, owner);
      if (existing) return publicJob(existing);
      throw new Refusal("quote_expired");
    }

    let providerId: string | null = null;
    try {
      providerId = await atlas(fetcher, config.key, config.outputHosts).submit(quote.params);
    } catch {
      // Atlas may have accepted a paid request without returning a usable receipt.
    }
    const receipt = { status: providerId ? "running" : "unknown", provider_id: providerId };
    for (const delay of [0, 100, 250]) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      try {
        const saved: Job | null = read(await db.from(jobs).update(receipt)
          .eq("id", id).eq("owner_id", owner).eq("status", "submitting").select("*").maybeSingle());
        if (saved) return publicJob(saved);
      } catch {
        // A lost database response can hide a committed receipt.
      }
      const existing = await getJob(id, owner).catch(() => undefined);
      if (existing && existing.status !== "submitting") return publicJob(existing);
      if (existing === null) break;
    }
    throw new Error("Generation record unavailable");
  }

  async function poll(body: Record<string, unknown>, owner: string, config: Config) {
    const id = requireId(body.id);
    const job = await getJob(id, owner);
    if (!job) throw new Refusal("job_not_found");
    if (job.status !== "running" || !job.provider_id) return publicJob(job);
    const snapshot = await atlas(fetcher, config.key, config.outputHosts).poll(job.provider_id);
    if (snapshot.status === "running") return publicJob((await getJob(id, owner)) ?? job);
    const saved: Job | null = read(await db.from(jobs).update(snapshot)
      .eq("id", id).eq("owner_id", owner).eq("status", "running").select("*").maybeSingle());
    return publicJob(saved ?? (await getJob(id, owner)) ?? job);
  }

  async function handle(body: Record<string, unknown>, owner: string, headers: Record<string, string>) {
    const config = configuration();
    if (body.action === "connection") return { connected: Boolean(config.key) };
    if (!config.key) throw new Refusal("not_connected");
    switch (body.action) {
      case "models":
        if (body.after !== undefined && body.after !== "") throw new Refusal("invalid_request");
        return { items: modelCatalog.map(({ id, name }) => ({ id, name })), next: null };
      case "model":
        return requireModel(body.model);
      case "quote": {
        const productId = requireId(body.productId);
        const params = validateQuote(body, config.referenceHosts);
        await verifySavedReferences(productId, params, config.referenceHosts);
        const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
        const quote = read(await db.from(quotes).insert({ owner_id: owner, product_id: productId, params, expires_at: expiresAt })
          .select("id").single());
        if (!quote) throw new Error("Quote record unavailable");
        return { id: quote.id, credits: null, adjusted: [], expiresAt };
      }
      case "generate":
        if (hasBatchFields(body)) throw new Refusal("invalid_request");
        return await generate(body, owner, config);
      case "generate_batch": {
        let items;
        try {
          items = parseBatchItems(body, "atlascloud");
        } catch {
          throw new Refusal("invalid_request");
        }
        return await dispatchBatch(items, ({ id }) => itemOutcome(id,
          () => generate({ id, credits: null }, owner, config),
          async () => {
            const job = await getJob(id, owner);
            return job ? publicJob(job) : null;
          }));
      }
      case "job":
        return await poll(body, owner, config);
      case "download": {
        const id = requireId(body.id);
        const job = await getJob(id, owner);
        const index = body.index;
        const url = job?.status === "succeeded" && typeof index === "number" && Number.isInteger(index) && index >= 0
          ? outputUrl(job.outputs[index], config.outputHosts) : null;
        if (!url) throw new Refusal("invalid_output");
        return await downloadImage(fetcher, url, headers);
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
    const reply = (data: unknown, status = 200) => Response.json(data, { status, headers });
    if (origin !== null && !allowed) return reply({ error: "forbidden" }, 403);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (req.method !== "POST") return reply({ error: "invalid_request" }, 405);
    try {
      const owner = await identify(req, db);
      if (!owner) return reply({ error: "forbidden" }, 403);
      const result = await handle(await parseAction(req), owner, headers);
      return result instanceof Response ? result : reply(result);
    } catch (error) {
      if (error instanceof Refusal) return reply({ error: error.message }, 400);
      return reply({ error: "provider_unavailable" }, 502);
    }
  };
}
