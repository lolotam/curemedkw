import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nPreview, type Lang } from "@/lib/i18n";
import AdminBranding from "./AdminBranding";

const spies = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  mutate: vi.fn(),
  brandHeaderRead: vi.fn(),
  brandCardRead: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  BRANDING_LOGO_KEY: "branding_logo_url",
  BRANDING_FAVICON_KEY: "branding_favicon_url",
  BRANDING_LOGO_REMOVE_BG_KEY: "branding_logo_remove_bg",
  BRANDING_BRAND_LOGO_KEY: (brand: string) => `branding_brand_logo_${brand}`,
  BRANDING_BRAND_CARD_LOGO_KEY: (brand: string) => `branding_brand_card_logo_${brand}`,
  FEATURED_GLASS_OPACITY_KEY: "featured_glass_opacity",
  LOADER_BAR_KEY: "loader_bar_settings",
  LOADER_BAR_DEFAULTS: { visible: true, durationMs: 3000, positionX: 50, positionY: 70, widthPx: 260 },
  LOADER_VIDEO_KEY: "loader_video_url",
  LOADER_VIDEO_DEFAULT: "/loader.mp4",
  useLoaderBarSettings: () => ({ data: undefined, isLoading: false }),
  useLoaderVideoUrl: () => ({ data: "", isLoading: false }),
  useBrandingFavicon: () => ({ data: "https://cdn.example.com/old-favicon.png", isLoading: false }),
  useBrandingLogo: () => ({ data: "https://cdn.example.com/old-site.png", isLoading: false }),
  useBrandingLogoRemoveBg: () => ({ data: false, isLoading: false }),
  useBrandingBrandLogo: (brand: string) => {
    spies.brandHeaderRead(brand);
    return { data: "https://cdn.example.com/legacy-header.png", isLoading: false };
  },
  useBrandingBrandCardLogo: (brand: string) => {
    spies.brandCardRead(brand);
    return { data: "", isLoading: false };
  },
  useFeaturedGlassOpacity: () => ({ data: 70, isLoading: false }),
  useUpdateSiteSetting: () => ({ mutateAsync: spies.mutateAsync, mutate: spies.mutate, isPending: false }),
  uploadBrandingImage: vi.fn(),
  uploadBrandingVideo: vi.fn(),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

function renderBranding(lang: Lang = "en") {
  return render(
    <I18nPreview lang={lang} setLang={vi.fn()}>
      <AdminBranding />
    </I18nPreview>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  spies.mutateAsync.mockResolvedValue(undefined);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ headers: { get: () => "image/png" } }));
  class MockResizeObserver {
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
  }
  vi.stubGlobal("ResizeObserver", MockResizeObserver);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AdminBranding unified logo controls", () => {
  it.each([
    { lang: "en" as const, headerTitle: "Header logo", cardTitle: "Card logo" },
    { lang: "ar" as const, headerTitle: "شعار الترويسة", cardTitle: "شعار البطاقة" },
  ])("removes per-brand Header logo controls and never reads legacy header keys (%s)", ({ lang, headerTitle, cardTitle }) => {
    renderBranding(lang);

    expect(screen.queryByRole("heading", { name: headerTitle })).not.toBeInTheDocument();
    expect(spies.brandHeaderRead).not.toHaveBeenCalled();
    expect(screen.getAllByRole("heading", { name: cardTitle })).toHaveLength(8);
  });

  it("saves Site logo, remove white background, Favicon, and partner Card logo to the right keys", async () => {
    renderBranding("en");

    // 1. Site logo
    const siteCard = screen.getByRole("heading", { name: "Site logo" }).closest("div.p-5") as HTMLElement;
    const siteInput = siteCard.querySelector("input:not([type=file])") as HTMLInputElement;
    fireEvent.change(siteInput, { target: { value: "https://cdn.example.com/new-site.png" } });
    fireEvent.click(Array.from(siteCard.querySelectorAll("button")).find((b) => b.textContent?.includes("Save"))!);
    await waitFor(() =>
      expect(spies.mutateAsync).toHaveBeenCalledWith({
        key: "branding_logo_url",
        value: "https://cdn.example.com/new-site.png",
      }),
    );

    // 2. Remove white background toggle
    const removeBgCard = screen.getByRole("heading", { name: /remove white background/i }).closest("div.p-5") as HTMLElement;
    const removeBgSwitch = removeBgCard.querySelector('[role="switch"]') as HTMLElement;
    fireEvent.click(removeBgSwitch);
    await waitFor(() =>
      expect(spies.mutateAsync).toHaveBeenCalledWith({
        key: "branding_logo_remove_bg",
        value: true,
      }),
    );

    // 3. Favicon
    const favCard = screen.getByRole("heading", { name: "Favicon" }).closest("div.p-5") as HTMLElement;
    const favInput = favCard.querySelector("input:not([type=file])") as HTMLInputElement;
    fireEvent.change(favInput, { target: { value: "https://cdn.example.com/new-favicon.png" } });
    fireEvent.click(Array.from(favCard.querySelectorAll("button")).find((b) => b.textContent?.includes("Save"))!);
    await waitFor(() =>
      expect(spies.mutateAsync).toHaveBeenCalledWith({
        key: "branding_favicon_url",
        value: "https://cdn.example.com/new-favicon.png",
      }),
    );

    // 4. First partner Card logo (Flexitol)
    const cardHeadings = screen.getAllByRole("heading", { name: "Card logo" });
    const flexitolCard = cardHeadings[0].closest("div.p-5") as HTMLElement;
    const cardInput = flexitolCard.querySelector("input:not([type=file])") as HTMLInputElement;
    fireEvent.change(cardInput, { target: { value: "https://cdn.example.com/new-flexitol-card.png" } });
    fireEvent.click(Array.from(flexitolCard.querySelectorAll("button")).find((b) => b.textContent?.includes("Save"))!);
    await waitFor(() =>
      expect(spies.mutateAsync).toHaveBeenCalledWith({
        key: "branding_brand_card_logo_flexitol",
        value: "https://cdn.example.com/new-flexitol-card.png",
      }),
    );

    // Confirm no writes to legacy per-brand header keys.
    const writtenKeys = spies.mutateAsync.mock.calls.map(([arg]) => String((arg as { key: string }).key));
    expect(writtenKeys.some((k) => k.startsWith("branding_brand_logo_"))).toBe(false);
  });
});
