import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PropsWithChildren } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  qk,
  useCreateProduct,
  useOfferReleaseProducts,
  useProduct,
  useUpdateProduct,
  type ProductInput,
} from "./db";
import { isMissingOfferReleaseColumnError } from "./offerRelease";

const sdk = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock("@/integrations/supabase/clientRuntime", () => ({ supabase: sdk }));
vi.mock("@/lib/logs", () => ({ logOperation: vi.fn() }));

type Row = Record<string, unknown>;
type QueryCall = {
  table: string;
  mode: "select" | "update" | "insert";
  payload?: Row;
  filters: Array<[string, unknown]>;
  orders: Array<[string, { ascending?: boolean } | undefined]>;
  ranges: Array<[number, number]>;
  selectOpts?: unknown;
};

const baseRow = (id: string, overrides: Row = {}): Row => ({
  id,
  slug: id,
  brand: "flexitol",
  name: `Product ${id}`,
  category: "Foot Care",
  category_id: null,
  price: 5,
  original_price: null,
  short_description: "",
  long_description: "",
  main_image: `/img/${id}.png`,
  gallery: [],
  gallery_autoplay: null,
  ingredients: [],
  benefits: [],
  usage: "",
  size: "50ml",
  sku: `SKU-${id}`,
  stock_status: "in_stock",
  featured: false,
  tags: [],
  source_url: "",
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
  name_ar: "",
  category_ar: "",
  short_description_ar: "",
  long_description_ar: "",
  usage_ar: "",
  benefits_ar: [],
  ingredients_ar: [],
  landing_theme: "",
  landing_assets: {},
  is_offer_release: false,
  ...overrides,
});

function createHarness(
  initialRows: Row[],
  options: {
    error?: unknown;
    pageSize?: number;
    overrideRange?: (from: number, to: number, callIndex: number) => { data: Row[] | null; count?: number | null; error?: unknown };
  } = {},
) {
  const rows = new Map(initialRows.map((row) => [String(row.id), { ...row }]));
  const calls: QueryCall[] = [];
  let rangeCallIndex = 0;

  sdk.from.mockImplementation((table: string) => {
    if (table === "product_categories") {
      return {
        select: () => ({
          eq: async () => ({ data: [], error: null }),
          in: async () => ({ data: [], error: null }),
          then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve),
        }),
      };
    }
    if (table === "tags") {
      return {
        select: () => ({
          in: async () => ({ data: [], error: null }),
          then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve),
        }),
      };
    }
    const call: QueryCall = {
      table,
      mode: "select",
      filters: [],
      orders: [],
      ranges: [],
    };
    calls.push(call);

    const execute = async (): Promise<{ data: Row[] | null; count?: number | null; error?: unknown }> => {
      if (options.error) return { data: null, count: null, error: options.error };
      if (call.mode === "insert") {
        const created = baseRow(`created-${calls.length}`, call.payload);
        rows.set(String(created.id), created);
        return { data: [created], error: null };
      }
      if (call.mode === "update") {
        const matched = [...rows.values()].filter((row) =>
          call.filters.every(([col, val]) => row[col] === val),
        );
        const updated = matched.map((row) => {
          Object.assign(row, call.payload);
          return { ...row };
        });
        return { data: updated, error: null };
      }
      // select
      let matched = [...rows.values()].filter((row) =>
        call.filters.every(([col, val]) => row[col] === val),
      );
      if (call.orders.length) {
        matched = [...matched].sort((a, b) => {
          for (const [col, opts] of call.orders) {
            const av = String(a[col] ?? "");
            const bv = String(b[col] ?? "");
            if (av !== bv) return opts?.ascending === false ? bv.localeCompare(av) : av.localeCompare(bv);
          }
          return 0;
        });
      }
      const total = matched.length;
      if (call.ranges.length) {
        const [from, to] = call.ranges[call.ranges.length - 1];
        if (options.overrideRange) {
          return options.overrideRange(from, to, rangeCallIndex++);
        }
        const maxTake = options.pageSize ? Math.min(to - from + 1, options.pageSize) : to - from + 1;
        return { data: matched.slice(from, from + maxTake), count: total, error: null };
      }
      return { data: matched, count: total, error: null };
    };

    const chain = {
      select: (_cols?: string, opts?: unknown) => {
        call.selectOpts = opts;
        return chain;
      },
      eq: (col: string, val: unknown) => {
        call.filters.push([col, val]);
        return chain;
      },
      is: (col: string, val: unknown) => {
        call.filters.push([col, val]);
        return chain;
      },
      in: (col: string, vals: unknown[]) => {
        call.filters.push([col, vals]);
        return chain;
      },
      order: (col: string, opts?: { ascending?: boolean }) => {
        call.orders.push([col, opts]);
        return chain;
      },
      range: (from: number, to: number) => {
        call.ranges.push([from, to]);
        return chain;
      },
      single: () =>
        execute().then(({ data, error }) =>
          error || !data?.length
            ? { data: null, error: error ?? { code: "PGRST116", message: "no rows returned" } }
            : { data: data[0], error: null },
        ),
      maybeSingle: () =>
        execute().then(({ data, error }) => ({ data: data?.[0] ?? null, error })),
      then: (resolve: (v: unknown) => unknown, reject?: (r: unknown) => unknown) =>
        execute().then(resolve, reject),
    };

    return {
      select: (cols?: string, opts?: unknown) => {
        call.mode = "select";
        call.selectOpts = opts;
        void cols;
        return chain;
      },
      insert: (payload: Row) => {
        call.mode = "insert";
        call.payload = payload;
        return chain;
      },
      update: (payload: Row) => {
        call.mode = "update";
        call.payload = payload;
        return chain;
      },
    };
  });

  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { rows, calls, client, wrapper };
}

beforeEach(() => vi.clearAllMocks());

describe("isOfferRelease mapping and mutations (T004)", () => {
  it.each([
    [true, true],
    [false, false],
    [null, false],
    [undefined, false],
    ["true", false],
    [1, false],
  ])("maps raw is_offer_release=%j strictly via === true to %s", async (rawValue, expected) => {
    const uuid = "0b1c2d3e-0000-4000-8000-000000000001";
    const row = baseRow(uuid, { slug: "balm-slug", is_offer_release: rawValue });
    const h = createHarness([row]);

    const bySlug = renderHook(() => useProduct("balm-slug"), { wrapper: h.wrapper });
    await waitFor(() => expect(bySlug.result.current.isSuccess).toBe(true));
    expect(bySlug.result.current.data?.isOfferRelease).toBe(expected);

    const byId = renderHook(() => useProduct(uuid), { wrapper: h.wrapper });
    await waitFor(() => expect(byId.result.current.isSuccess).toBe(true));
    expect(byId.result.current.data?.isOfferRelease).toBe(expected);
  });

  it("sends explicit boolean is_offer_release on create", async () => {
    const h = createHarness([]);
    const { result } = renderHook(() => useCreateProduct(), { wrapper: h.wrapper });
    await act(async () => {
      await result.current.mutateAsync({
        brand: "flexitol",
        name: "Launch Item",
        sku: "SKU-L",
        tags: [],
        categoryIds: [],
        isOfferRelease: true,
      } as unknown as ProductInput);
      await result.current.mutateAsync({
        brand: "flexitol",
        name: "Regular Item",
        sku: "SKU-R",
        tags: [],
        categoryIds: [],
        isOfferRelease: false,
      } as unknown as ProductInput);
    });
    const inserts = h.calls.filter((c) => c.mode === "insert");
    expect(inserts).toHaveLength(2);
    expect(inserts[0].payload?.is_offer_release).toBe(true);
    expect(inserts[1].payload?.is_offer_release).toBe(false);
  });

  it("sends is_offer_release on update ONLY when supplied (including false) and omits when undefined", async () => {
    const h = createHarness([baseRow("p1", { is_offer_release: true })]);
    const { result } = renderHook(() => useUpdateProduct(), { wrapper: h.wrapper });
    await act(async () => {
      await result.current.mutateAsync({ id: "p1", patch: { name: "Renamed" } });
      await result.current.mutateAsync({ id: "p1", patch: { isOfferRelease: false } as Partial<ProductInput> });
      await result.current.mutateAsync({ id: "p1", patch: { isOfferRelease: true } as Partial<ProductInput> });
    });
    const updates = h.calls.filter((c) => c.mode === "update");
    expect(updates).toHaveLength(3);
    expect(updates[0].payload).not.toHaveProperty("is_offer_release");
    expect(updates[1].payload).toHaveProperty("is_offer_release", false);
    expect(updates[2].payload).toHaveProperty("is_offer_release", true);
  });

  it("does not invalidate or fake success on a rejected mutation", async () => {
    const h = createHarness([baseRow("p1")], {
      error: { code: "42501", message: "permission denied" },
    });
    const invalidate = vi.spyOn(h.client, "invalidateQueries");
    const { result } = renderHook(() => useUpdateProduct(), { wrapper: h.wrapper });
    await act(async () => {
      await expect(
        result.current.mutateAsync({ id: "p1", patch: { isOfferRelease: true } as Partial<ProductInput> }),
      ).rejects.toMatchObject({ code: "42501" });
    });
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("refreshes collection key via qk.products prefix invalidation without colliding with qk.product(id)", async () => {
    const h = createHarness([baseRow("p1", { is_offer_release: true })]);
    const collectionKey = ["products", "collection", "releases-sales"] as const;
    const detailKey = qk.product("p1");
    expect(collectionKey).not.toEqual(detailKey);

    h.client.setQueryData(collectionKey, []);
    h.client.setQueryData(detailKey, { id: "p1", isOfferRelease: false });

    const { result } = renderHook(() => useUpdateProduct(), { wrapper: h.wrapper });
    await act(async () => {
      await result.current.mutateAsync({ id: "p1", patch: { isOfferRelease: true } as Partial<ProductInput> });
    });
    expect(h.client.getQueryState(collectionKey)?.isInvalidated).toBe(true);
    expect(h.client.getQueryState(detailKey)?.isInvalidated).toBe(true);
  });
});

describe("useOfferReleaseProducts (T012)", () => {
  it("pages with .range(from, from + 499), { count: 'exact' }, created_at.asc/id.asc, deduplicates and filters invalid products", async () => {
    const p1 = baseRow("p1", { is_offer_release: true, created_at: "2026-12-01T00:00:00Z" });
    const p2 = baseRow("p2", { is_offer_release: true, created_at: "2026-12-02T00:00:00Z", brand: "kapiva" });
    const pDup = baseRow("p1", { is_offer_release: true, name: "Duplicate" });
    const pBadBrand = baseRow("bad-b", { is_offer_release: true, brand: "unknown_brand" });
    const pBlankName = baseRow("bad-n", { is_offer_release: true, name: "   " });
    const pBadSlug = baseRow("bad-s", { is_offer_release: true, slug: "a/b" });
    const pNonBool = baseRow("bad-f", { is_offer_release: "true" });

    const h = createHarness([p1, p2], {
      overrideRange: (from, _to, idx) => {
        if (idx === 0) return { data: [p1, pBadBrand, pBlankName], count: 7, error: null };
        expect(from).toBe(3);
        return { data: [pDup, pBadSlug, pNonBool, p2], count: 7, error: null };
      },
    });

    const { result } = renderHook(() => useOfferReleaseProducts(), { wrapper: h.wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data?.map((p) => p.id)).toEqual(["p1", "p2"]);
    expect(h.calls[0].selectOpts).toEqual({ count: "exact" });
    expect(h.calls[0].filters).toContainEqual(["is_offer_release", true]);
    expect(h.calls[0].orders).toEqual([
      ["created_at", { ascending: true }],
      ["id", { ascending: true }],
    ]);
    expect(h.calls[0].ranges).toEqual([[0, 499]]);
  });

  it("returns [] when count === 0 (checks rows.length >= count BEFORE page.length === 0)", async () => {
    const h = createHarness([], {
      overrideRange: () => ({ data: [], count: 0, error: null }),
    });
    const { result } = renderHook(() => useOfferReleaseProducts(), { wrapper: h.wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([]);
  });

  it("throws an incomplete read error when rows.length < count && page.length === 0", async () => {
    const h = createHarness([], {
      overrideRange: () => ({ data: [], count: 5, error: null }),
    });
    const { result } = renderHook(() => useOfferReleaseProducts(), { wrapper: h.wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
  });

  it.each([
    { code: "42703", message: "column products.is_offer_release does not exist" },
    { code: "PGRST204", message: "Could not find the 'is_offer_release' column of 'products' in the schema cache" },
  ])("returns [] ONLY on strict missing is_offer_release column error (%o)", async (error) => {
    const h = createHarness([], { error });
    const { result } = renderHook(() => useOfferReleaseProducts(), { wrapper: h.wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([]);
  });

  it.each([
    { code: "42501", message: "permission denied for table products" },
    { code: "403", message: "Forbidden" },
    { code: "42703", message: "column products.other_column does not exist" },
    { code: "PGRST204", message: "Could not find the 'is_offer_release' column of 'orders' in the schema cache" },
    { code: "500", message: "Internal Server Error" },
    { message: "Network request failed" },
  ])("propagates non-matching errors (%o)", async (error) => {
    const h = createHarness([], { error });
    const { result } = renderHook(() => useOfferReleaseProducts(), { wrapper: h.wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
  });

  it("isMissingOfferReleaseColumnError rejects 42703 on another table and accepts unqualified 42703 with HTTP 400", () => {
    expect(
      isMissingOfferReleaseColumnError(
        { status: 400, code: "42703", message: "column orders.is_offer_release does not exist" },
        { requireTableProducts: true },
      ),
    ).toBe(false);
    expect(
      isMissingOfferReleaseColumnError({
        code: "42703",
        message: "column orders.is_offer_release does not exist",
      }),
    ).toBe(false);
    expect(
      isMissingOfferReleaseColumnError(
        { status: 400, code: "42703", message: 'column "is_offer_release" does not exist' },
        { requireTableProducts: true },
      ),
    ).toBe(true);
  });
});
