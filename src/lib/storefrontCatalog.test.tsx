import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PropsWithChildren } from "react";
import { displayPolicy } from "../../server/catalog";
import { usePriceVisibility, useUpdateProduct } from "./db";

const sdk = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock("@/integrations/supabase/clientRuntime", () => ({ supabase: sdk }));
vi.mock("./logs", () => ({ logOperation: vi.fn() }));

function provider() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

describe("Published price visibility", () => {
  it.each([
    [undefined, false],
    [null, false],
    [{}, false],
    [{ global: true }, false],
    [{ global: false, brands: { kapiva: true } }, false],
    [{ global: false, brands: { kapiva: false } }, true],
    [{ global: false }, true],
  ] as const)("agrees before and after mount for %j", async (setting, expected) => {
    sdk.from.mockReturnValue({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({
        data: setting === undefined ? null : { value: setting }, error: null,
      }) }) }),
    });
    const settings = [{ key: "ecommerce_mode", value: { shoppingEnabled: true } },
      ...(setting === undefined ? [] : [{ key: "price_visibility", value: setting }])];
    expect(displayPolicy(settings, "kapiva")).toEqual({ publicPrice: expected, offer: expected });
    const { result } = renderHook(usePriceVisibility, { wrapper: provider() });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const visibility = result.current.data!;
    expect(!visibility.global && !visibility.brands.kapiva).toBe(expected);
  });
});

function editCategories(initial: string[], rejectInsert = false) {
  const links = new Set(initial);
  const snapshots: string[][] = [];
  const deleteLinks = vi.fn(() => ({ eq: (key: string, id: string) => {
    expect([key, id]).toEqual(["product_id", "p1"]);
    return { in: async (column: string, ids: string[]) => {
      expect(column).toBe("category_id");
      ids.forEach(cid => links.delete(cid));
      snapshots.push([...links]);
      return { error: null };
    } };
  } }));
  sdk.from.mockImplementation((table: string) => {
    if (table === "products") return {
      update: () => ({ eq: () => ({ select: () => ({ single: async () => ({ data: { id: "p1" } }) }) }) }),
    };
    expect(table).toBe("product_categories");
    return {
      select: () => ({ eq: async () => ({ data: [...links].map(category_id => ({ category_id })) }) }),
      insert: async (rows: { category_id: string; product_id: string }[]) => {
        if (rejectInsert) return { error: new Error("Insert failed") };
        for (const row of rows) {
          expect(row.product_id).toBe("p1");
          expect(links.has(row.category_id)).toBe(false);
          links.add(row.category_id);
        }
        snapshots.push([...links]);
        return { error: null };
      },
      delete: deleteLinks,
    };
  });
  const { result } = renderHook(useUpdateProduct, { wrapper: provider() });
  const save = (categoryIds: string[]) => result.current.mutateAsync({ id: "p1", patch: { categoryIds } });
  return { save, links, snapshots, deleteLinks };
}

describe("Category membership during a catalog refresh", () => {
  it("keeps unchanged links and adds new ones before removing obsolete ones", async () => {
    const { save, snapshots } = editCategories(["skin", "feet"]);
    await act(async () => { await save(["skin", "hands", "hands"]); });
    expect(snapshots).toEqual([["skin", "feet", "hands"], ["skin", "hands"]]);
  });

  it("leaves the previous links if creating the replacements fails", async () => {
    const { save, snapshots, links, deleteLinks } = editCategories(["feet"], true);
    await act(async () => { await expect(save(["hands"])).rejects.toThrow("Insert failed"); });
    expect(deleteLinks).not.toHaveBeenCalled();
    expect(snapshots).toEqual([]);
    expect([...links]).toEqual(["feet"]);
  });

  it("avoids writes for the same set and supports a deliberate clear", async () => {
    const { save, snapshots } = editCategories(["skin", "feet"]);
    await act(async () => { await save(["feet", "skin"]); });
    expect(snapshots).toEqual([]);
    await act(async () => { await save([]); });
    expect(snapshots).toEqual([[]]);
  });
});
