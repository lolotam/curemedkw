import { useAdminText } from "@/lib/adminText";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Loader2, Search, Send, Shield, ShieldOff, Ban, CheckCircle2, UserCog } from "lucide-react";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminResultsPagination } from "@/components/admin/AdminResultsPagination";
import { useAdminResultsPage } from "@/hooks/useAdminResultsPage";
import { useI18n } from "@/lib/i18n";
import { toast } from "sonner";
import {
  useAdminUsers, useToggleAdminRole, useToggleUserBlock,
  useCreateNotification,
} from "@/lib/db";
import { cn } from "@/lib/utils";
import "./admin-results.css";

export default function AdminUsers() {
  const tr = useAdminText();
  const { dir } = useI18n();
  const { data: users = [], isLoading, isError, error } = useAdminUsers();
  const toggleAdmin = useToggleAdminRole();
  const toggleBlock = useToggleUserBlock();
  const [search, setSearch] = useState("");
  const [notifyUserId, setNotifyUserId] = useState<string | null>(null);
  const [notifyName, setNotifyName] = useState("");

  const query = search.toLowerCase();
  const filtered = users.filter((u) => !query || u.profile.fullName.toLowerCase().includes(query) || u.profile.phone.includes(query));
  const paging = useAdminResultsPage(filtered, query);

  return (
    <div dir={dir} className="w-full min-w-0 space-y-5 px-3 py-5 sm:p-6 xl:p-8">
      <AdminPageHeader
        eyebrow="Users"
        eyebrowIcon={UserCog}
        title={tr("Users")}
        subtitle={`${users.length} ${tr("registered · Manage roles, block, and send notifications.")}`}
        gradient="indigo-violet-purple"
      />
      <div className="relative w-full max-w-sm">
        <Search className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <Input type="search" aria-label={tr("Search users")} placeholder={tr("Search by name or phone…")} value={search} onChange={(e) => setSearch(e.target.value)} className="ps-9" />
      </div>

      {isError && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {tr("Failed to load users:")} {(error as Error)?.message ?? "Unknown error"}
        </div>
      )}

      <div className="admin-results rounded-lg border border-border bg-card" ref={paging.resultsRef} role="region" aria-label={tr("User results")} tabIndex={-1}>
        <table role="table" aria-label={tr("Users")} className="admin-users-table w-full table-fixed text-sm [&_td]:px-2 [&_th]:px-2">
          <TableHeader role="rowgroup">
            <TableRow role="row">
              <TableHead scope="col" className="text-start">{tr("User")}</TableHead>
              <TableHead scope="col" className="w-[7.5rem] text-start">{tr("Phone")}</TableHead>
              <TableHead scope="col" className="w-16 text-start">{tr("Orders")}</TableHead>
              <TableHead scope="col" className="w-24 text-start">{tr("Role")}</TableHead>
              <TableHead scope="col" className="w-24 text-start">{tr("Status")}</TableHead>
              <TableHead scope="col" className="w-[8.5rem] text-end">{tr("Actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody role="rowgroup">
            {isLoading ? (
              <TableRow role="row"><TableCell role="cell" colSpan={6} className="admin-result-message text-center py-8"><Loader2 className="h-5 w-5 animate-spin inline" /><span className="sr-only">{tr("Loading users")}</span></TableCell></TableRow>
            ) : filtered.length === 0 ? (
              <TableRow role="row"><TableCell role="cell" colSpan={6} className="admin-result-message text-center py-8 text-muted-foreground">{tr("No users.")}</TableCell></TableRow>
            ) : (
              paging.rows.map((u) => (
                <TableRow role="row" key={u.profile.id}>
                  <TableCell role="cell" className="admin-result-user">
                    <div className="flex min-w-0 items-center gap-2">
                      {u.profile.avatarUrl ? (
                        <img src={u.profile.avatarUrl} alt="" className="h-8 w-8 shrink-0 rounded-full object-cover bg-muted" />
                      ) : (
                        <div aria-hidden className="h-8 w-8 shrink-0 rounded-full bg-brand/10 text-brand inline-flex items-center justify-center text-xs font-bold">
                          {(u.profile.fullName || "?").charAt(0).toUpperCase()}
                        </div>
                      )}
                      <span dir="auto" className="min-w-0 font-medium [overflow-wrap:anywhere]">{u.profile.fullName || "—"}</span>
                    </div>
                  </TableCell>
                  <TableCell role="cell">
                    <span className="admin-results-label mb-1 text-xs text-muted-foreground">{tr("Phone")}</span>
                    <bdi dir="ltr" className="[overflow-wrap:anywhere]">{u.profile.phone || "—"}</bdi>
                  </TableCell>
                  <TableCell role="cell">
                    <span className="admin-results-label mb-1 text-xs text-muted-foreground">{tr("Orders")}</span>
                    {u.orderCount}
                  </TableCell>
                  <TableCell role="cell">
                    <span className="admin-results-label mb-1 text-xs text-muted-foreground">{tr("Role")}</span>
                    {u.isAdmin ? <Badge className="bg-brand/15 text-brand">{tr("Admin")}</Badge> : <Badge variant="secondary">{tr("Customer")}</Badge>}
                  </TableCell>
                  <TableCell role="cell">
                    <span className="admin-results-label mb-1 text-xs text-muted-foreground">{tr("Status")}</span>
                    {u.profile.isBlocked
                      ? <Badge className="bg-destructive/15 text-destructive">{tr("Blocked")}</Badge>
                      : <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">{tr("Active")}</Badge>}
                  </TableCell>
                  <TableCell role="cell" className="admin-result-actions text-end">
                    <div className="inline-flex flex-wrap justify-end gap-1">
                      <Button
                        size="icon" variant="ghost" className="h-9 w-9"
                        title={u.isAdmin ? tr("Revoke admin") : tr("Make admin")}
                        aria-label={u.isAdmin ? tr("Revoke admin") : tr("Make admin")}
                        onClick={async () => {
                          await toggleAdmin.mutateAsync({ userId: u.profile.id, makeAdmin: !u.isAdmin });
                          toast.success(u.isAdmin ? "Admin revoked" : "Admin granted");
                        }}
                      >
                        {u.isAdmin ? <ShieldOff className="h-4 w-4" /> : <Shield className="h-4 w-4" />}
                      </Button>
                      <Button
                        size="icon" variant="ghost"
                        title={u.profile.isBlocked ? tr("Unblock") : tr("Block")}
                        aria-label={u.profile.isBlocked ? tr("Unblock") : tr("Block")}
                        className={cn("h-9 w-9", u.profile.isBlocked ? "text-emerald-600" : "text-destructive")}
                        onClick={async () => {
                          await toggleBlock.mutateAsync({ userId: u.profile.id, blocked: !u.profile.isBlocked });
                          toast.success(u.profile.isBlocked ? "User unblocked" : "User blocked");
                        }}
                      >
                        {u.profile.isBlocked ? <CheckCircle2 className="h-4 w-4" /> : <Ban className="h-4 w-4" />}
                      </Button>
                      <Button size="icon" variant="ghost" className="h-9 w-9" title={tr("Send notification")} aria-label={tr("Send notification")}
                        onClick={() => { setNotifyUserId(u.profile.id); setNotifyName(u.profile.fullName); }}>
                        <Send className="h-4 w-4" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </table>
        {!isLoading && <AdminResultsPagination {...paging.pagination} />}
      </div>

      <NotifyDialog
        userId={notifyUserId}
        userName={notifyName}
        onClose={() => setNotifyUserId(null)}
      />
    </div>
  );
}

function NotifyDialog({ userId, userName, onClose }: { userId: string | null; userName: string; onClose: () => void }) {
  const tr = useAdminText();
  const create = useCreateNotification();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const titleId = useId();
  const bodyId = useId();

  const send = async () => {
    if (!userId || !title.trim()) return;
    try {
      await create.mutateAsync({ userId, title: title.trim(), body: body.trim(), type: "system" });
      toast.success(tr("Notification sent"));
      setTitle(""); setBody(""); onClose();
    } catch (err) {
      toast.error((err as Error | null)?.message || "Failed");
    }
  };

  return (
    <Dialog open={!!userId} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] overflow-y-auto rounded-lg p-4 sm:p-6 [&>button]:end-4 [&>button]:right-auto">
        <DialogHeader className="text-start">
          <DialogTitle className="pe-6 [overflow-wrap:anywhere]">{tr("Send notification to")} <bdi>{userName || "user"}</bdi></DialogTitle>
          <DialogDescription className="sr-only">{tr("Write a notification for the selected user.")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div><Label htmlFor={titleId}>{tr("Title")}</Label><Input id={titleId} dir="auto" value={title} onChange={(e) => setTitle(e.target.value)} /></div>
          <div><Label htmlFor={bodyId}>{tr("Message")}</Label><Textarea id={bodyId} dir="auto" rows={4} value={body} onChange={(e) => setBody(e.target.value)} /></div>
        </div>
        <DialogFooter className="gap-2 sm:space-x-0">
          <Button variant="outline" onClick={onClose}>{tr("Cancel")}</Button>
          <Button onClick={send} disabled={create.isPending || !title.trim()} className="bg-brand hover:bg-brand/90 text-white">
            {create.isPending && <Loader2 className="h-4 w-4 animate-spin me-2" />}{tr("Send")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
