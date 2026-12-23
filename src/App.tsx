import { lazy, Suspense } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createBrowserRouter, createRoutesFromElements, Navigate, Route, RouterProvider, useParams, useRouteError } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { I18nProvider } from "@/lib/i18n";
import { ThemeProvider } from "@/lib/theme";
import Loading from "./pages/Loading";
import { BrandingHead } from "@/components/site/BrandingHead";
import { CartProvider } from "@/lib/cart";
import { AuthProvider } from "@/lib/auth";
import { useLoaderPageEnabled } from "@/lib/db";
import { AdminChannels, ChannelRedirect } from "@/components/admin/AdminChannels";

/* ---- Lazy-loaded pages ---- */
const CuremedHome = lazy(() => import("./pages/CuremedHome"));
const ReleasesSales = lazy(() => import("./pages/ReleasesSales"));
const BrandPage = lazy(() => import("./pages/BrandPage"));
const ProductDetail = lazy(() => import("./pages/ProductDetail"));
const CategoryPage = lazy(() => import("./pages/CategoryPage"));
const AboutUs = lazy(() => import("./pages/AboutUs"));
const ContactUs = lazy(() => import("./pages/ContactUs"));
const NotFound = lazy(() => import("./pages/NotFound"));

const Cart = lazy(() => import("./pages/Cart"));
const Checkout = lazy(() => import("./pages/Checkout"));
const OrderConfirmation = lazy(() => import("./pages/OrderConfirmation"));
const PaymentCallback = lazy(() => import("./pages/PaymentCallback"));
const Auth = lazy(() => import("./pages/Auth"));
const AuthCallback = lazy(() => import("./pages/AuthCallback"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const Account = lazy(() => import("./pages/Account"));
const PrivacyPolicy = lazy(() => import("./pages/PrivacyPolicy"));
const TermsOfService = lazy(() => import("./pages/TermsOfService"));

/* Admin */
const AdminLayout = lazy(() => import("@/components/admin/AdminLayout").then(m => ({ default: m.AdminLayout })));
const AdminLogin = lazy(() => import("./pages/admin/AdminLogin"));
const AdminOverview = lazy(() => import("./pages/admin/AdminOverview"));
const AdminProducts = lazy(() => import("./pages/admin/AdminProducts"));
const AdminProductEditor = lazy(() => import("./pages/admin/AdminProductEditor"));
const AdminCategories = lazy(() => import("./pages/admin/AdminCategories"));
const AdminMessages = lazy(() => import("./pages/admin/AdminMessages"));
const AdminSubscribers = lazy(() => import("./pages/admin/AdminSubscribers"));
const AdminLandingPages = lazy(() => import("./pages/admin/AdminLandingPages"));
const AdminHomepageBuilder = lazy(() => import("./pages/admin/AdminHomepageBuilder"));
const AdminLandingPageEditor = lazy(() => import("./pages/admin/AdminLandingPageEditor"));
const AdminPageStyles = lazy(() => import("./pages/admin/AdminPageStyles"));
const AdminModels = lazy(() => import("./pages/admin/AdminModels"));
const AdminTags = lazy(() => import("./pages/admin/AdminTags"));
const AdminFlags = lazy(() => import("./pages/admin/AdminFlags"));
const AdminReviews = lazy(() => import("./pages/admin/AdminReviews"));
const AdminOrders = lazy(() => import("./pages/admin/AdminOrders"));
const AdminUsers = lazy(() => import("./pages/admin/AdminUsers"));
const AdminCoupons = lazy(() => import("./pages/admin/AdminCoupons"));
const AdminNotificationTemplates = lazy(() => import("./pages/admin/AdminNotificationTemplates"));
const AdminBranding = lazy(() => import("./pages/admin/AdminBranding"));
const AdminLogs = lazy(() => import("./pages/admin/AdminLogs"));
const AdminWhatsAppInbox = lazy(() => import("./pages/admin/AdminWhatsAppInbox"));
const AdminWhatsApp = lazy(() => import("./pages/admin/AdminWhatsApp"));
const AdminOrderEmail = lazy(() => import("./pages/admin/AdminOrderEmail"));
const AdminOrderInbox = lazy(() => import("./pages/admin/AdminOrderInbox"));
const AdminIntegrations = lazy(() => import("./pages/admin/AdminIntegrations"));

const PageFallback = () => (
  <div className="flex items-center justify-center min-h-screen">
    <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
  </div>
);

const queryClient = new QueryClient();

// Start the public read alongside the homepage chunk on direct visits.
if (window.location.pathname === "/curemed") {
  void import("./lib/landingStore").then(({ getPublished, PUBLISHED_LANDING_QUERY }) =>
    queryClient.prefetchQuery({ queryKey: PUBLISHED_LANDING_QUERY, queryFn: getPublished, retry: false }),
  ).catch(() => { /* The route handles load errors and the legacy fallback. */ });
}

function LegacyCategoryRedirect() {
  const { slug } = useParams();
  return <Navigate to={`/categories/${encodeURIComponent(slug ?? "")}`} replace />;
}

function RootRoute() {
  const { data: enabled, isLoading } = useLoaderPageEnabled();
  if (isLoading) return <PageFallback />;
  if (enabled === false) return <Navigate to="/curemed" replace />;
  return <Loading />;
}

function RethrowRouteError(): never {
  // Let the entry point's global handlers recover from stale lazy chunks after deploy.
  throw useRouteError();
}

const router = createBrowserRouter(createRoutesFromElements(
  <Route errorElement={<RethrowRouteError />}>
    <Route path="/" element={<RootRoute />} />
    <Route path="/curemed" element={<CuremedHome />} />
    <Route path="/about" element={<AboutUs />} />
    <Route path="/contact" element={<ContactUs />} />
    <Route path="/cart" element={<Cart />} />
    <Route path="/checkout" element={<Checkout />} />
    <Route path="/order-confirmation/:id" element={<OrderConfirmation />} />
    <Route path="/payment/callback" element={<PaymentCallback />} />
    <Route path="/auth" element={<Auth />} />
    <Route path="/auth/callback" element={<AuthCallback />} />
    <Route path="/reset-password" element={<ResetPassword />} />
    <Route path="/account" element={<Account />} />
    <Route path="/privacy-policy" element={<PrivacyPolicy />} />
    <Route path="/terms-of-service" element={<TermsOfService />} />
    <Route path="/admin/login" element={<AdminLogin />} />
    <Route path="/admin" element={<AdminLayout />}>
      <Route index element={<AdminOverview />} />
      <Route path="products" element={<AdminProducts />} />
      <Route path="products/new" element={<AdminProductEditor />} />
      <Route path="products/:id" element={<AdminProductEditor />} />
      <Route path="categories" element={<AdminCategories />} />
      <Route path="tags" element={<AdminTags />} />
      <Route path="landing" element={<AdminLandingPageEditor />} />
      <Route path="landing/all" element={<AdminLandingPages />} />
      <Route path="landing/homepage" element={<AdminHomepageBuilder />} />
      <Route path="landing/:pageKey" element={<AdminLandingPageEditor />} />
      <Route path="page-styles" element={<AdminPageStyles />} />
      <Route path="models" element={<AdminModels />} />
      <Route element={<AdminChannels section="Messages" />}>
        <Route path="messages" element={<AdminMessages />} />
        <Route path="whatsapp/inbox" element={<AdminWhatsAppInbox />} />
        <Route path="email" element={<AdminOrderInbox />} />
      </Route>
      <Route path="subscribers" element={<AdminSubscribers />} />
      <Route path="flags" element={<AdminFlags />} />
      <Route path="reviews" element={<AdminReviews />} />
      <Route path="orders" element={<AdminOrders />} />
      <Route path="users" element={<AdminUsers />} />
      <Route path="coupons" element={<AdminCoupons />} />
      <Route path="notifications" element={<AdminNotificationTemplates />} />
      <Route path="branding" element={<AdminBranding />} />
      <Route path="logs" element={<AdminLogs />} />
      <Route path="order-email" element={<AdminOrderEmail />} />
      <Route path="order-inbox" element={<ChannelRedirect to="/admin/email" />} />
      <Route path="integrations" element={<ChannelRedirect to="/admin/integrations/shipa" />} />
      <Route path="shipa" element={<ChannelRedirect to="/admin/integrations/shipa" />} />
      <Route path="whatsapp" element={<ChannelRedirect to="/admin/integrations/whatsapp" />} />
      <Route element={<AdminChannels section="Integrations" />}>
        <Route path="integrations/shipa" element={<AdminIntegrations />} />
        <Route path="integrations/whatsapp" element={<AdminWhatsApp />} />
      </Route>
    </Route>
    <Route path="/categories/:slug" element={<CategoryPage />} />
    <Route path="/category/:slug" element={<LegacyCategoryRedirect />} />
    <Route path="/terms-and-conditions" element={<Navigate to="/terms-of-service" replace />} />
    {/* The collection route must win over the generic brand segment. */}
    <Route path="/releases-sales" element={<ReleasesSales />} />
    <Route path="/:brand/product/:slug" element={<ProductDetail />} />
    <Route path="/:brand" element={<BrandPage />} />
    {/* Legacy WordPress URL redirects (preserve SEO signals) */}
    <Route path="/about-us" element={<Navigate to="/about" replace />} />
    <Route path="/about-us/" element={<Navigate to="/about" replace />} />
    <Route path="/contact-us" element={<Navigate to="/contact" replace />} />
    <Route path="/contact-us/" element={<Navigate to="/contact" replace />} />
    <Route path="/home" element={<Navigate to="/curemed" replace />} />
    <Route path="/products" element={<Navigate to="/curemed" replace />} />
    <Route path="/products/" element={<Navigate to="/curemed" replace />} />
    <Route path="/product-category/:slug" element={<LegacyCategoryRedirect />} />
    <Route path="/product-category/:slug/" element={<LegacyCategoryRedirect />} />
    <Route path="/product/:slug" element={<Navigate to="/curemed" replace />} />
    <Route path="/product/:slug/" element={<Navigate to="/curemed" replace />} />
    <Route path="*" element={<NotFound />} />
  </Route>,
));

const App = () => {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <I18nProvider>
          <AuthProvider>
            <CartProvider>
            <TooltipProvider>
            <Toaster />
            <Sonner />
            <BrandingHead />
            <Suspense fallback={<PageFallback />}>
              <RouterProvider router={router} />
            </Suspense>
            </TooltipProvider>
            </CartProvider>
          </AuthProvider>
        </I18nProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
};

export default App;
