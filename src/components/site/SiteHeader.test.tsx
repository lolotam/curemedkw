import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BRAND_LIST } from "@/lib/brands";
import type { BrandKey } from "@/lib/db";
import { I18nPreview, type Lang } from "@/lib/i18n";
import { SiteHeader } from "./SiteHeader";

const SITE_LOGO = "https://cdn.example.com/curemed-site.png";
const LEGACY_HEADER_LOGO = "https://cdn.example.com/legacy-header-override.png";

const state = vi.hoisted(() => ({
  siteLogo: "https://cdn.example.com/curemed-site.png",
  removeBg: false,
  brandHeaderLogos: {} as Partial<Record<BrandKey, string>>,
  brandCardLogos: {} as Partial<Record<BrandKey, string>>,
}));

vi.mock("@/lib/db", () => ({
  useBrandingLogo: () => ({ data: state.siteLogo, isLoading: false, isPending: false, isError: false }),
  useBrandingLogoRemoveBg: () => ({ data: state.removeBg, isLoading: false, isPending: false, isError: false }),
  useBrandingBrandLogo: (key: BrandKey | null | undefined) => ({
    data: key ? state.brandHeaderLogos[key] : undefined,
    isLoading: false,
    isPending: false,
    isError: false,
  }),
  useBrandingBrandCardLogo: (key: BrandKey | null | undefined) => ({
    data: key ? state.brandCardLogos[key] : undefined,
    isLoading: false,
    isPending: false,
    isError: false,
  }),
  useEcommerceGates: () => ({ showCart: false, canAddToCart: false, canCheckout: false, mode: "browse" }),
  useMessages: () => ({ data: [] }),
  useUnreadMessageCount: () => ({ data: 0 }),
}));
vi.mock("@/lib/admin", () => ({ useAdminSession: () => ({ isAdmin: false }) }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: null, signOut: vi.fn() }) }));
vi.mock("@/lib/theme", () => ({ useTheme: () => ({ theme: "light", toggle: vi.fn() }) }));
vi.mock("@/components/site/CartIcon", () => ({ CartIcon: () => null }));
vi.mock("@/components/site/UserNotificationBell", () => ({ UserNotificationBell: () => null }));

function renderHeader(lang: Lang = "en") {
  return render(
    <I18nPreview lang={lang} setLang={vi.fn()}>
      <MemoryRouter
        initialEntries={["/curemed"]}
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <SiteHeader />
      </MemoryRouter>
    </I18nPreview>,
  );
}

function openPartnersMenu(lang: Lang) {
  const trigger = screen.getByRole("button", { name: lang === "ar" ? "شركاؤنا" : "Partners" });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
  fireEvent.keyDown(trigger, { key: "Enter" });
  return screen.getByRole("menu");
}

beforeEach(() => {
  state.siteLogo = SITE_LOGO;
  state.removeBg = false;
  state.brandHeaderLogos = {};
  state.brandCardLogos = {};
});

afterEach(() => {
  cleanup();
});

describe("SiteHeader PartnersMenu attribution", () => {
  it.each(["en", "ar"] as const)("prefers trimmed card logo and falls back to built-in brand logo across BRAND_LIST (%s)", (lang) => {
    const isAr = lang === "ar";
    const paddedCard = "  https://cdn.example.com/flexitol-card.png  ";
    state.brandCardLogos = {
      flexitol: paddedCard,
      kapiva: "   ",
      abc: "",
    };
    state.brandHeaderLogos = Object.fromEntries(
      BRAND_LIST.map((b) => [b.key, `${LEGACY_HEADER_LOGO}?brand=${b.key}`]),
    ) as Partial<Record<BrandKey, string>>;

    renderHeader(lang);
    const header = within(screen.getByRole("banner"));
    const mainLogo = header.getByRole("img", { name: "CureMed" });
    expect(mainLogo).toHaveAttribute("src", SITE_LOGO);

    const menu = openPartnersMenu(lang);
    const scopedMenu = within(menu);

    for (let i = 0; i < BRAND_LIST.length; i += 1) {
      const brand = BRAND_LIST[i];
      const label = isAr ? (brand.shortNameAr ?? brand.nameAr) : (brand.shortName ?? brand.name);
      const item = scopedMenu.getByRole("menuitem", { name: label });

      if (i % 2 === 0) {
        fireEvent.mouseEnter(item);
      } else {
        fireEvent.focus(item);
      }

      const previewLink = scopedMenu.getByRole("link", { name: brand.name });
      expect(previewLink).toHaveAttribute("href", `/${brand.slug}`);
      const previewImg = within(previewLink).getByRole("img", { name: brand.name });

      const expectedSrc = brand.key === "flexitol" ? paddedCard.trim() : brand.logo;
      expect(previewImg).toHaveAttribute("src", expectedSrc);
      expect(previewImg).not.toHaveAttribute("src", SITE_LOGO);
      expect(previewImg.getAttribute("src")).not.toContain(LEGACY_HEADER_LOGO);
      if (brand.key !== "flexitol") {
        expect(previewImg).not.toHaveAttribute("src", paddedCard.trim());
      }

      // Main store logo stays CureMed throughout partner switches (background is aria-hidden while Radix menu is open).
      expect(header.getByRole("img", { name: "CureMed", hidden: true })).toHaveAttribute("src", SITE_LOGO);
    }

    fireEvent.keyDown(menu, { key: "Escape" });
    expect(header.getByRole("img", { name: "CureMed" })).toHaveAttribute("src", SITE_LOGO);
  });
});
