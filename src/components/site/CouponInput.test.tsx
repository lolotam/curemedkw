import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n";
import { CouponInput, type AppliedCoupon } from "./CouponInput";

const validateCouponMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db")>();
  return { ...actual, validateCoupon: validateCouponMock };
});

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const VALID_COUPON: AppliedCoupon = {
  coupon: {
    id: "c1",
    code: "SAVE10",
    discountType: "percent",
    discountValue: 10,
    minOrderAmount: 5,
    maxUses: null,
    usedCount: 0,
    expiresAt: null,
    isActive: true,
    description: "",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  },
  discount: 1.235,
};

beforeEach(() => {
  validateCouponMock.mockReset();
});

describe("CouponInput", () => {
  it("displays live 3-decimal discount and supports remove", () => {
    const onRemove = vi.fn();
    render(
      <I18nProvider>
        <CouponInput
          subtotalFils={12345}
          discountFils={1235}
          applied={VALID_COUPON}
          onApply={vi.fn()}
          onRemove={onRemove}
        />
      </I18nProvider>,
    );
    expect(screen.getByText("SAVE10")).toBeVisible();
    expect(screen.getByText("−KD 1.235")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /Remove SAVE10/ }));
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it("disables input, apply, and remove buttons when disabled=true", () => {
    const { rerender } = render(
      <I18nProvider>
        <CouponInput
          subtotalFils={10000}
          discountFils={0}
          applied={null}
          onApply={vi.fn()}
          onRemove={vi.fn()}
          disabled
        />
      </I18nProvider>,
    );
    expect(screen.getByRole("textbox")).toBeDisabled();
    expect(screen.getByRole("button")).toBeDisabled();

    rerender(
      <I18nProvider>
        <CouponInput
          subtotalFils={10000}
          discountFils={1000}
          applied={VALID_COUPON}
          onApply={vi.fn()}
          onRemove={vi.fn()}
          disabled
        />
      </I18nProvider>,
    );
    expect(screen.getByRole("button", { name: /Remove SAVE10/ })).toBeDisabled();
  });

  it("discards a stale async validateCoupon response when subtotal changes mid-flight", async () => {
    let resolveValidation!: (value: unknown) => void;
    validateCouponMock.mockReturnValue(
      new Promise((resolve) => {
        resolveValidation = resolve;
      }),
    );
    const onApply = vi.fn();
    const { rerender } = render(
      <I18nProvider>
        <CouponInput subtotalFils={10000} discountFils={0} applied={null} onApply={onApply} onRemove={vi.fn()} />
      </I18nProvider>,
    );

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "save10" } });
    fireEvent.click(screen.getByRole("button", { name: /Apply/ }));
    await waitFor(() => expect(validateCouponMock).toHaveBeenCalledWith("SAVE10", 10));

    // Subtotal changes before the RPC resolves
    rerender(
      <I18nProvider>
        <CouponInput subtotalFils={20000} discountFils={0} applied={null} onApply={onApply} onRemove={vi.fn()} />
      </I18nProvider>,
    );

    await act(async () => {
      resolveValidation({ ok: true, coupon: VALID_COUPON.coupon, discount: 1 });
    });

    expect(onApply).not.toHaveBeenCalled();
  });

  it("discards a stale async validateCoupon response when a coupon is applied externally", async () => {
    let resolveValidation!: (value: unknown) => void;
    validateCouponMock.mockReturnValue(
      new Promise((resolve) => {
        resolveValidation = resolve;
      }),
    );
    const onApply = vi.fn();
    const { rerender } = render(
      <I18nProvider>
        <CouponInput subtotalFils={10000} discountFils={0} applied={null} onApply={onApply} onRemove={vi.fn()} />
      </I18nProvider>,
    );

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "SAVE10" } });
    fireEvent.click(screen.getByRole("button", { name: /Apply/ }));
    await waitFor(() => expect(validateCouponMock).toHaveBeenCalledTimes(1));

    rerender(
      <I18nProvider>
        <CouponInput subtotalFils={10000} discountFils={1000} applied={VALID_COUPON} onApply={onApply} onRemove={vi.fn()} />
      </I18nProvider>,
    );

    await act(async () => {
      resolveValidation({ ok: true, coupon: VALID_COUPON.coupon, discount: 1 });
    });

    expect(onApply).not.toHaveBeenCalled();
  });
});
