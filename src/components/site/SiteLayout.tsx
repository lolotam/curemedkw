import { SiteHeader } from "./SiteHeader";
import { SiteFooter } from "./SiteFooter";
import { WhatsAppFab } from "./WhatsAppFab";
import { LiveOrdersToast } from "./LiveOrdersToast";
import { EcommerceHoldNotice } from "./EcommerceHoldNotice";
import { useEcommerceGates } from "@/lib/db";
import { useRevealStorefront } from "@/hooks/useRevealStorefront";

interface SiteLayoutProps {
  brand?: string;
  children: React.ReactNode;
  contentReady?: boolean;
  header?: React.ReactNode;
  footer?: React.ReactNode;
  inlineWhatsApp?: boolean;
}

export function SiteLayout({ brand = "curemed", children, contentReady = true, header, footer, inlineWhatsApp }: SiteLayoutProps) {
  const { canCheckout } = useEcommerceGates();
  useRevealStorefront(contentReady);
  return (
    <div data-brand={brand} className="min-h-screen flex flex-col bg-background text-foreground">
      {header ?? <SiteHeader />}
      <EcommerceHoldNotice />
      <main className="flex-1">{children}</main>
      <WhatsAppFab inline={inlineWhatsApp} />
      {footer ?? <SiteFooter brand={brand} />}
      {/* The "someone just ordered…" social proof would be untrue while orders
          cannot be placed, so it is suppressed alongside checkout. */}
      {canCheckout && <LiveOrdersToast />}
    </div>
  );
}
