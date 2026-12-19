import { useCallback, useEffect, useRef, useState } from "react";
import type { Action, QuoteInput } from "@/lib/higgsfieldLanding";

// Live per-row pricing for the product image studio. One timer and one AbortController belong to
// each row revision; a reply is accepted only for the exact session, row, revision and input key
// it was requested with, so Strict Mode rerenders and sibling edits never duplicate or cross-price.

export type QuoteScope = {
  userId: string;
  productId: string;
  provider: string;
  connectionId: string | null;
  modelId: string;
  binding?: string;
};

export type QuoteRowInput = {
  rowId: string;
  revision: number;
  /** The complete normalized quote body for this row, or null while it cannot be priced. */
  input: QuoteInput | null;
};

export type QuotePhase = "incomplete" | "waiting" | "fetching" | "ready" | "expired" | "error";

export type RowQuoteState = {
  revision: number;
  key: string;
  phase: QuotePhase;
  quote?: { id: string; credits: number | null; adjusted: string[]; expiresAt: string };
  errorCode?: string;
};

export type QuoteTotals =
  | { kind: "incomplete" }
  | { kind: "estimating" }
  | { kind: "unavailable" }
  | { kind: "ready"; total: string }
  | { kind: "unknown"; count: number };

type QuoteFetcher = (body: Action, signal?: AbortSignal) => Promise<unknown>;

type Runner = {
  /** Unique per replacement: replies from earlier runners never win, even with equal keys. */
  id: number;
  revision: number;
  key: string;
  timer?: ReturnType<typeof setTimeout>;
  expiry?: ReturnType<typeof setTimeout>;
  controller?: AbortController;
};

const quoteDebounceMs = 400;
const refreshBeforeExpiryMs = 5000;
const maxPrompts = 8;

// Serializes JSON with object keys sorted and array order preserved, so the same logical input
// always produces the same canonical key regardless of property insertion order.
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(stableStringify).join(",") + "]";
  if (value && typeof value === "object") {
    const entries = Object.keys(value as Record<string, unknown>).sort().map((key) =>
      [key, stableStringify((value as Record<string, unknown>)[key])] as const);
    return "{" + entries.map(([key, item]) => JSON.stringify(key) + ":" + item).join(",") + "}";
  }
  return JSON.stringify(value);
}

export function canonicalQuoteKey(scope: QuoteScope, rowId: string, input: object | null): string {
  return input ? stableStringify({ rowId, scope, input }) : "";
}

// Expands a decimal number or string into integer units at a fixed scale, so totals never touch
// floating point. Handles exponent notation; prices are nonnegative, but the sign is kept anyway.
function decimalParts(text: string): { units: bigint; scale: number } {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(text);
  if (!match) return { units: 0n, scale: 0 };
  const unscaled = BigInt(match[2] + (match[3] ?? ""));
  const scale = (match[3] ?? "").length - (match[4] ? Number(match[4]) : 0);
  const factor = scale < 0 ? 10n ** BigInt(-scale) : 1n;
  return { units: (match[1] ? -unscaled : unscaled) * factor, scale: Math.max(scale, 0) };
}

function renderDecimal(units: bigint, scale: number): string {
  if (scale === 0) return units.toString();
  const negative = units < 0n;
  const digits = (negative ? -units : units).toString().padStart(scale + 1, "0");
  const cut = digits.length - scale;
  const text = (digits.slice(0, cut) + "." + digits.slice(cut)).replace(/0+$/, "").replace(/\.$/, "");
  return (negative ? "-" : "") + text;
}

// Sums wire prices exactly: each quote already includes its own image count, so nothing multiplies.
export function sumCredits(values: number[]): string {
  const parts = values.map((value) => decimalParts(String(value)));
  const scale = parts.reduce((max, part) => Math.max(max, part.scale), 0);
  const total = parts.reduce((sum, part) => sum + part.units * 10n ** BigInt(scale - part.scale), 0n);
  return renderDecimal(total, scale);
}

// Compares two decimal strings by exact value: -1, 0 or 1.
export function compareDecimal(left: string, right: string): number {
  const a = decimalParts(left);
  const b = decimalParts(right);
  const scale = Math.max(a.scale, b.scale);
  const leftUnits = a.units * 10n ** BigInt(scale - a.scale);
  const rightUnits = b.units * 10n ** BigInt(scale - b.scale);
  return leftUnits < rightUnits ? -1 : leftUnits > rightUnits ? 1 : 0;
}

function validReply(reply: unknown): RowQuoteState["quote"] {
  if (!reply || typeof reply !== "object" || Array.isArray(reply)) throw new Error("invalid_response");
  const { id, credits, adjusted, expiresAt } = reply as Record<string, unknown>;
  if (typeof id !== "string" || !id.trim() || id.trim() !== id || id.length > 200) throw new Error("invalid_response");
  let price: number | null = null;
  if (credits !== null) {
    if (typeof credits !== "number" || !Number.isFinite(credits) || credits < 0) throw new Error("invalid_response");
    price = credits;
  }
  if (!Array.isArray(adjusted) || adjusted.some((entry) => typeof entry !== "string")) {
    throw new Error("invalid_response");
  }
  if (typeof expiresAt !== "string" || !Number.isFinite(Date.parse(expiresAt))) {
    throw new Error("invalid_response");
  }
  // An already stale reply is an error; the caller never loops on it.
  if (Date.parse(expiresAt) <= Date.now() + refreshBeforeExpiryMs) throw new Error("quote_expired");
  return { id, credits: price, adjusted, expiresAt };
}

function stopRunner(runner: Runner | undefined) {
  if (!runner) return;
  if (runner.timer !== undefined) clearTimeout(runner.timer);
  if (runner.expiry !== undefined) clearTimeout(runner.expiry);
  runner.controller?.abort();
}

export function useProductImageQuotes({ request, scope, rows, active }: {
  request: QuoteFetcher;
  scope: QuoteScope;
  rows: QuoteRowInput[];
  active: boolean;
}) {
  const [states, setStates] = useState<Record<string, RowQuoteState>>({});
  const statesRef = useRef(states);
  const runners = useRef(new Map<string, Runner>());
  // Every runner replacement gets a fresh identity, so replies captured by an earlier runner with
  // identical revision and key (A-B-A edits, or close/reopen reusing the same draft) still lose.
  const runnerSequence = useRef(0);
  const latest = useRef({ request, scope, rows, active });
  latest.current = { request, scope, rows, active };

  function writeState(rowId: string, next: RowQuoteState) {
    statesRef.current = { ...statesRef.current, [rowId]: next };
    setStates(statesRef.current);
  }

  function dropState(rowId: string) {
    if (!Object.prototype.hasOwnProperty.call(statesRef.current, rowId)) return;
    const { [rowId]: _removed, ...rest } = statesRef.current;
    statesRef.current = rest;
    setStates(statesRef.current);
  }

  const releaseAll = useCallback(() => {
    for (const runner of runners.current.values()) stopRunner(runner);
    runners.current.clear();
  }, []);

  const priceRow = useCallback(async function priceRow(rowId: string) {
    if (!latest.current.active) return;
    const runner = runners.current.get(rowId);
    const row = latest.current.rows.find((entry) => entry.rowId === rowId);
    if (!runner || !row?.input) return;
    const { id, revision, key } = runner;
    stopRunner(runner);
    const controller = new AbortController();
    runner.controller = controller;
    writeState(rowId, { revision, key, phase: "fetching" });
    try {
      const reply = await latest.current.request({ action: "quote", ...row.input }, controller.signal);
      const quote = validReply(reply);
      // Accept only for this exact runner: same identity, still current, still active.
      const current = runners.current.get(rowId);
      if (!current || current.id !== id || current.controller !== controller || !latest.current.active) return;
      writeState(rowId, { revision, key, phase: "ready", quote });
      current.expiry = setTimeout(() => {
        if (latest.current.active && !document.hidden && runners.current.get(rowId) === current) void priceRow(rowId);
      }, Date.parse(quote.expiresAt) - refreshBeforeExpiryMs - Date.now());
    } catch (error) {
      const current = runners.current.get(rowId);
      if (!current || current.id !== id) return;
      if (current.controller !== controller || current.controller.signal.aborted) return;
      const code = error instanceof Error && error.message ? error.message : "provider_unavailable";
      writeState(rowId, { revision, key, phase: "error", errorCode: code });
    }
  }, []);

  const keys = rows.map((row) => canonicalQuoteKey(scope, row.rowId, row.input));
  const signature = JSON.stringify(rows.map((row, i) => [row.rowId, row.revision, keys[i]]));

  // Reconciles every row with its scheduled revision; stable siblings keep their timers running.
  useEffect(() => {
    if (!active) {
      // Leaving the draft stops every pending price request and forgets stale prices.
      releaseAll();
      for (const rowId of Object.keys(statesRef.current)) dropState(rowId);
      return;
    }
    const live = new Set<string>();
    for (const row of latest.current.rows) {
      live.add(row.rowId);
      const key = canonicalQuoteKey(latest.current.scope, row.rowId, row.input);
      const runner = runners.current.get(row.rowId);
      if (runner && runner.revision === row.revision && runner.key === key) continue;
      stopRunner(runner);
      const next: Runner = { id: ++runnerSequence.current, revision: row.revision, key };
      runners.current.set(row.rowId, next);
      writeState(row.rowId, { revision: row.revision, key, phase: row.input ? "waiting" : "incomplete" });
      if (!key) continue;
      next.timer = setTimeout(() => void priceRow(row.rowId), quoteDebounceMs);
    }
    for (const [rowId, runner] of [...runners.current]) {
      if (!live.has(rowId)) {
        stopRunner(runner);
        runners.current.delete(rowId);
        dropState(rowId);
      }
    }
  }, [active, signature, priceRow, releaseAll]);

  // Final cleanup belongs only to unmount, so Strict Mode remounts re-arm exactly once.
  useEffect(() => releaseAll, [releaseAll]);

  // Timers can be suspended by the browser. Check the wall clock again on every spend action.
  const recheckExpired = useCallback(() => {
    const now = Date.now();
    let expired = false;
    for (const [rowId, runner] of runners.current) {
      const state = statesRef.current[rowId];
      if (!runner.key || state?.phase !== "ready" || !state.quote) continue;
      if (Date.parse(state.quote.expiresAt) - refreshBeforeExpiryMs > now) continue;
      expired = true;
      void priceRow(rowId);
    }
    return expired;
  }, [priceRow]);

  useEffect(() => {
    if (!active) return;
    const onVisibility = () => {
      if (document.visibilityState === "visible") recheckExpired();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [active, recheckExpired]);

  // Explicit retry reprices only the failed row; there is no automatic error retry.
  function retry(rowId: string) {
    if (!active || statesRef.current[rowId]?.phase !== "error") return;
    const runner = runners.current.get(rowId);
    if (!runner) return;
    stopRunner(runner);
    void priceRow(rowId);
  }

  // Hide the previous price immediately on render, before effects replace the old runner.
  const visible: Record<string, RowQuoteState> = {};
  if (active) rows.forEach((row, index) => {
    const state = states[row.rowId];
    if (state && state.revision === row.revision && state.key === keys[index]) visible[row.rowId] = state;
  });
  return { states: visible, retry, recheckExpired };
}

// Aggregates row price states into the footer total. Higgsfield null prices block generation;
// Atlas null prices are legal and surface as an unknown total with the null row count.
export function quoteTotals(
  rows: QuoteRowInput[], states: Record<string, RowQuoteState>, provider: string,
): QuoteTotals {
  if (!rows.length || rows.length > maxPrompts || rows.some((row) => !row.input) || rows.some((row) => !states[row.rowId])) return { kind: "incomplete" };
  const relevant = rows.map((row) => states[row.rowId]);
  if (relevant.some((state) => ["incomplete", "waiting", "fetching", "expired"].includes(state.phase))) {
    return { kind: "estimating" };
  }
  if (relevant.some((state) => state.phase === "error")) return { kind: "unavailable" };
  const ready = relevant.filter((state) => state.phase === "ready" && state.quote);
  if (ready.length < relevant.length) return { kind: "estimating" };
  const ids = ready.map((state) => state.quote!.id.toLowerCase());
  if (new Set(ids).size !== ids.length) return { kind: "unavailable" };
  // A price due for refresh is already stale for spending purposes.
  if (ready.some((state) => Date.parse(state.quote!.expiresAt) - refreshBeforeExpiryMs <= Date.now())) {
    return { kind: "estimating" };
  }
  const unknown = ready.filter((state) => state.quote!.credits === null).length;
  if (provider === "atlascloud") {
    return unknown === rows.length ? { kind: "unknown", count: unknown } : { kind: "unavailable" };
  }
  if (unknown) return { kind: "unavailable" };
  return { kind: "ready", total: sumCredits(ready.map((state) => state.quote!.credits as number)) };
}

export const productImageQuoteDebounceMs = quoteDebounceMs;
export const productImageMaxPrompts = maxPrompts;
