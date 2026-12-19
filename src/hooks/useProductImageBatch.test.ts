import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  productImageRunStorageKey, useProductImageBatch, type Offer, type Run,
} from "./useProductImageBatch";

const provider = "higgsfield";
const userId = "user-1";
const productId = "product-1";
const key = productImageRunStorageKey(userId, productId, provider);

function offer(count = 1, overrides: Partial<Offer> = {}): Offer {
  return {
    items: Array.from({ length: count }, (_unused, index) => ({
      rowId: `row-${index + 1}`,
      quoteId: `quote-${index + 1}`,
      credits: 2,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    })),
    consent: "consent-key",
    total: String(count * 2),
    ...overrides,
  };
}

const texts = (run: Offer) => Object.fromEntries(run.items.map((item) => [item.rowId, `text-${item.rowId}`]));

beforeEach(() => {
  sessionStorage.clear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

function mount(providerName = provider, productIdArg = productId) {
  const request = vi.fn<(body: unknown) => Promise<unknown>>(async () => ({ results: [] }));
  const view = renderHook(() => useProductImageBatch({ userId, productId: productIdArg, provider: providerName, request }));
  return { request, ...view };
}

describe("confirmation lock", () => {
  it("holds one synchronous pending offer and releases it on cancel", () => {
    const { result } = mount();
    const frozen = offer(2);
    expect(result.current.beginConfirmation(frozen)).toBe(true);
    expect(result.current.beginConfirmation(offer(1))).toBe(false);
    act(() => result.current.cancelConfirmation());
    expect(result.current.beginConfirmation(offer(1))).toBe(true);
  });

  it("never opens a second lock while a run is active or dispatch is in flight", async () => {
    const { result, request } = mount();
    let release: (value: unknown) => void = () => {};
    request.mockImplementation(() => new Promise((resolve) => { release = resolve; }));
    const frozen = offer(1);
    act(() => { result.current.dispatch(frozen, frozen, texts(frozen)); });
    expect(result.current.beginConfirmation(offer(1))).toBe(false);
    act(() => { result.current.dispatch(offer(1), offer(1), {}); });
    expect(request).toHaveBeenCalledTimes(1);
    await act(async () => { release({ results: [] }); });
  });
});

describe("dispatch", () => {
  it("rejects stale, duplicate and provider-incompatible prices at the last spending check", () => {
    const { result, request } = mount();
    const draft = offer(2);
    const [first, second] = draft.items;
    for (const changed of [
      { ...second, credits: null }, { ...second, credits: -1 }, { ...second, credits: NaN },
      { ...second, quoteId: first.quoteId.toUpperCase() }, { ...second, rowId: first.rowId },
      { ...second, expiresAt: "invalid" }, { ...second, expiresAt: new Date(Date.now() + 4000).toISOString() },
    ]) {
      const frozen = { ...draft, items: [first, changed] };
      expect(result.current.dispatch(frozen, frozen, {})).toBe(false);
    }
    expect(request).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(key)).toBeNull();
  });

  it("persists the manifest before the network call and answers once per click", async () => {
    const { result, request } = mount();
    let release: (value: unknown) => void = () => {};
    request.mockImplementation(() => new Promise((resolve) => { release = resolve; }));
    const frozen = offer(2);
    const rebuilt = { ...frozen, items: frozen.items.map((item) => ({ ...item })) };
    let accepted = false;
    act(() => { accepted = result.current.dispatch(frozen, rebuilt, texts(frozen)); });
    expect(accepted).toBe(true);
    // Manifest persisted before network I/O, with only IDs, times and states.
    const stored = JSON.parse(sessionStorage.getItem(key)!);
    expect(stored.version).toBe(1);
    expect(stored.rows.map((row: Record<string, string>) => row.state)).toEqual(["pending", "pending"]);
    expect(JSON.stringify(stored)).not.toContain("text-row-1");
    expect(stored.rows[0].quoteId).toBe("quote-1");
    // Same-turn double activation cannot send a second envelope.
    act(() => { result.current.dispatch(frozen, rebuilt, texts(frozen)); });
    expect(request).toHaveBeenCalledTimes(1);
    await act(async () => {
      release({
        results: frozen.items.map((item) => ({ id: item.quoteId, outcome: "job", job: { id: item.quoteId, status: "running", outputs: [] } })),
      });
    });
    await waitFor(() => expect(result.current.run?.rows.every((row) => row.state === "job")).toBe(true));
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("releases to the draft unspent when the rebuilt offer mismatches", async () => {
    const { result, request } = mount();
    const frozen = offer(1);
    // Begin a confirmation, then let a quote reprice before the confirm handler runs.
    expect(result.current.beginConfirmation(frozen)).toBe(true);
    const repriced = offer(1, { items: [{ ...frozen.items[0], quoteId: "quote-repriced" }] });
    let accepted = false;
    act(() => { accepted = result.current.dispatch(frozen, repriced, texts(frozen)); });
    expect(accepted).toBe(false);
    expect(request).not.toHaveBeenCalled();
    expect(result.current.run).toBeNull();
    // The lock was released, so a fresh confirmation is possible.
    expect(result.current.beginConfirmation(frozen)).toBe(true);
  });

  it("rejects dispatching with a missing rebuilt offer or expired quotes", async () => {
    const { result, request } = mount();
    const expired = offer(1, {
      items: [{ rowId: "row-1", quoteId: "quote-1", credits: 2, expiresAt: new Date(Date.now() - 1000).toISOString() }],
    });
    act(() => { expect(result.current.dispatch(expired, expired, {})).toBe(false); });
    act(() => { expect(result.current.beginConfirmation(expired)).toBe(true); });
    act(() => { expect(result.current.dispatch(expired, null, {})).toBe(false); });
    expect(request).not.toHaveBeenCalled();
    expect(result.current.run).toBeNull();
  });

  it("caps envelopes at eight items", async () => {
    const { result, request } = mount();
    const nine = offer(9);
    act(() => { expect(result.current.dispatch(nine, nine, {})).toBe(false); });
    expect(request).not.toHaveBeenCalled();
    expect(result.current.run).toBeNull();
  });

  it("marks every row uncertain on transport failure, keeps the manifest and never retries", async () => {
    const { result, request } = mount();
    request.mockRejectedValue(new Error("transport failure"));
    const frozen = offer(2);
    act(() => { result.current.dispatch(frozen, frozen, texts(frozen)); });
    await waitFor(() => expect(result.current.run?.rows.every((row) => row.state === "uncertain")).toBe(true));
    expect(request).toHaveBeenCalledTimes(1);
    const stored = JSON.parse(sessionStorage.getItem(key)!);
    expect(stored.rows.map((row: Record<string, string>) => row.state)).toEqual(["uncertain", "uncertain"]);
    expect(stored.rows.map((row: Record<string, string>) => row.quoteId)).toEqual(["quote-1", "quote-2"]);
    // No automatic replay: another dispatch is possible only through a fresh confirmation.
    act(() => { expect(result.current.beginConfirmation(frozen)).toBe(false); });
  });

  it("reconciles mixed outcomes and treats missing, duplicated or malformed results as uncertain", async () => {
    const { result, request } = mount();
    request.mockImplementation(async (body: { items: { id: string }[] }) => ({
      results: [
        { id: body.items[0].id, outcome: "job", job: { id: body.items[0].id, status: "running", outputs: [] } },
        { id: body.items[1].id, outcome: "refused", code: "quote_expired" },
        // item 3 missing, item 4 duplicated, item 5 malformed job, item 6 wrong job id, item 7 unknown code shape
        { id: body.items[3].id, outcome: "job", job: { id: body.items[3].id, status: "running", outputs: [] } },
        { id: body.items[3].id, outcome: "job", job: { id: body.items[3].id, status: "running", outputs: [] } },
        { id: body.items[4].id, outcome: "job", job: "not-a-job" },
        { id: body.items[5].id, outcome: "job", job: { id: "someone-else", status: "running", outputs: [] } },
        { id: body.items[6].id, outcome: "refused", code: "" },
      ],
    }));
    const frozen = offer(7);
    act(() => { result.current.dispatch(frozen, frozen, texts(frozen)); });
    await waitFor(() => expect(result.current.run?.rows.every((row) => row.state !== "pending")).toBe(true));
    const states = result.current.run!.rows.map((row) => ({ state: row.state, code: row.code }));
    expect(states[0]).toEqual({ state: "job", code: undefined });
    expect(states[1]).toEqual({ state: "refused", code: "quote_expired" });
    expect(states[2].state).toBe("uncertain");
    expect(states[3].state).toBe("uncertain");
    expect(states[4].state).toBe("uncertain");
    expect(states[5].state).toBe("uncertain");
    expect(states[6].state).toBe("uncertain");
    expect(result.current.submitting).toBe(false);
  });
});

describe("manifest persistence", () => {
  it("restores a valid manifest and keeps in-memory state when storage fails", () => {
    const run: Run = {
      rows: [{ rowId: "row-1", quoteId: "kept-job", startedAt: 12, state: "job", jobId: "kept-job" }],
    };
    sessionStorage.setItem(key, JSON.stringify({ version: 1, rows: run.rows }));
    expect(mount().result.current.run).toEqual(run);

    // A fresh scope with unavailable storage keeps the in-memory run and warns instead.
    const second = mount(provider, "product-without-storage");
    second.request.mockImplementation(() => new Promise(() => {}));
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    const frozen = offer(1);
    act(() => { second.result.current.dispatch(frozen, frozen, {}); });
    expect(second.result.current.run).not.toBeNull();
    expect(second.result.current.run!.rows[0].state).toBe("pending");
    expect(second.result.current.run?.storageUnavailable).toBe(true);
    expect(console.warn).toHaveBeenCalledWith("Run manifest storage unavailable");
  });

  it("ignores corrupt, wrong-version and oversized manifests", () => {
    sessionStorage.setItem(key, "not-json{");
    expect(mount().result.current.run).toBeNull();
    sessionStorage.setItem(key, JSON.stringify({ version: 2, rows: [] }));
    expect(mount().result.current.run).toBeNull();
    sessionStorage.setItem(key, JSON.stringify({
      version: 1,
      rows: Array.from({ length: 9 }, (_unused, index) => ({
        rowId: `row-${index}`, quoteId: `quote-${index}`, startedAt: 1, state: "uncertain",
      })),
    }));
    expect(mount().result.current.run).toBeNull();
    sessionStorage.setItem(key, JSON.stringify({ version: 1, rows: [{ rowId: "row-1", quoteId: "q", startedAt: "x", state: "job" }] }));
    expect(mount().result.current.run).toBeNull();
    sessionStorage.setItem(key, JSON.stringify({ version: 1, rows: [{ rowId: "row-1", quoteId: "q", startedAt: 1, state: "exploded" }] }));
    expect(mount().result.current.run).toBeNull();
  });

  it("scopes the manifest by user, product and provider", () => {
    sessionStorage.setItem(key, JSON.stringify({
      version: 1, rows: [{ rowId: "row-1", quoteId: "kept-job", startedAt: 12, state: "job", jobId: "kept-job" }],
    }));
    expect(mount(provider, "other-product").result.current.run).toBeNull();
    expect(mount("atlascloud").result.current.run).toBeNull();
    expect(mount("user-2").result.current.run).toBeNull();
    expect(mount().result.current.run).not.toBeNull();
  });

  it("clears storage on reset and refuses to reset mid-flight", async () => {
    const { result, request } = mount();
    let release: (value: unknown) => void = () => {};
    request.mockImplementation(() => new Promise((resolve) => { release = resolve; }));
    const frozen = offer(1);
    act(() => { result.current.dispatch(frozen, frozen, texts(frozen)); });
    expect(sessionStorage.getItem(key)).not.toBeNull();
    act(() => { result.current.resetRun(); });
    expect(sessionStorage.getItem(key)).not.toBeNull();
    await act(async () => { release({ results: [{ id: "quote-1", outcome: "uncertain" }] }); });
    await waitFor(() => expect(result.current.submitting).toBe(false));
    act(() => { result.current.resetRun(); });
    expect(sessionStorage.getItem(key)).toBeNull();
    expect(result.current.run).toBeNull();
  });
});
