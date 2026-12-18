import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { PropsWithChildren } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { useApprovedReviews } from "./db";

const sdk = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock("@/integrations/supabase/clientRuntime", () => ({ supabase: sdk }));

function review(id: string, productId: string, approved: boolean) {
  return { id, product_id: productId, reviewer_name: "Visitor", rating: 5, comment: id,
    is_approved: approved, created_at: "2026-12-17" };
}

const rows = [
  ...Array.from({ length: 51 }, (_, index) => review(`new-${index}`, "other", true)),
  review("pending", "selected", false),
  review("older", "selected", true),
  review("oldest", "selected", true),
];

beforeEach(() => {
  sdk.from.mockReset();
  sdk.from.mockImplementation(() => {
    let matching = rows;
    const query = {
      select: vi.fn(() => query),
      eq: vi.fn((column: "is_approved", approved: boolean) => {
        matching = matching.filter((row) => row[column] === approved);
        return query;
      }),
      in: vi.fn((column: "product_id", ids: string[]) => {
        matching = matching.filter((row) => ids.includes(row[column]));
        return query;
      }),
      order: vi.fn(() => query),
      limit: vi.fn(async (limit: number) => ({ data: matching.slice(0, limit), error: null })),
    };
    return query;
  });
});

it("gets older approved reviews for the selected products before limiting and isolates each query key", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const wrapper = ({ children }: PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const global = renderHook(() => useApprovedReviews(), { wrapper });
  const scoped = renderHook(
    ({ ids, limit }: { ids: string[]; limit: number }) => useApprovedReviews(ids, limit),
    { wrapper, initialProps: { ids: ["selected", "missing", "selected"], limit: 1 } },
  );
  await waitFor(() => expect(scoped.result.current.data?.map(({ id }) => id)).toEqual(["older"]));
  expect(global.result.current.data).toHaveLength(50);
  expect(global.result.current.data?.every(({ productId }) => productId === "other")).toBe(true);
  const queries = sdk.from.mock.results.map(({ value }) => value);
  expect(queries[0].in).not.toHaveBeenCalled();
  expect(queries[1].eq).toHaveBeenCalledExactlyOnceWith("is_approved", true);
  expect(queries[1].in).toHaveBeenCalledExactlyOnceWith("product_id", ["missing", "selected"]);
  expect(queries[1].order).toHaveBeenCalledExactlyOnceWith("created_at", { ascending: false });
  expect(queries[1].limit).toHaveBeenCalledExactlyOnceWith(1);

  scoped.rerender({ ids: ["missing", "selected"], limit: 1 });
  expect(scoped.result.current.data?.map(({ id }) => id)).toEqual(["older"]);
  expect(sdk.from).toHaveBeenCalledTimes(2);

  scoped.rerender({ ids: ["missing", "selected"], limit: 2 });
  await waitFor(() => expect(scoped.result.current.data?.map(({ id }) => id)).toEqual(["older", "oldest"]));

  scoped.rerender({ ids: ["other"], limit: 1 });
  await waitFor(() => expect(scoped.result.current.data?.map(({ id }) => id)).toEqual(["new-0"]));
  expect(sdk.from).toHaveBeenCalledTimes(4);

  scoped.rerender({ ids: [], limit: 1 });
  expect(scoped.result.current.data).toBeUndefined();
  expect(scoped.result.current.fetchStatus).toBe("idle");
  expect(sdk.from).toHaveBeenCalledTimes(4);
  scoped.unmount();
  global.unmount();
  client.clear();
});
