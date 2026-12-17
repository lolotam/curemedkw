import { useAdminText } from "@/lib/adminText";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Loader2, Plus, Pencil, Trash2, Bell } from "lucide-react";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { toast } from "sonner";
import {
  useNotificationTemplates, useUpsertNotificationTemplate,
  useDeleteNotificationTemplate, type NotificationTemplate,
} from "@/lib/db";

const empty = () => ({ key: "", subject: "", body: "", isActive: true });

export default function AdminNotificationTemplates() {
  const tr = useAdminText();
  const { data: templates = [], isLoading } = useNotificationTemplates();
  const upsert = useUpsertNotificationTemplate();
  const remove = useDeleteNotificationTemplate();
  const [editing, setEditing] = useState<{ id?: string; key: string; subject: string; body: string; isActive: boolean } | null>(null);

  const open = (t?: NotificationTemplate) => {
    if (!t) return setEditing(empty());
    setEditing({ id: t.id, key: t.key, subject: t.subject, body: t.body, isActive: t.isActive });
  };

  const save = async () => {
    if (!editing) return;
    if (!editing.key.trim() || !editing.subject.trim()) {
      toast.error(tr("Key and subject are required"));
      return;
    }
    try {
      await upsert.mutateAsync(editing);
      toast.success(tr("Template saved"));
      setEditing(null);
    } catch (err: any) {
      toast.error(err?.message || "Save failed");
    }
  };

  return (
    <div className="p-6 md:p-10 w-full max-w-none space-y-6">
      <AdminPageHeader
        eyebrow="Notifications"
        eyebrowIcon={Bell}
        title={tr("Notification templates")}
        subtitle={<>{tr("Reusable subject &amp; body for order updates and admin messages. Use placeholders like")} <code className="font-mono text-xs">{"{{order_number}}"}</code>, <code className="font-mono text-xs">{"{{customer_name}}"}</code>, <code className="font-mono text-xs">{"{{status}}"}</code>.</>}
        gradient="rose-pink-fuchsia"
        actions={
          <Button onClick={() => open()} className="bg-brand hover:bg-brand/90 text-white">
            <Plus className="h-4 w-4 mr-1" /> {tr("New template")}
          </Button>
        }
      />


      <div className="rounded-lg border border-border bg-card overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{tr("Key")}</TableHead>
              <TableHead>{tr("Subject")}</TableHead>
              <TableHead>{tr("Status")}</TableHead>
              <TableHead className="text-end">{tr("Actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow><TableCell colSpan={4} className="text-center py-8"><Loader2 className="h-5 w-5 animate-spin inline" /></TableCell></TableRow>
            ) : templates.length === 0 ? (
              <TableRow><TableCell colSpan={4} className="text-center py-8 text-muted-foreground">{tr("No templates yet.")}</TableCell></TableRow>
            ) : (
              templates.map((t) => (
                <TableRow key={t.id}>
                  <TableCell className="font-mono text-sm">{t.key}</TableCell>
                  <TableCell>{t.subject}</TableCell>
                  <TableCell>
                    {t.isActive
                      ? <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">{tr("Active")}</Badge>
                      : <Badge variant="secondary">{tr("Inactive")}</Badge>}
                  </TableCell>
                  <TableCell className="text-end">
                    <Button size="sm" variant="ghost" onClick={() => open(t)}><Pencil className="h-4 w-4" /></Button>
                    <Button
                      size="sm" variant="ghost" className="text-destructive"
                      onClick={async () => {
                        if (!confirm(`Delete template ${t.key}?`)) return;
                        await remove.mutateAsync(t.id);
                        toast.success(tr("Deleted"));
                      }}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <Dialog open={!!editing} onOpenChange={(o) => { if (!o) setEditing(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{editing?.id ? tr("Edit template") : tr("New template")}</DialogTitle></DialogHeader>
          {editing && (
            <div className="space-y-3">
              <div>
                <Label>{tr("Key")}</Label>
                <Input
                  value={editing.key}
                  onChange={(e) => setEditing({ ...editing, key: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_") })}
                  placeholder="e.g. order_confirmed"
                />
              </div>
              <div>
                <Label>{tr("Subject")}</Label>
                <Input value={editing.subject} onChange={(e) => setEditing({ ...editing, subject: e.target.value })} />
              </div>
              <div>
                <Label>{tr("Body")}</Label>
                <Textarea rows={6} value={editing.body} onChange={(e) => setEditing({ ...editing, body: e.target.value })} />
              </div>
              <div className="flex items-center justify-between pt-2">
                <Label>{tr("Active")}</Label>
                <Switch checked={editing.isActive} onCheckedChange={(v) => setEditing({ ...editing, isActive: v })} />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>{tr("Cancel")}</Button>
            <Button onClick={save} disabled={upsert.isPending} className="bg-brand hover:bg-brand/90 text-white">
              {upsert.isPending && <Loader2 className="h-4 w-4 animate-spin mr-2" />}{tr("Save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}