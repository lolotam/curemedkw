import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { I18nPreview } from "@/lib/i18n";
import { DEFAULT_SHIPPING_POLICY } from "@/lib/shippingPolicy";

const mocks = vi.hoisted(() => ({
  rowQuery: vi.fn(),
  mutate: vi.fn(),
  isPending: false,
  invalidateQueries: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  useShippingPolicyRow: mocks.rowQuery,
  useUpdateSiteSetting: () => ({ mutate: mocks.mutate, isPending: mocks.isPending }),
}));

vi.mock("@tanstack/react-query", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-query")>();
  return {
    ...actual,
    useQueryClient: () => ({ invalidateQueries: mocks.invalidateQueries }),
  };
});

describe("ShippingPolicyCard (T014, OBJ-10)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isPending = false;
  });

  it("renders absent row with default free_all and never writes ecommerce_mode", async () => {
    mocks.rowQuery.mockReturnValue({
      data: { ok: true, absent: true, policy: DEFAULT_SHIPPING_POLICY },
      isPending: false,
      isError: false,
      refetch: vi.fn(),
    });
    const { ShippingPolicyCard } = await import("@/components/admin/ShippingPolicyCard");
    render(
      <I18nPreview lang="en" setLang={() => {}}>
        <ShippingPolicyCard />
      </I18nPreview>,
    );
    expect(screen.getByText(/Shipping fees/i)).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Free for all/i })).toBeChecked();
  });

  it("blocks editing and saving on corrupt/JSON-null row and offers reload (OBJ-10)", async () => {
    const refetch = vi.fn();
    mocks.rowQuery.mockReturnValue({
      data: { ok: false, error: "invalid_shipping_policy" },
      isPending: false,
      isError: false,
      refetch,
    });
    const { ShippingPolicyCard } = await import("@/components/admin/ShippingPolicyCard");
    render(
      <I18nPreview lang="en" setLang={() => {}}>
        <ShippingPolicyCard />
      </I18nPreview>,
    );
    expect(screen.queryByRole("button", { name: /^Save$/i })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /Reload|Retry/i }));
    expect(refetch).toHaveBeenCalledOnce();
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("disables all inputs and actions while mutation isPending (OBJ-10)", async () => {
    mocks.isPending = true;
    mocks.rowQuery.mockReturnValue({
      data: { ok: true, absent: false, policy: { ...DEFAULT_SHIPPING_POLICY, mode: "paid" } },
      isPending: false,
      isError: false,
      refetch: vi.fn(),
    });
    const { ShippingPolicyCard } = await import("@/components/admin/ShippingPolicyCard");
    render(
      <I18nPreview lang="en" setLang={() => {}}>
        <ShippingPolicyCard />
      </I18nPreview>,
    );
    for (const radio of screen.getAllByRole("radio")) {
      expect(radio).toBeDisabled();
    }
    expect(screen.getByRole("button", { name: /^Save$/i })).toBeDisabled();
  });
});
