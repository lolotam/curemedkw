import { useCallback, useRef, useState } from "react";
import type { Action, BatchReply, Job } from "@/lib/higgsfieldLanding";
import { stableStringify } from "./useProductImageQuotes";

// Owns one generation run per product/provider: the synchronous confirmation lock, the one-click
// envelope dispatch (never retried, never aborted on close), the versioned recovery manifest and
// the per-row outcome reconciliation. Prompts, media and consent never reach storage.

export type OfferItem = {
  rowId: string;
  quoteId: string;
  credits: number | null;
  expiresAt: string;
};

export type Offer = {
  items: OfferItem[];
  /** The exact transfer-consent key the quotes were priced under. */
  consent: string;
  /** Exact decimal total, or null when the price is unknown. */
  total: string | null;
};

export type RunRowState = "pending" | "job" | "refused" | "uncertain";

export type RunRow = {
  rowId: string;
  quoteId: string;
  startedAt: number;
  state: RunRowState;
  jobId?: string;
  /** Public receipt for seeding the row query, never persisted. */
  receipt?: Job;
  code?: string;
  /** Present in memory only: the failed-prompt draft copy needs it, storage never sees it. */
  text?: string;
};

export type Run = { rows: RunRow[]; storageUnavailable?: boolean };

const manifestVersion = 1;
const stateNames = new Set(["pending", "job", "refused", "uncertain"]);
// Same cardinality bound the studio enforces in its reducer and the Edge handlers enforce per envelope.
const maxOfferItems = 8;

type BatchRequester = (body: Action) => Promise<unknown>;

function storageKey(userId: string, productId: string, provider: string) {
  return `curemed-product-image-run:${provider}:${JSON.stringify([userId, productId])}`;
}

/** Namespace for the versioned run manifest; exported for tests and cross-checks. */
export const productImageRunStorageKey = storageKey;

/** Reads the stored run manifest for a scope without mounting the hook (provider restore). */
export function readProductImageRun(userId: string, productId: string, provider: string): Run | null {
  return readManifest(storageKey(userId, productId, provider));
}

export function offerValue(offer: Offer): string {
  return stableStringify({ consent: offer.consent, items: offer.items, total: offer.total });
}

// Restores only well-formed manifests; anything missing or corrupt never triggers generation.
function readManifest(key: string): Run | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const entries = (parsed as Record<string, unknown>).rows;
    if ((parsed as Record<string, unknown>).version !== manifestVersion || !Array.isArray(entries) ||
        entries.length < 1 || entries.length > 8) {
      return null;
    }
    const rows: RunRow[] = [];
    for (const entry of entries) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
      const row = entry as Record<string, unknown>;
      if (typeof row.rowId !== "string" || !row.rowId || row.rowId.length > 100 ||
          typeof row.quoteId !== "string" || !row.quoteId || row.quoteId.length > 200 ||
          typeof row.startedAt !== "number" || !Number.isFinite(row.startedAt) ||
          typeof row.state !== "string" || !stateNames.has(row.state) ||
          (row.jobId !== undefined && (typeof row.jobId !== "string" || !row.jobId)) ||
          (row.code !== undefined && (typeof row.code !== "string" || !row.code || row.code.length > 64))) {
        return null;
      }
      if (row.jobId !== undefined && row.jobId !== row.quoteId) return null;
      if (rows.some((other) => other.rowId === row.rowId || other.quoteId === row.quoteId)) return null;
      rows.push({
        rowId: row.rowId, quoteId: row.quoteId, startedAt: row.startedAt, state: row.state as RunRowState,
        ...(typeof row.jobId === "string" ? { jobId: row.jobId } : {}),
        ...(typeof row.code === "string" ? { code: row.code } : {}),
      });
    }
    return { rows };
  } catch {
    return null;
  }
}

function validJob(value: unknown): value is Job {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const job = value as Record<string, unknown>;
  return typeof job.id === "string" && !!job.id && typeof job.status === "string" &&
    ["submitting", "running", "succeeded", "failed", "unknown"].includes(job.status) &&
    Array.isArray(job.outputs) && job.outputs.every((output) => typeof output === "string");
}

export function useProductImageBatch({ userId, productId, provider, request }: {
  userId: string;
  productId: string;
  provider: string;
  request: BatchRequester;
}) {
  const key = storageKey(userId, productId, provider);
  const [run, setRun] = useState<Run | null>(() => readManifest(key));
  const [submitting, setSubmitting] = useState(false);
  const runRef = useRef<Run | null>(run);
  const lock = useRef<Offer | null>(null);
  const busy = useRef(false);

  function persist(next: Run | null) {
    runRef.current = next;
    setRun(next);
    try {
      if (!next) sessionStorage.removeItem(key);
      else {
        // Storage holds only row IDs, quote/job IDs, start times and recovery states.
        const manifest = {
          version: manifestVersion,
          rows: next.rows.map(({ rowId, quoteId, startedAt, state, jobId, code }) => ({
            rowId, quoteId, startedAt, state, ...(jobId && { jobId }), ...(code && { code }),
          })),
        };
        sessionStorage.setItem(key, JSON.stringify(manifest));
      }
    } catch {
      // A reload can lose these IDs. Keep the current run usable and warn in the studio.
      if (next) setRun({ ...next, storageUnavailable: true });
      console.warn("Run manifest storage unavailable");
    }
  }

  // Synchronous ref lock for the spend checklist: one pending offer at a time, consumed once.
  function beginConfirmation(offer: Offer): boolean {
    if (busy.current || lock.current || runRef.current) return false;
    lock.current = offer;
    return true;
  }

  const cancelConfirmation = useCallback(() => {
    lock.current = null;
  }, []);

  function reconcile(previous: Run, reply: unknown) {
    if (!reply || typeof reply !== "object" || !Array.isArray((reply as BatchReply).results)) {
      persist({ rows: previous.rows.map((row) => ({ ...row, state: "uncertain" })) });
      return;
    }
    const results = (reply as BatchReply).results;
    const seen = new Map<string, number>();
    for (const result of results) {
      if (result && typeof result === "object" && typeof (result as { id?: unknown }).id === "string") {
        seen.set((result as { id: string }).id, (seen.get((result as { id: string }).id) ?? 0) + 1);
      }
    }
    persist({
      rows: previous.rows.map((row) => {
        // Missing, duplicated or mismatched results are uncertain: never infer no charge.
        if ((seen.get(row.quoteId) ?? 0) !== 1) return { ...row, state: "uncertain" as const };
        const result = results.find((entry) => entry?.id === row.quoteId)!;
        if (result.outcome === "job" && validJob(result.job) && result.job.id === row.quoteId) {
          return { ...row, state: "job" as const, jobId: result.job.id, receipt: result.job };
        }
        if (result.outcome === "refused" && typeof result.code === "string" && result.code && result.code.length <= 64) {
          return { ...row, state: "refused" as const, code: result.code };
        }
        return { ...row, state: "uncertain" as const };
      }),
    });
  }

  // The only consumer of a pending offer. Rebuilds and compares the entire offer, including
  // consent, readiness, cardinality and expiry, immediately before dispatch; any mismatch
  // (including a rebuilt offer that is no longer complete) releases back to the draft unspent.
  function dispatch(frozen: Offer, current: Offer | null, texts: Record<string, string>): boolean {
    if (busy.current || runRef.current) return false;
    const held = lock.current;
    if (held && held !== frozen) return false;
    if (!held) lock.current = frozen;
    if (!current || frozen.items.length < 1 || frozen.items.length > maxOfferItems ||
        new Set(frozen.items.map((item) => item.quoteId.toLowerCase())).size !== frozen.items.length ||
        new Set(frozen.items.map((item) => item.rowId)).size !== frozen.items.length ||
        offerValue(frozen) !== offerValue(current) ||
        frozen.items.some((item) => !item.quoteId.trim() || !(Date.parse(item.expiresAt) > Date.now() + 5000) ||
          (provider === "atlascloud" ? item.credits !== null :
            item.credits === null || !Number.isFinite(item.credits) || item.credits < 0))) {
      lock.current = null;
      return false;
    }
    busy.current = true;
    lock.current = null;
    setSubmitting(true);
    const next: Run = {
      rows: frozen.items.map((item) => ({
        rowId: item.rowId, quoteId: item.quoteId, startedAt: Date.now(), state: "pending" as const,
        text: texts[item.rowId] ?? "",
      })),
    };
    // Persist before network I/O so a reload mid-flight still shows the pending spend.
    persist(next);
    void (async () => {
      let reply: unknown = null;
      try {
        reply = await request({
          action: "generate_batch",
          items: frozen.items.map(({ quoteId, credits }) => ({ id: quoteId, credits })),
        });
      } catch {
        // Transport failures keep every ID and the manifest: the provider may still have charged.
      }
      busy.current = false;
      setSubmitting(false);
      reconcile(next, reply);
    })();
    return true;
  }

  function resetRun() {
    if (busy.current) return;
    persist(null);
  }

  return { run, submitting, beginConfirmation, cancelConfirmation, dispatch, resetRun };
}
