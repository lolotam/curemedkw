import { useAdminText } from "@/lib/adminText";
import { Navigate, NavLink, Outlet, useLocation } from "react-router-dom";
import { Inbox, Mail, MessageCircle, Truck } from "lucide-react";
import { cn } from "@/lib/utils";

const channels = {
  Messages: [
    { to: "/admin/messages", label: "Website", icon: Mail },
    { to: "/admin/whatsapp/inbox", label: "WhatsApp", icon: MessageCircle },
    { to: "/admin/email", label: "Email", icon: Inbox },
  ],
  Integrations: [
    { to: "/admin/integrations/shipa", label: "Shipa", icon: Truck },
    { to: "/admin/integrations/whatsapp", label: "WhatsApp", icon: MessageCircle },
  ],
};

export function ChannelRedirect({ to }: { to: string }) {
  const { search, hash } = useLocation();
  return <Navigate to={{ pathname: to, search, hash }} replace />;
}

export function AdminChannels({ section }: { section: keyof typeof channels }) {
  const tr = useAdminText();
  const chat = useLocation().pathname.replace(/\/$/, "") === "/admin/whatsapp/inbox";
  return (
    <div className={cn("flex min-w-0 flex-col", chat && "h-full overflow-hidden")}>
      <nav aria-label={tr(section)} className="flex shrink-0 gap-1 border-b bg-background px-2 sm:px-6">
        {channels[section].map(({ to, label, icon: Icon }) => (
          <NavLink key={to} to={to} end className={({ isActive }) => cn(
            "flex min-h-11 flex-1 items-center justify-center gap-1.5 border-b-2 px-1 text-sm font-medium sm:flex-none sm:px-4",
            isActive ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground",
          )}>
            <Icon aria-hidden="true" className="hidden h-4 w-4 sm:block" />{tr(label)}
          </NavLink>
        ))}
      </nav>
      <div className={cn("min-w-0", chat && "min-h-0 flex-1 overflow-hidden")}><Outlet /></div>
    </div>
  );
}
