import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { I18nPreview } from "@/lib/i18n";

describe("ShippingOffer integration across Cart & Checkout (T019, OBJ-03)", () => {
  it("keeps productNetFils independent of delivery fee at the 1-fils boundary", async () => {
    const { ShippingOffer } = await import("@/components/site/ShippingOffer");
    const { rerender } = render(
      <I18nPreview lang="en" setLang={() => {}}>
        <ShippingOffer mode="free_above_threshold" thresholdFils={20000} productNetFils={19999} visible />
      </I18nPreview>,
    );
    expect(screen.getByRole("status")).toHaveTextContent("0.001");

    rerender(
      <I18nPreview lang="en" setLang={() => {}}>
        <ShippingOffer mode="free_above_threshold" thresholdFils={20000} productNetFils={20000} visible />
      </I18nPreview>,
    );
    expect(screen.getByRole("status")).toHaveTextContent(/FREE/i);
  });

  it("renders nothing when price visibility or hold gates suppress the offer", async () => {
    const { ShippingOffer } = await import("@/components/site/ShippingOffer");
    const { container } = render(
      <I18nPreview lang="en" setLang={() => {}}>
        <ShippingOffer mode="free_above_threshold" thresholdFils={20000} productNetFils={5000} visible={false} />
      </I18nPreview>,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
