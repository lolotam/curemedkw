import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import defaultLogo from "@/assets/curemed-logo.png";
import { BRANDS } from "@/lib/brands";
import { I18nProvider, type Lang } from "@/lib/i18n";
import { SiteLayout } from "./SiteLayout";

const SITE_LOGO = "https://cdn.example.com/curemed-site-logo.png";
const LEGACY_HEADER_LOGO = "https://cdn.example.com/legacy-brand-header.png";
const PARTNER_CARD_LOGO = "https://cdn.example.com/partner-card-logo.png";

type QueryResult<T> = {
  data: T | undefined;
  isLoading: boolean;
  isPending: boolean;
  isError: boolean;
};

const state = vi.hoisted(() => ({
  siteLogo: { data: "https://cdn.example.com/curemed-site-logo.png", isLoading: false, isPending: false, isError: false } as QueryResult<string>,
  removeBg: { data: false, isLoading: false, isPending: false, isError: false } as QueryResult<boolean>,
  brandHeaderLogo: { data: "https://cdn.example.com/legacy-brand-header.png", isLoading: false, isPending: false, isError: false } as QueryResult<string>,
  brandCardLogo: { data: "https://cdn.example.com/partner-card-logo.png", isLoading: false, isPending: false, isError: false } as QueryResult<string>,
}));

vi.mock("@/lib/db", () => ({
  useBrandingLogo: () => state.siteLogo,
  useBrandingLogoRemoveBg: () => state.removeBg,
  useBrandingBrandLogo: () => state.brandHeaderLogo,
  useBrandingBrandCardLogo: () => state.brandCardLogo,
  useEcommerceGates: () => ({ showCart: false, canAddToCart: false, canCheckout: false, mode: "browse" }),
  useMessages: () => ({ data: [] }),
  useUnreadMessageCount: () => ({ data: 0 }),
}));
vi.mock("@/lib/admin", () => ({ useAdminSession: () => ({ isAdmin: false }) }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: null, signOut: vi.fn() }) }));
vi.mock("@/lib/theme", () => ({ useTheme: () => ({ theme: "light", toggle: vi.fn() }) }));
vi.mock("@/components/site/CartIcon", () => ({ CartIcon: () => null }));
vi.mock("@/components/site/UserNotificationBell", () => ({ UserNotificationBell: () => null }));
vi.mock("@/components/site/WhatsAppFab", () => ({ WhatsAppFab: () => null }));
vi.mock("@/components/site/LiveOrdersToast", () => ({ LiveOrdersToast: () => null }));
vi.mock("@/components/site/EcommerceHoldNotice", () => ({ EcommerceHoldNotice: () => null }));

function CurrentPath() {
  return <output aria-label="Current route">{useLocation().pathname}</output>;
}

function renderLayout({
  route = "/flexitol",
  brand = "flexitol",
  lang = "en",
}: {
  route?: string;
  brand?: string;
  lang?: Lang;
} = {}) {
  localStorage.setItem("curemed.lang", lang);
  return render(
    <I18nProvider>
      <MemoryRouter
        initialEntries={[route]}
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <Routes>
          <Route
            path="*"
            element={
              <SiteLayout brand={brand}>
                <div>Page body</div>
                <CurrentPath />
              </SiteLayout>
            }
          />
        </Routes>
      </MemoryRouter>
    </I18nProvider>,
  );
}

const ok = <T,>(data: T): QueryResult<T> => ({ data, isLoading: false, isPending: false, isError: false });

beforeEach(() => {
  state.siteLogo = ok(SITE_LOGO);
  state.removeBg = ok(false);
  state.brandHeaderLogo = ok(LEGACY_HEADER_LOGO);
  state.brandCardLogo = ok(PARTNER_CARD_LOGO);
});

afterEach(() => {
  cleanup();
  localStorage.removeItem("curemed.lang");
  document.documentElement.removeAttribute("dir");
  document.documentElement.removeAttribute("lang");
});

describe("SiteLayout unified CureMed identity", () => {
  it.each([
    { lang: "en" as const, brand: "curemed", route: "/curemed", dir: "ltr" },
    { lang: "ar" as const, brand: "curemed", route: "/curemed", dir: "rtl" },
    { lang: "en" as const, brand: "flexitol", route: "/flexitol", dir: "ltr" },
    { lang: "ar" as const, brand: "flexitol", route: "/flexitol", dir: "rtl" },
  ])("shows the trimmed CureMed site logo in header and footer ($lang, $brand)", ({ lang, brand, route, dir }) => {
    state.siteLogo = ok(`  ${SITE_LOGO}  `);
    renderLayout({ lang, brand, route });
    expect(document.documentElement).toHaveAttribute("dir", dir);

    for (const region of [screen.getByRole("banner"), screen.getByRole("contentinfo")]) {
      const scoped = within(region);
      const link = scoped.getByRole("link", { name: "CureMed" });
      expect(link).toHaveAttribute("href", "/curemed");
      const img = within(link).getByRole("img", { name: "CureMed" });
      expect(img).toHaveAttribute("src", SITE_LOGO);
      expect(img).toHaveClass("brand-logo-img");
      expect(img).not.toHaveClass("brand-logo-img--remove-white");
      expect(img).not.toHaveAttribute("src", LEGACY_HEADER_LOGO);
      expect(img).not.toHaveAttribute("src", PARTNER_CARD_LOGO);
    }
  });

  it.each([
    { label: "pending", logo: { data: undefined, isLoading: true, isPending: true, isError: false } },
    { label: "failed", logo: { data: undefined, isLoading: false, isPending: false, isError: true } },
    { label: "blank", logo: ok("   ") },
    { label: "empty", logo: ok("") },
  ])("falls back to defaultLogo when site logo is $label even with legacy overrides", ({ logo }) => {
    state.siteLogo = logo;
    renderLayout({ lang: "ar", brand: "flexitol", route: "/flexitol" });

    for (const region of [screen.getByRole("banner"), screen.getByRole("contentinfo")]) {
      const link = within(region).getByRole("link", { name: "CureMed" });
      expect(link).toHaveAttribute("href", "/curemed");
      const img = within(link).getByRole("img", { name: "CureMed" });
      expect(img).toHaveAttribute("src", defaultLogo);
      expect(img).toHaveClass("brand-logo-img");
    }
  });

  it.each([false, true])("applies remove-white class consistently when removeBg=%s", (removeBg) => {
    state.removeBg = ok(removeBg);
    renderLayout({ lang: "en", brand: "flexitol", route: "/flexitol" });

    for (const region of [screen.getByRole("banner"), screen.getByRole("contentinfo")]) {
      const img = within(region).getByRole("img", { name: "CureMed" });
      expect(img).toHaveClass("brand-logo-img");
      if (removeBg) {
        expect(img).toHaveClass("brand-logo-img--remove-white");
      } else {
        expect(img).not.toHaveClass("brand-logo-img--remove-white");
      }
    }
  });

  it("updates both header and footer when the site logo refreshes", () => {
    const view = renderLayout({ lang: "en", brand: "flexitol", route: "/flexitol" });
    const updatedLogo = "https://cdn.example.com/curemed-refreshed.png";
    state.siteLogo = ok(updatedLogo);

    view.rerender(
      <I18nProvider>
        <MemoryRouter
          initialEntries={["/flexitol"]}
          future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        >
          <Routes>
            <Route
              path="*"
              element={
                <SiteLayout brand="flexitol">
                  <div>Page body</div>
                  <CurrentPath />
                </SiteLayout>
              }
            />
          </Routes>
        </MemoryRouter>
      </I18nProvider>,
    );

    for (const region of [screen.getByRole("banner"), screen.getByRole("contentinfo")]) {
      expect(within(region).getByRole("img", { name: "CureMed" })).toHaveAttribute("src", updatedLogo);
    }
  });

  it("preserves exact CureMed accessible name after an image load error", () => {
    renderLayout({ lang: "ar", brand: "flexitol", route: "/flexitol" });

    for (const region of [screen.getByRole("banner"), screen.getByRole("contentinfo")]) {
      const link = within(region).getByRole("link", { name: "CureMed" });
      const img = within(link).getByRole("img", { name: "CureMed" });
      fireEvent.error(img);
      expect(img).toHaveAttribute("alt", "CureMed");
      expect(link).toHaveAccessibleName("CureMed");
    }
  });

  it.each(["header", "footer"] as const)("navigates to /curemed in one action from the %s mark", (position) => {
    renderLayout({ lang: "en", brand: "flexitol", route: "/flexitol" });
    const region = screen.getByRole(position === "header" ? "banner" : "contentinfo");
    fireEvent.click(within(region).getByRole("link", { name: "CureMed" }));
    expect(screen.getByLabelText("Current route")).toHaveTextContent("/curemed");
  });

  it("retains partner description, social link and legal content in the footer", () => {
    renderLayout({ lang: "ar", brand: "flexitol", route: "/flexitol" });
    const footer = within(screen.getByRole("contentinfo"));
    expect(footer.getByText(BRANDS.flexitol.seo.ar)).toBeInTheDocument();
    expect(footer.getByRole("link", { name: /on Instagram/i })).toHaveAttribute("href", BRANDS.flexitol.instagram);
    expect(footer.getByRole("link", { name: /سياسة الخصوصية|Privacy Policy/i })).toHaveAttribute("href", "/privacy-policy");
    expect(footer.getByRole("link", { name: /الشروط والأحكام|شروط الخدمة|Terms of Service/i })).toHaveAttribute("href", "/terms-of-service");
  });
});
