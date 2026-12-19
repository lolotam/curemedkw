// Shared envelope validation and bounded dispatch for studio batch generation.
// Structurally invalid envelopes are rejected before any reservation or paid provider call;
// every validated item then runs as one independent generation request.
import { uuid } from "../curemed-higgsfield/provider.ts";

// The studio never sends more than eight prompts; the same bound applies per envelope here.
export const maxBatchItems = 8;

export type BatchItem = { id: string; credits: number | null };

export type BatchResult<T> =
  | { id: string; outcome: "job"; job: T }
  | { id: string; outcome: "refused"; code: string }
  | { id: string; outcome: "uncertain" };

// Definite pre-reservation refusals: the provider never accepted a paid request for this item,
// so the row can safely return to the studio as refused. Anything else stays uncertain.
const definiteRefusals = new Set([
  "quote_expired",
  "quote_changed",
  "invalid_reference",
  "connection_changed",
  "not_connected",
  "reconnect_required",
  "refresh_in_progress",
  "generation_setup_failed",
]);

function plainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype;
}

// Validate the entire envelope before starting any of its paid work.
export function parseBatchItems(body: Record<string, unknown>, provider: "higgsfield" | "atlascloud"): BatchItem[] {
  const invalid = new Error("invalid_request");
  const raw = body.items;
  if (body.action !== "generate_batch" || Object.keys(body).length !== 2 ||
      !Array.isArray(raw) || raw.length < 1 || raw.length > maxBatchItems) throw invalid;
  const seen = new Set<string>();
  return raw.map((entry) => {
    if (!plainObject(entry) || Object.keys(entry).length !== 2) throw invalid;
    const { id, credits } = entry;
    if (typeof id !== "string" || !uuid.test(id)) throw invalid;
    const canonical = id.toLowerCase();
    if (seen.has(canonical)) throw invalid;
    seen.add(canonical);
    if (provider === "atlascloud") {
      if (credits !== null) throw invalid;
      return { id: canonical, credits: null };
    }
    if (typeof credits !== "number" || !Number.isFinite(credits) || credits < 0) throw invalid;
    return { id: canonical, credits };
  });
}

// Legacy single generates must never carry batch fields.
export function hasBatchFields(body: Record<string, unknown>): boolean {
  return body.items !== undefined;
}

export async function itemOutcome<T>(
  id: string, submit: () => Promise<T>, recover: () => Promise<T | null>,
): Promise<BatchResult<T>> {
  try {
    return { id, outcome: "job", job: await submit() };
  } catch (error) {
    // A paid flow can fail after the reservation committed; a stored job proves where it ended.
    try {
      const job = await recover();
      if (job) return { id, outcome: "job", job };
    } catch {
      return { id, outcome: "uncertain" };
    }
    const code = error instanceof Error && definiteRefusals.has(error.message) ? error.message : null;
    return code ? { id, outcome: "refused", code } : { id, outcome: "uncertain" };
  }
}

// Runs every validated item immediately through Promise.allSettled (the caller bounds it to eight),
// preserving the request order. Structurally valid batches always answer 200, including partial
// failures; a mapping fault itself degrades to uncertain rather than failing the envelope.
export async function dispatchBatch<T>(
  items: BatchItem[], run: (item: BatchItem) => Promise<BatchResult<T>>,
): Promise<{ results: BatchResult<T>[] }> {
  const settled = await Promise.allSettled(items.map(run));
  return {
    results: settled.map((entry, index) => entry.status === "fulfilled"
      ? entry.value
      : { id: items[index].id, outcome: "uncertain" as const }),
  };
}
