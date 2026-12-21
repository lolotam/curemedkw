import { DirectionProvider } from "@radix-ui/react-direction";
import { useAdminText } from "@/lib/adminText";
import { useRef, useState } from "react";
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate } from "react-router-dom";
import { LayoutDashboard, PanelsTopLeft, Package, Mail, MailCheck, Users, LogOut, ExternalLink, Image as ImageIcon, Sparkles, Tags, Tag, Flag, Star, ShoppingBag, Ticket, UserCog, Bell, Palette, ScrollText, Plug, Menu, X } from "lucide-react";
import { adminLogout, useAdminSession } from "@/lib/admin";
import { Button } from "@/components/ui/button";
import { AdminPreferences } from "@/components/admin/AdminPreferences";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import defaultLogo from "@/assets/curemed-logo.png";
import { Loader2, ShieldAlert } from "lucide-react";
import { useUnreadMessageCount, useBrandingLogo, useBrandingLogoRemoveBg } from "@/lib/db";
import { EvolutionStatusBanner } from "@/components/admin/EvolutionStatusBanner";

const NAV = [
  { to: "/admin", icon: LayoutDashboard, label: "Overview", end: true },
  { to: "/admin/products", icon: Package, label: "Products" },
  { to: "/admin/orders", icon: ShoppingBag, label: "Orders" },
  { to: "/admin/users", icon: UserCog, label: "Users" },
  { to: "/admin/coupons", icon: Ticket, label: "Coupons" },
  { to: "/admin/categories", icon: Tags, label: "Categories" },
  { to: "/admin/tags", icon: Tag, label: "Tags" },
  { to: "/admin/landing", icon: ImageIcon, label: "Landing Pages" },
  { to: "/admin/page-styles", icon: PanelsTopLeft, label: "Page Styles" },
  { to: "/admin/models", icon: Sparkles, label: "AI Models" },
  { to: "/admin/reviews", icon: Star, label: "Reviews" },
  { to: "/admin/notifications", icon: Bell, label: "Notifications" },
  { to: "/admin/branding", icon: Palette, label: "Branding" },
  { to: "/admin/flags", icon: Flag, label: "Site Flags" },
  { to: "/admin/messages", icon: Mail, label: "Messages" },
  { to: "/admin/order-email", icon: MailCheck, label: "Order Email" },
  { to: "/admin/integrations", icon: Plug, label: "Integrations" },
  { to: "/admin/subscribers", icon: Users, label: "Subscribers" },
  { to: "/admin/logs", icon: ScrollText, label: "Logs" },
];

export function AdminLayout() {
  const tr = useAdminText();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const main = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  const currentPage = pathname.replace(/\/$/, "");
  const inbox = currentPage === "/admin/whatsapp/inbox";
  const messageChannel = inbox || currentPage === "/admin/email";
  const { dir } = useI18n();
  const { user, isAdmin, loading } = useAdminSession();
  const { data: unreadCount = 0 } = useUnreadMessageCount();
  const { data: brandingLogo } = useBrandingLogo();
  const { data: removeBg } = useBrandingLogoRemoveBg();
  const logoSrc = brandingLogo?.trim() || defaultLogo;

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin mr-2" /> {tr("Loading…")}
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/admin/login" replace />;
  }

  if (!isAdmin) {
    return (
      <div data-brand="curemed" className="min-h-screen flex items-center justify-center bg-brand-soft p-4">
        <div className="max-w-md w-full bg-card border border-border rounded-2xl p-8 text-center">
          <div className="inline-flex items-center justify-center h-12 w-12 rounded-full bg-destructive/10 text-destructive mb-3">
            <ShieldAlert className="h-5 w-5" />
          </div>
          <h1 className="text-xl font-bold">{tr("Not authorized")}</h1>
          <p className="text-sm text-muted-foreground mt-2">
            {tr("Your account (")}<bdi>{user.email}</bdi>{tr(") doesn't have admin access. Contact a site administrator.")}
          </p>
          <div className="mt-6 flex gap-2 justify-center">
            <Button variant="outline" asChild><Link to="/curemed">{tr("Back to site")}</Link></Button>
            <Button variant="ghost" onClick={async () => { await adminLogout(); navigate("/admin/login", { replace: true }); }}>{tr("Sign out")}</Button>
          </div>
        </div>
      </div>
    );
  }

  const logout = async () => {
    await adminLogout();
    navigate("/admin/login", { replace: true });
  };

  return (
    <div data-brand="curemed" className={cn("bg-muted/20 flex flex-col lg:flex-row", inbox ? "h-dvh" : "min-h-dvh")} dir={dir}>
      {/* Viewport tall and scrolled on its own, so a long menu never stretches the page below a full-height screen. */}
      <aside className="w-full shrink-0 bg-background border-b border-border flex flex-col lg:sticky lg:top-0 lg:h-screen lg:w-64 lg:overflow-y-auto lg:border-b-0 lg:border-e">
        <div className="flex items-center gap-3 px-3 py-2 lg:flex-col lg:gap-0 lg:border-b lg:p-5 lg:text-center">
          <Link to="/curemed" aria-label={tr("Go to main page")} className="min-w-0 me-auto sm:me-0">
            <img
              src={logoSrc}
              alt={tr("Curemed")}
              className={cn("h-8 w-auto object-contain brand-logo-img lg:h-16", removeBg && "brand-logo-img--remove-white")}
            />
          </Link>
          <p className="hidden sm:block sm:flex-1 text-[11px] uppercase tracking-wider text-muted-foreground font-semibold lg:mt-2">{tr("Admin Dashboard")}</p>
          <div className="lg:mt-3"><AdminPreferences /></div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="shrink-0 lg:hidden"
            aria-label={menuOpen ? tr("Close admin menu") : tr("Open admin menu")}
            aria-expanded={menuOpen}
            aria-controls="admin-navigation"
            onClick={() => setMenuOpen(!menuOpen)}
          >
            {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </Button>
        </div>
        <div id="admin-navigation" className={cn("max-h-[65dvh] overflow-y-auto lg:flex lg:max-h-none lg:flex-1 lg:flex-col lg:overflow-visible", !menuOpen && "hidden")}>
          <EvolutionStatusBanner isAdmin={isAdmin} />
          <nav aria-label={tr("Admin navigation")} className="flex-1 p-3 space-y-1">
            {NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                onClick={() => {
                  if (menuOpen) main.current?.focus({ preventScroll: true });
                  setMenuOpen(false);
                }}
                className={({ isActive }) => cn(
                  "flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
                  isActive || (messageChannel && item.to === "/admin/messages") ? "bg-brand text-white" : "text-foreground hover:bg-muted",
                )}
              >
                <item.icon className="h-4 w-4" />
                <span className="flex-1">{tr(item.label)}</span>
                {item.to === "/admin/messages" && unreadCount > 0 && (
                  <span className="ms-auto inline-flex items-center justify-center min-w-5 h-5 px-1.5 rounded-full bg-destructive text-destructive-foreground text-[10px] font-bold">
                    {unreadCount > 99 ? "99+" : unreadCount}
                  </span>
                )}
              </NavLink>
            ))}
          </nav>
          <div className="p-3 border-t border-border space-y-1">
            <Button asChild variant="ghost" size="sm" className="w-full justify-start gap-2">
              <Link to="/curemed" target="_blank">
                <ExternalLink className="h-4 w-4" /> {tr("View site")}
              </Link>
            </Button>
            <Button variant="ghost" size="sm" onClick={logout} className="w-full justify-start gap-2 text-destructive hover:text-destructive">
              <LogOut className="h-4 w-4" /> {tr("Logout")}
            </Button>
          </div>
        </div>
      </aside>
      <main ref={main} tabIndex={-1} className="relative flex-1 min-h-0 min-w-0 overflow-x-hidden">
        {/* Animated gradient backdrop — shared across every /admin/* page */}
        <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-br from-sky-500/[0.06] via-violet-500/[0.05] to-pink-500/[0.06]" />
          <div className="absolute -top-40 -left-20 h-[28rem] w-[28rem] rounded-full bg-sky-400/20 blur-3xl animate-blob-drift" />
          <div className="absolute top-20 right-0 h-[24rem] w-[24rem] rounded-full bg-violet-400/15 blur-3xl animate-blob-drift animation-delay-200" />
          <div className="absolute bottom-0 left-1/3 h-[20rem] w-[20rem] rounded-full bg-pink-400/15 blur-3xl animate-blob-drift animation-delay-300" />
        </div>
        <DirectionProvider dir={dir}>
          <Outlet />
        </DirectionProvider>
      </main>
    </div>
  );
}
