import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { I18nPreview } from "@/lib/i18n";

describe("ShippingOffer component (T016, OBJ-05, OBJ-11)", () => {
  it("shows exact remaining shortfall in Arabic and English when productNetFils < threshold", async () => {
    const { ShippingOffer } = await import("@/components/site/ShippingOffer");
    const { rerender } = render(
      <I18nPreview lang="en" setLang={() => {}}>
        <ShippingOffer
          mode="free_above_threshold"
          thresholdFils={20000}
          productNetFils={19999}
          visible
        />
      </I18nPreview>,
    );
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("0.001");
    expect(status).toHaveTextContent(/unlock free shipping/i);

    rerender(
      <I18nPreview lang="ar" setLang={() => {}}>
        <ShippingOffer
          mode="free_above_threshold"
          thresholdFils={20000}
          productNetFils={19999}
          visible
        />
      </I18nPreview>,
    );
    expect(screen.getByRole("status")).toHaveTextContent("0.001");
    expect(screen.getByRole("status")).toHaveTextContent(/الشحن مجاني/);
  });

  it("shows calm static confirmation when productNetFils >= threshold", async () => {
    const { ShippingOffer } = await import("@/components/site/ShippingOffer");
    render(
      <I18nPreview lang="en" setLang={() => {}}>
        <ShippingOffer
          mode="free_above_threshold"
          thresholdFils={20000}
          productNetFils={20000}
          visible
        />
      </I18nPreview>,
    );
    expect(screen.getByRole("status")).toHaveTextContent(/FREE/i);
  });

  it("hides completely when mode is not free_above_threshold or visible is false", async () => {
    const { ShippingOffer } = await import("@/components/site/ShippingOffer");
    const { container, rerender } = render(
      <I18nPreview lang="en" setLang={() => {}}>
        <ShippingOffer mode="paid" thresholdFils={20000} productNetFils={10000} visible />
      </I18nPreview>,
    );
    expect(container).toBeEmptyDOMElement();

    rerender(
      <I18nPreview lang="en" setLang={() => {}}>
        <ShippingOffer mode="free_above_threshold" thresholdFils={20000} productNetFils={10000} visible={false} />
      </I18nPreview>,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
