import { cleanup, render, screen, within } from "@testing-library/react";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nPreview, type Lang } from "@/lib/i18n";
import type { CartItem } from "@/lib/cart";
import { resolveEcommerceMode, type EcommerceGates } from "@/lib/ecommerceMode";
import { PAGE_STYLE_KEYS, type PageStyle } from "@/lib/pageStyles";
import type { Product } from "@/lib/db";
import AboutUs from "./AboutUs";
import Account from "./Account";
import Auth from "./Auth";
import BrandPage from "./BrandPage";
import Cart from "./Cart";
import CategoryPage from "./CategoryPage";
import Checkout from "./Checkout";
import OrderConfirmation from "./OrderConfirmation";
import PaymentCallback from "./PaymentCallback";
import PrivacyPolicy from "./PrivacyPolicy";
import ProductDetail from "./ProductDetail";
import ReleasesSales from "./ReleasesSales";
import ResetPassword from "./ResetPassword";

const SITE_LOGO = "https://cdn.example.com/curemed-site-identity.png";
const LEGACY_HEADER_LOGO = "https://cdn.example.com/legacy-header-identity.png";

const cartItem: CartItem = {
  productId: "p-1",
  name: "Heel Balm",
  nameAr: "بلسم الكعب",
  brand: "flexitol",
  price: 4.5,
  image: "https://cdn.example.com/heel.png",
  quantity: 1,
};

const sampleProduct: Product = {
  id: "p-1",
  slug: "heel-balm",
  brand: "flexitol",
  name: "Heel Balm",
  nameAr: "بلسم الكعب",
  category: "Foot Care",
  categoryAr: "العناية بالقدم",
  categoryId: "c-1",
  categoryIds: ["c-1"],
  price: 4.5,
  originalPrice: null,
  shortDescription: "Short",
  shortDescriptionAr: "قصير",
  longDescription: "Long",
  longDescriptionAr: "طويل",
  mainImage: "https://cdn.example.com/heel.png",
  gallery: [],
  ingredients: [],
  ingredientsAr: [],
  benefits: [],
  benefitsAr: [],
  usage: "",
  usageAr: "",
  size: "50ml",
  sku: "FX-1",
  stockStatus: "in_stock",
  featured: false,
  tags: [],
  sourceUrl: "",
  createdAt: "",
  updatedAt: "",
  landingTheme: null,
  landingAssets: {},
  isOfferRelease: false,
};

const FULL_GATES: EcommerceGates = resolveEcommerceMode({
  shoppingEnabled: true,
  addToCartEnabled: true,
  checkoutEnabled: true,
});
const HOLD_GATES: EcommerceGates = resolveEcommerceMode({
  shoppingEnabled: true,
  addToCartEnabled: true,
  checkoutEnabled: false,
});
const BROWSE_GATES: EcommerceGates = resolveEcommerceMode({
  shoppingEnabled: false,
  addToCartEnabled: false,
  checkoutEnabled: false,
});

const state = vi.hoisted(() => ({
  user: null as { id: string; email: string } | null,
  authLoading: false,
  gates: {
    showCart: true,
    canAddToCart: true,
    canCheckout: true,
    isOnHold: false,
    mode: {
      shoppingEnabled: true,
      addToCartEnabled: true,
      checkoutEnabled: true,
      noticeEn: "",
      noticeAr: "",
    },
  } as EcommerceGates,
  cartStyle: { data: "default" as PageStyle, isPending: false },
  checkoutStyle: { data: "default" as PageStyle, isPending: false },
  cartItems: [] as CartItem[],
  product: null as Product | null,
  order: null as unknown,
}));

vi.mock("@/lib/db", () => ({
  useBrandingLogo: () => ({ data: SITE_LOGO, isLoading: false, isPending: false, isError: false }),
  useBrandingLogoRemoveBg: () => ({ data: false, isLoading: false, isPending: false, isError: false }),
  useBrandingBrandLogo: () => ({ data: LEGACY_HEADER_LOGO, isLoading: false, isPending: false, isError: false }),
  useBrandingBrandCardLogo: () => ({ data: "", isLoading: false, isPending: false, isError: false }),
  useEcommerceGates: () => state.gates,
  useMessages: () => ({ data: [] }),
  useUnreadMessageCount: () => ({ data: 0 }),
  useSiteSetting: (key: string) => {
    if (key === PAGE_STYLE_KEYS.cart) return state.cartStyle;
    if (key === PAGE_STYLE_KEYS.checkout) return state.checkoutStyle;
    if (key === "product_gallery_autoplay") return { data: false, isSuccess: true, isPending: false };
    return { data: undefined, isSuccess: false, isPending: false };
  },
  useProductsByBrand: () => ({ data: [sampleProduct], isPending: false, isLoadingError: false }),
  useOfferReleaseProducts: () => ({ data: [{ ...sampleProduct, isOfferRelease: true }], isPending: false, isLoadingError: false, isError: false, isSuccess: true, refetch: vi.fn() }),
  useCategories: () => ({ data: [{ id: "c-1", slug: "skin", nameEn: "Skin", nameAr: "البشرة", parentId: null, isActive: true, sortOrder: 0 }] }),
  useCategoryBySlug: () => ({ data: { id: "c-1", slug: "skin", nameEn: "Skin", nameAr: "البشرة", parentId: null, isActive: true, sortOrder: 0 }, isLoading: false, isError: false, isSuccess: true }),
  useProductsByCategory: () => ({ data: [sampleProduct], isSuccess: true }),
  useProduct: () => ({ data: state.product ?? sampleProduct, isLoading: false, isError: false, isSuccess: true }),
  usePriceVisibility: () => ({ data: { global: false, brands: {} } }),
  useProfile: () => ({ data: null }),
  useUpdateProfile: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useMyOrders: () => ({ data: [] }),
  useMyNotifications: () => ({ data: [] }),
  useMarkNotificationRead: () => ({ mutate: vi.fn() }),
  useMarkAllNotificationsRead: () => ({ mutate: vi.fn() }),
  useCreateOrder: () => ({ mutateAsync: vi.fn(), isPending: false }),
  CheckoutOrderError: class extends Error {},
  useCheckoutConfirmation: () => ({ data: state.order, isLoading: false }),
  fetchCheckoutConfirmation: vi.fn().mockResolvedValue(null),
}));
vi.mock("@/lib/admin", () => ({ useAdminSession: () => ({ isAdmin: false }) }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: state.user, loading: state.authLoading, signOut: vi.fn() }) }));
vi.mock("@/lib/theme", () => ({ useTheme: () => ({ theme: "light", toggle: vi.fn() }) }));
vi.mock("@/lib/cart", () => ({
  useCart: () => ({
    items: state.cartItems,
    count: state.cartItems.reduce((sum, item) => sum + item.quantity, 0),
    subtotalFils: state.cartItems.reduce((sum, item) => sum + Math.round(item.price * 1000) * item.quantity, 0),
    add: vi.fn(),
    clear: vi.fn(),
    setQuantity: vi.fn(),
    remove: vi.fn(),
  }),
}));
vi.mock("@/lib/useCartCoupon", () => ({
  useCartCoupon: (subtotalFils: number) => ({ applied: null, discountFils: 0, totalFils: subtotalFils, updateCoupon: vi.fn() }),
  saveCoupon: vi.fn(),
}));
vi.mock("@/lib/payment", () => ({
  createMyFatoorahPayment: vi.fn(),
  saveGuestToken: vi.fn(),
  getGuestToken: () => null,
  verifyMyFatoorahPayment: vi.fn().mockResolvedValue({ status: "pending" }),
}));
vi.mock("@/lib/logs", () => ({ logOperation: vi.fn() }));
vi.mock("@/integrations/supabase/clientRuntime", () => ({
  supabase: { auth: { updateUser: vi.fn(), signInWithPassword: vi.fn(), signUp: vi.fn(), resetPasswordForEmail: vi.fn() } },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/site/CartIcon", () => ({ CartIcon: () => null }));
vi.mock("@/components/site/UserNotificationBell", () => ({ UserNotificationBell: () => null }));
vi.mock("@/components/site/WhatsAppFab", () => ({ WhatsAppFab: () => null }));
vi.mock("@/components/site/LiveOrdersToast", () => ({ LiveOrdersToast: () => null }));
vi.mock("@/components/site/EcommerceHoldNotice", () => ({ EcommerceHoldNotice: () => null }));
vi.mock("@/components/site/HeroSlider", () => ({ HeroSlider: () => null }));
vi.mock("@/components/site/CategoryCarousel", () => ({ CategoryCarousel: () => null }));
vi.mock("@/components/site/SubcategoryCarousel", () => ({ SubcategoryCarousel: () => null }));
vi.mock("@/components/site/AutoCarousel", () => ({ AutoCarousel: () => null }));
vi.mock("@/components/site/Testimonials", () => ({ Testimonials: () => null }));
vi.mock("@/components/site/FAQ", () => ({ FAQ: () => null }));
vi.mock("@/components/site/ContactSection", () => ({ ContactSection: () => null }));
vi.mock("@/components/site/Newsletter", () => ({ Newsletter: () => null }));
vi.mock("@/components/site/ProductCard", () => ({ ProductCard: () => null }));
vi.mock("@/components/site/ProductReviews", () => ({ ProductReviews: () => null }));
vi.mock("@/components/site/AddToCartButton", () => ({ AddToCartButton: () => null }));
vi.mock("@/components/site/CouponInput", () => ({ CouponInput: () => null }));
vi.mock("@/components/site/ImageZoom", () => ({ ImageZoom: ({ src, alt }: { src: string; alt: string }) => <img src={src} alt={alt} /> }));

function CurrentPath() {
  return <output aria-label="Current route">{useLocation().pathname}</output>;
}

function renderAt(path: string, route: string, element: React.ReactNode, lang: Lang = "en") {
  return render(
    <HelmetProvider>
      <I18nPreview lang={lang} setLang={vi.fn()}>
        <MemoryRouter
          initialEntries={[path]}
          future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        >
          <Routes>
            <Route path={route} element={element} />
            <Route path="*" element={<CurrentPath />} />
          </Routes>
        </MemoryRouter>
      </I18nPreview>
    </HelmetProvider>,
  );
}

function assertSharedStoreIdentity() {
  for (const role of ["banner", "contentinfo"] as const) {
    const region = within(screen.getByRole(role));
    const links = region.getAllByRole("link", { name: "CureMed" });
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute("href", "/curemed");
    const img = within(links[0]).getByRole("img", { name: "CureMed" });
    expect(img).toHaveAttribute("src", SITE_LOGO);
    expect(img).not.toHaveAttribute("src", LEGACY_HEADER_LOGO);
  }
}

beforeEach(() => {
  class MockIntersectionObserver {
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
  }
  vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
  state.user = null;
  state.authLoading = false;
  state.gates = FULL_GATES;
  state.cartStyle = { data: "default", isPending: false };
  state.checkoutStyle = { data: "default", isPending: false };
  state.cartItems = [];
  state.product = sampleProduct;
  state.order = null;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Storefront shared identity across routes", () => {
  it.each(["en", "ar"] as const)("renders CureMed header and footer marks on core routes (%s)", (lang) => {
    const cases: Array<[string, string, React.ReactNode]> = [
      ["/about", "/about", <AboutUs key="about" />],
      ["/privacy-policy", "/privacy-policy", <PrivacyPolicy key="privacy" />],
      ["/flexitol", "/:brand", <BrandPage key="brand" />],
      ["/releases-sales", "/releases-sales", <ReleasesSales key="releases" />],
      ["/categories/skin", "/categories/:slug", <CategoryPage key="cat" />],
      ["/flexitol/product/heel-balm", "/:brand/product/:slug", <ProductDetail key="prod" />],
      ["/auth", "/auth", <Auth key="auth" />],
      ["/reset-password", "/reset-password", <ResetPassword key="reset" />],
      ["/order/ord-1", "/order/:id", <OrderConfirmation key="order" />],
      ["/payment/callback", "/payment/callback", <PaymentCallback key="pay" />],
    ];

    for (const [path, route, element] of cases) {
      const view = renderAt(path, route, element, lang);
      assertSharedStoreIdentity();
      view.unmount();
    }

    state.user = { id: "u-1", email: "user@example.com" };
    renderAt("/account", "/account", <Account />, lang);
    assertSharedStoreIdentity();
  });

  it("uses the CureMed logo on gold_landing product routes", () => {
    state.product = { ...sampleProduct, brand: "kapiva", landingTheme: "gold_landing" };
    renderAt("/kapiva/product/heel-balm", "/:brand/product/:slug", <ProductDetail />, "en");
    assertSharedStoreIdentity();
    const stickyImg = document.querySelector(".sticky img.brand-logo-img");
    expect(stickyImg).toHaveAttribute("alt", "CureMed");
    expect(stickyImg).toHaveAttribute("src", SITE_LOGO);
  });

  it.each(["coast", "oasis", "express"] as const)("renders OrderLayout design %s for Cart (empty, populated, restricted)", (design) => {
    state.cartStyle = { data: design, isPending: false };

    const emptyView = renderAt("/cart", "/cart", <Cart />, "en");
    assertSharedStoreIdentity();
    emptyView.unmount();

    state.cartItems = [cartItem];
    state.gates = HOLD_GATES;
    renderAt("/cart", "/cart", <Cart />, "ar");
    assertSharedStoreIdentity();
    expect(screen.queryByRole("link", { name: /checkout|إتمام/i })).not.toBeInTheDocument();
  });

  it("handles Cart pending shell, default redirect, and hidden-cart redirect", () => {
    state.cartStyle = { data: "default", isPending: true };
    const pendingView = renderAt("/cart", "/cart", <Cart />, "en");
    assertSharedStoreIdentity();
    pendingView.unmount();

    state.cartStyle = { data: "default", isPending: false };
    const defaultView = renderAt("/cart", "/cart", <Cart />, "en");
    expect(screen.getByLabelText("Current route")).toHaveTextContent("/checkout");
    defaultView.unmount();

    state.gates = BROWSE_GATES;
    renderAt("/cart", "/cart", <Cart />, "en");
    expect(screen.getByLabelText("Current route")).toHaveTextContent("/curemed");
  });

  it.each(["default", "coast", "oasis", "express"] as const)("renders Checkout design %s without submitting", (design) => {
    state.checkoutStyle = { data: design, isPending: false };
    state.cartItems = [cartItem];

    renderAt("/checkout", "/checkout", <Checkout />, "en");
    assertSharedStoreIdentity();
    if (design === "default") {
      const paymentList = screen.getByRole("list", { name: /payment/i });
      const knetLabel = within(paymentList).getByText(/knet/i);
      expect(knetLabel).toBeVisible();
      const knetItem = knetLabel.closest("li");
      expect(knetItem).not.toBeNull();
      const decorativeImg = within(knetItem as HTMLElement).getByRole("presentation", { hidden: true });
      expect(decorativeImg).toHaveAttribute("alt", "");
    }
  });
});
