import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { I18nPreview } from "@/lib/i18n";

describe("Checkout shipping choices & payable totals (T016, OBJ-02, OBJ-03, OBJ-04, OBJ-11)", () => {
  it("exposes accessible ShippingChoices radio group with Far-Area extra-time notice", async () => {
    const { ShippingChoices } = await import("@/components/site/ShippingChoices");
    render(
      <I18nPreview lang="en" setLang={() => {}}>
        <ShippingChoices
          mode="paid"
          value="next_day"
          onChange={() => {}}
          nextDayFeeFils={1250}
          sameDayFeeFils={1500}
          sameDayEligible={false}
          sameDayReason="far"
          cutoffTime="13:00"
          far
        />
      </I18nPreview>,
    );
    expect(screen.getByRole("radiogroup")).toBeInTheDocument();
    expect(screen.getByText(/extra time/i)).toBeInTheDocument();
    expect(screen.getByText(/1\.250/)).toBeInTheDocument();
  });

  it("shows localized closed cutoff notice when sameDayReason is cutoff", async () => {
    const { ShippingChoices } = await import("@/components/site/ShippingChoices");
    render(
      <I18nPreview lang="ar" setLang={() => {}}>
        <ShippingChoices
          mode="paid"
          value="next_day"
          onChange={() => {}}
          nextDayFeeFils={1250}
          sameDayFeeFils={1500}
          sameDayEligible={false}
          sameDayReason="cutoff"
          cutoffTime="13:00"
          far={false}
        />
      </I18nPreview>,
    );
    expect(screen.getByText(/انتهى وقت التوصيل في نفس اليوم/)).toBeInTheDocument();
    expect(screen.getByText(/اخترنا التوصيل في اليوم التالي/)).toBeInTheDocument();
  });
});
