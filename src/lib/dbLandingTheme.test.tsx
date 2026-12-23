import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PropsWithChildren } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  qk,
  useBulkUpdateLandingTheme,
  useCreateProduct,
  useUpdateProduct,
  type ProductInput,
} from "./db";

const sdk = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock("@/integrations/supabase/clientRuntime", () => ({ supabase: sdk }));
vi.mock("@/lib/logs", () => ({ logOperation: vi.fn() }));

type Row = Record<string, unknown>;
interface Write {
  row: Row;
  filters: [string, unknown][];
  inIds?: string[];
}
interface Chain {
  is(column: string, value: null): Chain;
  eq(column: string, value: unknown): Chain;
  in(column: string, ids: string[]): Chain;
  select(): Chain;
  single(): Promise<{ data: Row | null; error: unknown }>;
  maybeSingle(): Promise<{ data: Row | null; error: unknown }>;
  then(
    resolve: (value: { data: Row[]; error: unknown }) => unknown,
    reject: (reason: unknown) => unknown,
  ): Promise<unknown>;
}

const product = (id: string, brand: string, landing_theme = "") => ({
  id,
  brand,
  landing_theme,
  name: id,
  slug: id,
  price: 1,
});

/** In-memory stand-in for the products table that records every write. */
function setup(rows: Row[], options: { onRead?: (table: Map<string, Row>) => void } = {}) {
  const table = new Map(rows.map((row) => [row.id as string, { ...row }]));
  const writes: Write[] = [];
  const inserts: Row[] = [];
  const counts = { reads: 0 };
  let failure: { message: string } | null = null;

  sdk.from.mockImplementation((name: string) => {
    if (name !== "products") throw new Error(`Unexpected table ${name}`);
    let mode: "select" | "update" | "insert" = "select";
    let payload: Row = {};
    const filters: [string, unknown][] = [];
    let inIds: string[] | undefined;

    const execute = async (): Promise<{ data: Row[] | null; error: unknown }> => {
      if (failure) return { data: null, error: failure };
      if (mode === "insert") {
        inserts.push({ ...payload });
        const row = { id: `new-${inserts.length}`, ...payload };
        table.set(row.id, row);
        return { data: [{ ...row }], error: null };
      }
      const matched = [...table.values()].filter(
        (row) =>
          filters.every(([column, value]) => row[column] === value) &&
          (!inIds || inIds.includes(row.id as string)),
      );
      if (mode === "select") {
        counts.reads += 1;
        const snapshot = matched.map((row) => ({ ...row }));
        options.onRead?.(table);
        return { data: snapshot, error: null };
      }
      writes.push({ row: { ...payload }, filters: [...filters], inIds });
      const updated = matched.map((row) => {
        Object.assign(row, payload);
        return { ...row };
      });
      return { data: updated, error: null };
    };

    const chain: Chain = {
      is(column, value) {
        filters.push([column, value]);
        return chain;
      },
      eq(column, value) {
        filters.push([column, value]);
        return chain;
      },
      in(column, ids) {
        if (column !== "id") throw new Error(`Unexpected in(${column})`);
        inIds = ids;
        return chain;
      },
      select() {
        return chain;
      },
      single: () =>
        execute().then(({ data, error }) =>
          error || !data?.length
            ? { data: null, error: error ?? { code: "PGRST116", message: "no rows returned" } }
            : { data: data[0], error: null },
        ),
      maybeSingle: () => execute().then(({ data, error }) => ({ data: data?.[0] ?? null, error })),
      then: (resolve, reject) =>
        execute().then(({ data, error }) => resolve({ data: data ?? [], error }), reject),
    };
    return {
      select: () => chain,
      update: (row: Row) => {
        mode = "update";
        payload = row;
        return chain;
      },
      insert: (row: Row) => {
        mode = "insert";
        payload = row;
        return chain;
      },
    };
  });

  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return {
    table,
    writes,
    inserts,
    counts,
    client,
    wrapper,
    fail: (error: { message: string } | null) => {
      failure = error;
    },
  };
}

type Harness = ReturnType<typeof setup>;

function updateHook(h: Harness) {
  return renderHook(() => useUpdateProduct(), { wrapper: h.wrapper }).result;
}

function bulkHook(h: Harness) {
  return renderHook(() => useBulkUpdateLandingTheme(), { wrapper: h.wrapper }).result;
}

const newProduct = (brand: string, landingTheme: string) =>
  ({ brand, landingTheme, name: "New", sku: "SKU", tags: [], categoryIds: [] }) as unknown as ProductInput;

beforeEach(() => vi.clearAllMocks());

describe("single product style writes", () => {
  it("does not replay a stale price on a partial-save retry", async () => {
    const h = setup([{ ...product("p1", "flexitol"), price: 9, updated_at: "later" }]);
    const result = updateHook(h);
    await act(async () => {
      await expect(result.current.mutateAsync({
        id: "p1", patch: { price: 1 }, expectedUpdatedAt: "earlier",
      })).rejects.toMatchObject({ code: "PGRST116" });
      expect(h.table.get("p1")?.price).toBe(9);
    });
  });

  it("retains a plain database error message for inline category edits", async () => {
    const h = setup([product("p1", "flexitol")]);
    const result = updateHook(h);
    const error = { message: "Category no longer exists", code: "23503" };
    const from = sdk.from.getMockImplementation()!;
    sdk.from.mockImplementation(table => table === "product_categories"
      ? { select: () => ({ eq: async () => ({ data: null, error }) }) }
      : from(table));
    await act(async () => {
      await expect(result.current.mutateAsync({ id: "p1", patch: { categoryIds: ["missing"] } }))
        .rejects.toMatchObject({ code: "PRODUCT_SYNC_FAILED", message: error.message, cause: error });
    });
  });

  it.each(["product_categories", "tags"])("keeps committed autoplay available for retry if %s fails", async (table) => {
    const h = setup([{ ...product("p1", "flexitol"), slug: "balm", gallery_autoplay: null }]);
    const result = updateHook(h);
    const keys = ["p1", "balm"].map(qk.product);
    for (const key of keys) h.client.setQueryData(key, { id: "p1", galleryAutoplay: null, categoryIds: ["original"] });
    const patch = table === "tags" ? { tags: ["foot"] } : { categoryIds: ["foot"] };
    await act(async () => {
      await expect(result.current.mutateAsync({
        id: "p1", expectedAutoplay: null, patch: { galleryAutoplay: false, ...patch },
      })).rejects.toMatchObject({
        code: "PRODUCT_SYNC_FAILED", cause: expect.objectContaining({ message: `Unexpected table ${table}` }),
      });
      expect(h.table.get("p1")?.gallery_autoplay).toBe(false);
      for (const key of keys) {
        expect(h.client.getQueryData(key)).toMatchObject({ galleryAutoplay: false, categoryIds: ["original"] });
        expect(h.client.getQueryState(key)?.isInvalidated).toBe(true);
      }
      const cached = h.client.getQueryData<{ galleryAutoplay: boolean }>(keys[1])!;
      await result.current.mutateAsync({
        id: "p1", expectedAutoplay: cached.galleryAutoplay, patch: { galleryAutoplay: false },
      });
      expect(h.writes).toHaveLength(2);
    });
  });

  it("preserves isOfferRelease semantics during a guarded partial sync retry", async () => {
    const h = setup([{ ...product("p1", "flexitol"), slug: "balm", is_offer_release: false, updated_at: "2026-12-23T08:00:00Z" }]);
    const result = updateHook(h);
    const keys = ["p1", "balm"].map(qk.product);
    for (const key of keys) h.client.setQueryData(key, { id: "p1", isOfferRelease: false, categoryIds: ["original"] });
    await act(async () => {
      await expect(result.current.mutateAsync({
        id: "p1",
        expectedUpdatedAt: "2026-12-23T08:00:00Z",
        patch: { isOfferRelease: true, categoryIds: ["foot"] } as Partial<ProductInput>,
      })).rejects.toMatchObject({
        code: "PRODUCT_SYNC_FAILED",
        cause: expect.objectContaining({ message: "Unexpected table product_categories" }),
      });
      expect(h.table.get("p1")?.is_offer_release).toBe(true);
      for (const key of keys) {
        expect(h.client.getQueryData(key)).toMatchObject({ isOfferRelease: true, categoryIds: ["original"] });
        expect(h.client.getQueryState(key)?.isInvalidated).toBe(true);
      }
      // Retry without resupplying isOfferRelease omits the column and preserves true.
      await result.current.mutateAsync({
        id: "p1",
        expectedUpdatedAt: h.table.get("p1")?.updated_at as string,
        patch: { name: "Retried" },
      });
      expect(h.writes[1].row).not.toHaveProperty("is_offer_release");
      expect(h.table.get("p1")?.is_offer_release).toBe(true);
    });
  });

  it("writes explicit gallery overrides and refuses stale edits", async () => {
    const h = setup([{ ...product("p1", "flexitol"), gallery_autoplay: null }]);
    const result = updateHook(h);
    await act(async () => {
      const changed = await result.current.mutateAsync({
        id: "p1", expectedAutoplay: null, patch: { galleryAutoplay: false },
      });
      expect(changed.galleryAutoplay).toBe(false);
      await expect(result.current.mutateAsync({
        id: "p1", expectedAutoplay: null, patch: { galleryAutoplay: true },
      })).rejects.toMatchObject({ code: "PGRST116" });
      expect(h.table.get("p1")?.gallery_autoplay).toBe(false);
      await result.current.mutateAsync({ id: "p1", expectedAutoplay: false, patch: { galleryAutoplay: null } });
      expect(h.table.get("p1")?.gallery_autoplay).toBeNull();
    });
  });
  it("writes a Flexitol style to a Flexitol product", async () => {
    const h = setup([product("p1", "flexitol")]);
    const result = updateHook(h);
    await act(async () => {
      await result.current.mutateAsync({ id: "p1", patch: { landingTheme: "flexitol_aqua" } });
    });
    expect(h.writes).toEqual([
      { row: { landing_theme: "flexitol_aqua" }, filters: [["id", "p1"], ["brand", "flexitol"]], inIds: undefined },
    ]);
    expect(h.table.get("p1")?.landing_theme).toBe("flexitol_aqua");
  });

  it("refuses a Flexitol style for another brand without writing", async () => {
    const h = setup([product("k1", "kapiva")]);
    const result = updateHook(h);
    await act(async () => {
      await expect(
        result.current.mutateAsync({ id: "k1", patch: { landingTheme: "flexitol_aqua" } }),
      ).rejects.toThrow('Landing style "flexitol_aqua" is not available for brand "kapiva".');
    });
    expect(h.writes).toEqual([]);
  });

  it("refuses a style id that is not in the registry", async () => {
    const h = setup([product("p1", "flexitol")]);
    const result = updateHook(h);
    await act(async () => {
      await expect(
        result.current.mutateAsync({ id: "p1", patch: { landingTheme: "not_a_theme" } }),
      ).rejects.toThrow('Landing style "not_a_theme" is not available for brand "flexitol".');
    });
    expect(h.writes).toEqual([]);
  });

  it("refuses Gold on a Flexitol product when brand and style are saved together", async () => {
    const h = setup([product("k1", "kapiva", "gold_landing")]);
    const result = updateHook(h);
    await act(async () => {
      await expect(
        result.current.mutateAsync({ id: "k1", patch: { brand: "flexitol", landingTheme: "gold_landing" } }),
      ).rejects.toThrow('Landing style "gold_landing" is not available for brand "flexitol".');
    });
    expect(h.counts.reads).toBe(0);
    expect(h.writes).toEqual([]);
  });

  it("accepts a matching brand and style without reading the row", async () => {
    const h = setup([product("k1", "kapiva")]);
    const result = updateHook(h);
    await act(async () => {
      await result.current.mutateAsync({ id: "k1", patch: { brand: "flexitol", landingTheme: "flexitol_routine" } });
    });
    expect(h.counts.reads).toBe(0);
    expect(h.writes).toEqual([
      { row: { brand: "flexitol", landing_theme: "flexitol_routine" }, filters: [["id", "k1"]], inIds: undefined },
    ]);
  });

  it("clears a style the new brand cannot use when only the brand changes", async () => {
    const h = setup([product("p1", "flexitol", "flexitol_aqua")]);
    const result = updateHook(h);
    await act(async () => {
      await result.current.mutateAsync({ id: "p1", patch: { brand: "kapiva" } });
    });
    expect(h.writes).toEqual([
      { row: { brand: "kapiva", landing_theme: "" }, filters: [["id", "p1"], ["landing_theme", "flexitol_aqua"]], inIds: undefined },
    ]);
    expect(h.table.get("p1")?.landing_theme).toBe("");
  });

  it("keeps a style the new brand can still use when only the brand changes", async () => {
    const h = setup([product("k1", "kapiva", "gold_landing")]);
    const result = updateHook(h);
    await act(async () => {
      await result.current.mutateAsync({ id: "k1", patch: { brand: "nada" } });
    });
    expect(h.writes).toEqual([
      { row: { brand: "nada" }, filters: [["id", "k1"], ["landing_theme", "gold_landing"]], inIds: undefined },
    ]);
    expect(h.table.get("k1")?.landing_theme).toBe("gold_landing");
  });

  it("does not move a product if a concurrent style change invalidates the read", async () => {
    const h = setup([product("p1", "flexitol")], {
      onRead: (table) => { table.get("p1")!.landing_theme = "flexitol_aqua"; },
    });
    const result = updateHook(h);
    await act(async () => {
      await expect(result.current.mutateAsync({ id: "p1", patch: { brand: "kapiva" } }))
        .rejects.toThrow("no rows returned");
    });
    expect(h.table.get("p1")).toMatchObject({ brand: "flexitol", landing_theme: "flexitol_aqua" });
  });

  it("writes nothing when the product has left the brand since it was read", async () => {
    const h = setup([product("p1", "flexitol")], {
      onRead: (table) => {
        table.get("p1")!.brand = "kapiva";
      },
    });
    const result = updateHook(h);
    await act(async () => {
      await expect(
        result.current.mutateAsync({ id: "p1", patch: { landingTheme: "flexitol_aqua" } }),
      ).rejects.toThrow("no rows returned");
    });
    expect(h.writes).toEqual([
      { row: { landing_theme: "flexitol_aqua" }, filters: [["id", "p1"], ["brand", "flexitol"]], inIds: undefined },
    ]);
    expect(h.table.get("p1")?.landing_theme).toBe("");
  });

  it("refuses to create a product with a style its brand cannot use", async () => {
    const h = setup([]);
    const { result } = renderHook(() => useCreateProduct(), { wrapper: h.wrapper });
    await act(async () => {
      await expect(result.current.mutateAsync(newProduct("kapiva", "flexitol_quick"))).rejects.toThrow(
        'Landing style "flexitol_quick" is not available for brand "kapiva".',
      );
    });
    expect(h.inserts).toEqual([]);
  });

  it("creates a product with a style its brand can use", async () => {
    const h = setup([]);
    const { result } = renderHook(() => useCreateProduct(), { wrapper: h.wrapper });
    await act(async () => {
      await result.current.mutateAsync(newProduct("flexitol", "flexitol_quick"));
    });
    expect(h.inserts).toEqual([
      { brand: "flexitol", landing_theme: "flexitol_quick", name: "New", sku: "SKU", tags: [], category_id: null },
    ]);
  });
});

describe("bulk style update", () => {
  it("sends one brand-filtered update for the listed ids only", async () => {
    const h = setup([product("f1", "flexitol"), product("f2", "flexitol"), product("k1", "kapiva")]);
    const result = bulkHook(h);
    let outcome: { requested: number; updated: number } | undefined;
    await act(async () => {
      outcome = await result.current.mutateAsync({ ids: ["f1", "f2"], brand: "flexitol", theme: "flexitol_aqua" });
    });
    expect(h.writes).toEqual([
      { row: { landing_theme: "flexitol_aqua" }, filters: [["brand", "flexitol"]], inIds: ["f1", "f2"] },
    ]);
    expect(outcome).toEqual({ requested: 2, updated: 2 });
    expect(h.table.get("f1")?.landing_theme).toBe("flexitol_aqua");
    expect(h.table.get("f2")?.landing_theme).toBe("flexitol_aqua");
    expect(h.table.get("k1")?.landing_theme).toBe("");
  });

  it("leaves a listed product of another brand untouched and reports the shortfall", async () => {
    const h = setup([product("f1", "flexitol"), product("k1", "kapiva")]);
    const result = bulkHook(h);
    let outcome: { requested: number; updated: number } | undefined;
    await act(async () => {
      outcome = await result.current.mutateAsync({ ids: ["f1", "k1"], brand: "flexitol", theme: "flexitol_routine" });
    });
    expect(outcome).toEqual({ requested: 2, updated: 1 });
    expect(h.table.get("k1")?.landing_theme).toBe("");
  });

  it("counts a repeated id once", async () => {
    const h = setup([product("f1", "flexitol"), product("f2", "flexitol")]);
    const result = bulkHook(h);
    let outcome: { requested: number; updated: number } | undefined;
    await act(async () => {
      outcome = await result.current.mutateAsync({ ids: ["f1", "f1", "f2"], brand: "flexitol", theme: "" });
    });
    expect(h.writes[0].inIds).toEqual(["f1", "f2"]);
    expect(outcome).toEqual({ requested: 2, updated: 2 });
  });

  it("refuses a style the brand cannot use and sends no write", async () => {
    const h = setup([product("k1", "kapiva"), product("k2", "kapiva")]);
    const result = bulkHook(h);
    await act(async () => {
      await expect(
        result.current.mutateAsync({ ids: ["k1", "k2"], brand: "kapiva", theme: "flexitol_aqua" }),
      ).rejects.toThrow('Landing style "flexitol_aqua" is not available for brand "kapiva".');
    });
    expect(h.writes).toEqual([]);
  });

  it("refuses an empty selection", async () => {
    const h = setup([product("f1", "flexitol")]);
    const result = bulkHook(h);
    await act(async () => {
      await expect(
        result.current.mutateAsync({ ids: [], brand: "flexitol", theme: "flexitol_aqua" }),
      ).rejects.toThrow("No products selected.");
    });
    expect(h.writes).toEqual([]);
  });

  it("reports a database failure", async () => {
    const h = setup([product("f1", "flexitol")]);
    h.fail({ message: "write denied" });
    const result = bulkHook(h);
    await act(async () => {
      await expect(
        result.current.mutateAsync({ ids: ["f1"], brand: "flexitol", theme: "flexitol_aqua" }),
      ).rejects.toThrow("write denied");
    });
  });

  it.each([
    ["a complete update", null],
    ["a database failure", { message: "write denied" }],
  ])("refreshes the product queries after %s", async (_label, error) => {
    const h = setup([product("f1", "flexitol")]);
    h.fail(error);
    const invalidate = vi.spyOn(h.client, "invalidateQueries");
    const result = bulkHook(h);
    await act(async () => {
      await result.current.mutateAsync({ ids: ["f1"], brand: "flexitol", theme: "flexitol_aqua" }).catch(() => {});
    });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["products"] });
  });
});
