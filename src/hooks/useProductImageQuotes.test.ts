import { StrictMode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  canonicalQuoteKey, compareDecimal, productImageQuoteDebounceMs, quoteTotals, stableStringify, sumCredits,
  useProductImageQuotes, type QuoteRowInput, type QuoteScope, type RowQuoteState,
} from "./useProductImageQuotes";

const scope: QuoteScope = {
  userId: "user-1", productId: "product-1", provider: "higgsfield", connectionId: "conn-1", modelId: "model-a",
};

let quoteSequence = 0;
function reply(credits: number | null, expiresInMs = 60_000) {
  return {
    id: `quote-${++quoteSequence}`,
    credits,
    adjusted: [],
    expiresAt: new Date(Date.now() + expiresInMs).toISOString(),
  };
}

function row(rowId: string, revision: number, prompt: string, provider = "higgsfield"): QuoteRowInput {
  return {
    rowId, revision,
    input: prompt ? { model: "model-a", prompt, settings: {}, ...(provider === "atlascloud" ? { productId: "product-1" } : {}) } : null,
  };
}

function ready(quote: Partial<RowQuoteState["quote"]> & { id: string }): RowQuoteState {
  return { revision: 0, key: "key", phase: "ready", quote: { credits: 1, adjusted: [], expiresAt: new Date(Date.now() + 60_000).toISOString(), ...quote } };
}

beforeEach(() => {
  quoteSequence = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("quote key canonicalization", () => {
  it("sorts object keys, preserves array order and rejects unusable inputs", () => {
    expect(stableStringify({ b: 1, a: [2, 1] })).toBe(stableStringify({ a: [2, 1], b: 1 }));
    expect(stableStringify({ a: [2, 1] })).not.toBe(stableStringify({ a: [1, 2] }));
    expect(canonicalQuoteKey(scope, "r1", { model: "m", prompt: "p", settings: {} }))
      .toBe(canonicalQuoteKey(scope, "r1", { settings: {}, prompt: "p", model: "m" }));
    expect(canonicalQuoteKey(scope, "r1", null)).toBe("");
    expect(canonicalQuoteKey(scope, "r2", { model: "m" }))
      .not.toBe(canonicalQuoteKey(scope, "r1", { model: "m" }));
  });
});

describe("exact decimal totals", () => {
  it("sums without floating point drift and preserves wire numbers", () => {
    expect(sumCredits([0])).toBe("0");
    expect(sumCredits([])).toBe("0");
    expect(sumCredits([0.1, 0.2])).toBe("0.3");
    expect(sumCredits([2, 2.5])).toBe("4.5");
    expect(sumCredits([3, 3, 3])).toBe("9");
    expect(sumCredits([2.5, 0.25, 0.25])).toBe("3");
    expect(sumCredits([1e21])).toBe("1000000000000000000000");
    expect(sumCredits([0.1, 0.7])).toBe("0.8");
    expect(compareDecimal("50", "50")).toBe(0);
    expect(compareDecimal("50.01", "50")).toBe(1);
    expect(compareDecimal("3", "50")).toBe(-1);
    expect(compareDecimal("49.999", "50")).toBe(-1);
  });

  it("classifies totals: incomplete, estimating, blocked and unknown prices", () => {
    const two = [row("r1", 0, "a"), row("r2", 0, "b")];
    expect(quoteTotals([row("r1", 0, "")], { r1: { revision: 0, key: "", phase: "incomplete" } }, "higgsfield").kind).toBe("incomplete");
    expect(quoteTotals(two, {}, "higgsfield").kind).toBe("incomplete");
    const waiting = {
      r1: { revision: 0, key: "k", phase: "waiting" } as RowQuoteState,
      r2: { revision: 0, key: "k", phase: "fetching" } as RowQuoteState,
    };
    expect(quoteTotals(two, waiting, "higgsfield").kind).toBe("estimating");
    const errored = {
      r1: { revision: 0, key: "k", phase: "error", errorCode: "provider_unavailable" } as RowQuoteState,
      r2: { revision: 0, key: "k", phase: "error", errorCode: "provider_unavailable" } as RowQuoteState,
    };
    expect(quoteTotals(two, errored, "higgsfield").kind).toBe("unavailable");
    const duplicate = {
      r1: ready({ id: "quote-dup", credits: 2 }),
      r2: ready({ id: "quote-dup", credits: 2 }),
    };
    expect(quoteTotals(two, duplicate, "higgsfield").kind).toBe("unavailable");
    const nullPrices = {
      r1: ready({ id: "quote-a", credits: null }),
      r2: ready({ id: "quote-b", credits: null }),
    };
    // Higgsfield null prices block; Atlas null prices enable an unknown total with the row count.
    expect(quoteTotals(two, nullPrices, "higgsfield")).toEqual({ kind: "unavailable" });
    expect(quoteTotals(two, nullPrices, "atlascloud")).toEqual({ kind: "unknown", count: 2 });
    const priced = {
      r1: ready({ id: "quote-a", credits: 0.1 }),
      r2: ready({ id: "quote-b", credits: 0.2 }),
    };
    expect(quoteTotals(two, priced, "higgsfield")).toEqual({ kind: "ready", total: "0.3" });
    const stale = {
      r1: ready({ id: "quote-a", credits: 3 }),
      r2: ready({ id: "quote-b", credits: 3, expiresAt: new Date(Date.now()).toISOString() }),
    };
    expect(quoteTotals(two, stale, "higgsfield").kind).toBe("estimating");
  });
});

describe("useProductImageQuotes", () => {
  function renderQuotes(initialRows: QuoteRowInput[], active = true, strict = false) {
    const request = vi.fn(async (_body: unknown, _signal?: AbortSignal) => reply(3));
    const view = renderHook(
      ({ rows }: { rows: QuoteRowInput[] }) => useProductImageQuotes({
        request, scope, rows, active,
      }),
      {
        initialProps: { rows: initialRows },
        wrapper: strict ? StrictMode : undefined,
      },
    );
    return { request, ...view };
  }

  it("prices each changed row exactly once after the idle window", async () => {
    vi.useFakeTimers();
    const rows = [row("r1", 0, "first"), row("r2", 0, "second")];
    const { request, result, rerender } = renderQuotes(rows);
    await act(async () => { await vi.advanceTimersByTimeAsync(productImageQuoteDebounceMs - 1); });
    expect(request).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(request).toHaveBeenCalledTimes(2);
    expect([...request.mock.calls.map(([body]) => (body as { prompt: string }).prompt)].sort())
      .toEqual(["first", "second"]);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(result.current.states.r1.phase).toBe("ready");
    expect(result.current.states.r2.quote?.credits).toBe(3);

    // Editing one row reprices only that row; the untouched sibling keeps its price and timer.
    rerender({ rows: [row("r1", 1, "first!"), rows[1]] });
    await act(async () => { await vi.advanceTimersByTimeAsync(productImageQuoteDebounceMs - 1); });
    expect(request).toHaveBeenCalledTimes(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(request).toHaveBeenCalledTimes(3);
    expect((request.mock.calls[2][0] as { prompt: string }).prompt).toBe("first!");
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(result.current.states.r1.quote?.id).not.toBe(result.current.states.r2.quote?.id);
  });

  it("collapses A-B-A edits into one request for the final revision", async () => {
    vi.useFakeTimers();
    const { request, rerender } = renderQuotes([row("r1", 0, "a")]);
    rerender({ rows: [row("r1", 1, "b")] });
    rerender({ rows: [row("r1", 2, "a")] });
    await act(async () => { await vi.advanceTimersByTimeAsync(productImageQuoteDebounceMs + 10); });
    expect(request).toHaveBeenCalledTimes(1);
    expect((request.mock.calls[0][0] as { prompt: string }).prompt).toBe("a");
  });

  it("accepts only the reply for the current row revision and aborts replaced requests", async () => {
    vi.useFakeTimers();
    const signals: AbortSignal[] = [];
    let releaseFirst: (value: unknown) => void = () => {};
    const request = vi.fn((_body: unknown, signal?: AbortSignal) => {
      signals.push(signal!);
      return signals.length === 1
        ? new Promise((resolve) => { releaseFirst = resolve; })
        : Promise.resolve(reply(9));
    });
    const view = renderHook(({ rows }: { rows: QuoteRowInput[] }) => useProductImageQuotes({
      request, scope, rows, active: true,
    }), { initialProps: { rows: [row("r1", 0, "stale")] } });
    await act(async () => { await vi.advanceTimersByTimeAsync(productImageQuoteDebounceMs); });
    expect(view.result.current.states.r1.phase).toBe("fetching");
    view.rerender({ rows: [row("r1", 1, "fresh")] });
    await act(async () => { await vi.advanceTimersByTimeAsync(productImageQuoteDebounceMs); });
    expect(signals[0].aborted).toBe(true);
    expect(signals[1].aborted).toBe(false);
    // The stale reply resolves despite the abort but must never win.
    await act(async () => { releaseFirst(reply(99)); await vi.advanceTimersByTimeAsync(0); });
    expect(view.result.current.states.r1.phase).toBe("ready");
    expect(view.result.current.states.r1.quote?.credits).toBe(9);
  });

  it("ignores a rejection arriving after a newer quote succeeded", async () => {
    vi.useFakeTimers();
    let rejectOld!: (error: Error) => void;
    const request = vi.fn<() => Promise<unknown>>()
      .mockImplementationOnce(() => new Promise((_, reject) => { rejectOld = reject; }))
      .mockImplementationOnce(async () => reply(8));
    const view = renderHook(({ revision }) => useProductImageQuotes({
      request, scope, rows: [row("r1", revision, "same")], active: true,
    }), { initialProps: { revision: 0 } });
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    view.rerender({ revision: 1 });
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    await act(async () => { rejectOld(new Error("aborted")); });
    expect(view.result.current.states.r1).toMatchObject({ phase: "ready", quote: { credits: 8 } });
  });

  it("ignores a late response from the previous opening with identical input", async () => {
    vi.useFakeTimers();
    const rows = [row("r1", 0, "same")];
    let finish!: (value: unknown) => void;
    const request = vi.fn<() => Promise<unknown>>()
      .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
      .mockImplementationOnce(async () => reply(2));
    const view = renderHook(({ active }) => useProductImageQuotes({ request, scope, rows, active }),
      { initialProps: { active: true } });
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    view.rerender({ active: false });
    view.rerender({ active: true });
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    await act(async () => { finish(reply(90)); });
    expect(view.result.current.states.r1.quote?.credits).toBe(2);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("turns a quote inside the refresh margin into an explicit error without looping", async () => {
    vi.useFakeTimers();
    const request = vi.fn(async () => reply(2, 4900));
    const { result } = renderHook(() => useProductImageQuotes({
      request, scope, rows: [row("r1", 0, "test")], active: true,
    }));
    await act(async () => { await vi.advanceTimersByTimeAsync(9000); });
    expect(result.current.states.r1.errorCode).toBe("quote_expired");
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("discards malformed and stale replies as row errors without retrying", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const request = vi.fn(async () => {
      calls += 1;
      if (calls === 1) return { id: "", credits: 3, adjusted: [], expiresAt: new Date().toISOString() };
      if (calls === 2) return { id: "quote-x", credits: "3", adjusted: [], expiresAt: new Date().toISOString() };
      return { id: "quote-y", credits: 3, adjusted: [], expiresAt: new Date(Date.now() - 1000).toISOString() };
    });
    const { result, rerender } = renderHook(({ rows }: { rows: QuoteRowInput[] }) => useProductImageQuotes({
      request, scope, rows, active: true,
    }), { initialProps: { rows: [row("r1", 0, "one")] } });
    for (let round = 0; round < 3; round++) {
      await act(async () => { await vi.advanceTimersByTimeAsync(productImageQuoteDebounceMs); });
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(result.current.states.r1.phase).toBe("error");
      // No automatic retry: each later round only moves after an explicit new revision or retry.
      expect(result.current.states.r1.errorCode).toBe(round === 2 ? "quote_expired" : "invalid_response");
      expect(request).toHaveBeenCalledTimes(round + 1);
      if (round < 2) rerender({ rows: [row("r1", round + 1, `edit-${round}`)] });
    }
    expect(request).toHaveBeenCalledTimes(3);
    // The stale-expiry reply reports as an expired quote.
    await act(async () => { result.current.retry("r1"); await vi.advanceTimersByTimeAsync(0); });
    expect(request).toHaveBeenCalledTimes(4);
    expect(result.current.states.r1.errorCode).toBe("quote_expired");
  });

  it("refreshes a ready quote once before expiry and reprices only failed rows on retry", async () => {
    vi.useFakeTimers();
    let failing = true;
    const request = vi.fn(async () => {
      if (failing) throw new Error("provider_unavailable");
      return reply(4, 30_000);
    });
    const { result } = renderHook(({ rows }: { rows: QuoteRowInput[] }) => useProductImageQuotes({
      request, scope, rows, active: true,
    }), { initialProps: { rows: [row("r1", 0, "a"), row("r2", 0, "b")] } });
    await act(async () => { await vi.advanceTimersByTimeAsync(productImageQuoteDebounceMs); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(result.current.states.r1.phase).toBe("error");
    expect(result.current.states.r2.phase).toBe("error");
    expect(request).toHaveBeenCalledTimes(2);

    failing = false;
    await act(async () => { result.current.retry("r1"); await vi.advanceTimersByTimeAsync(0); });
    expect(request).toHaveBeenCalledTimes(3);
    expect(result.current.states.r1.phase).toBe("ready");
    expect(result.current.states.r2.phase).toBe("error");

    // The ready quote refreshes once at expiry minus five seconds, not before.
    await act(async () => { await vi.advanceTimersByTimeAsync(24_999); });
    expect(request).toHaveBeenCalledTimes(3);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(request).toHaveBeenCalledTimes(4);
    expect(result.current.states.r1.phase).toBe("ready");
    expect(result.current.states.r2.phase).toBe("error");
  });

  it("adds no duplicate requests under Strict Mode or repeated renders", async () => {
    vi.useFakeTimers();
    const rows = [row("r1", 0, "only")];
    const { request, rerender } = renderQuotes(rows, true, true);
    rerender({ rows: [...rows] });
    rerender({ rows: [...rows] });
    await act(async () => { await vi.advanceTimersByTimeAsync(productImageQuoteDebounceMs + 50); });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("stops everything while inactive and reprices from scratch on reactivation", async () => {
    vi.useFakeTimers();
    const request = vi.fn(async (_body: unknown, _signal?: AbortSignal) => reply(3));
    const { result, rerender } = renderHook(
      ({ rows, active }: { rows: QuoteRowInput[]; active: boolean }) => useProductImageQuotes({
        request, scope, rows, active,
      }),
      { initialProps: { rows: [row("r1", 0, "a")], active: true } },
    );
    await act(async () => { await vi.advanceTimersByTimeAsync(productImageQuoteDebounceMs); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(result.current.states.r1.phase).toBe("ready");

    // Deactivating stops timers, aborts in-flight work and forgets stale prices.
    rerender({ rows: [row("r1", 0, "a")], active: false });
    expect(result.current.states).toEqual({});
    const callsWhileActive = request.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(request.mock.calls.length).toBe(callsWhileActive);

    // Reactivation reprices from scratch instead of reusing a price that may have expired.
    rerender({ rows: [row("r1", 0, "a")], active: true });
    await act(async () => { await vi.advanceTimersByTimeAsync(productImageQuoteDebounceMs); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(result.current.states.r1.phase).toBe("ready");
    expect(request.mock.calls.length).toBe(callsWhileActive + 1);
  });
});

describe("transport signal pass-through", () => {
  it("forwards the abort signal to quote requests only", async () => {
    const signals: AbortSignal[] = [];
    const request = vi.fn((_body: unknown, signal?: AbortSignal) => {
      signals.push(signal!);
      return Promise.resolve(reply(2));
    });
    const { result } = renderHook(() => useProductImageQuotes({
      request, scope, rows: [row("r1", 0, "a")], active: true,
    }));
    await waitFor(() => expect(result.current.states.r1?.phase).toBe("ready"));
    expect(signals).toHaveLength(1);
    expect(signals[0]).toBeInstanceOf(AbortSignal);
  });
});
