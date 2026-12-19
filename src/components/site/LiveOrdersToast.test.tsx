import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { I18nPreview } from "@/lib/i18n";
import { LiveOrdersToast } from "./LiveOrdersToast";

vi.mock("sonner", () => ({ toast: vi.fn() }));
vi.mock("@/lib/db", () => ({
  useProducts: () => ({ data: [{ id: "test", name: "Serum", nameAr: "سيروم" }] }),
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it.each(["ar", "en"] as const)("positions only the order toast for the viewport at display time (%s)", (lang) => {
  vi.useFakeTimers();
  vi.stubGlobal("innerWidth", 1280);
  render(<I18nPreview lang={lang} setLang={vi.fn()}><LiveOrdersToast /></I18nPreview>);
  vi.stubGlobal("innerWidth", 767);
  act(() => vi.advanceTimersByTime(8000));
  expect(toast).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
    position: "bottom-center", className: "live-order-toast", duration: 6000,
  }));

  vi.stubGlobal("innerWidth", 768);
  act(() => vi.advanceTimersByTime(120000));
  expect(toast).toHaveBeenCalledTimes(2);
  expect(toast).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
    position: "top-left", duration: 6000,
  }));
});
