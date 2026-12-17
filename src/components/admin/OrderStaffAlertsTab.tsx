import { useAdminText } from "@/lib/adminText";
import { useEffect, useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Plus, Save, X } from "lucide-react";
import { toast } from "sonner";
import { SectionCard } from "@/components/admin/SectionCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { supabase } from "@/integrations/supabase/clientRuntime";
import { useSiteSetting, useUpdateSiteSetting } from "@/lib/db";
import {
  MAX_STAFF_LABEL_LENGTH,
  MAX_STAFF_RECIPIENTS,
  ORDER_STAFF_WHATSAPP_SETTINGS_KEY,
  STAFF_NEEDS_RECIPIENT_MESSAGE,
  hydrateOrderStaffWhatsApp,
  maskStaffPhone,
  validateStaffSettings,
  type OrderStaffWhatsAppSettings,
  type StaffRecipient,
} from "@/lib/orderStaffAlerts";

const SAVE_ERROR = "Could not save team alerts. Try again.";
const REASON_LABELS = new Map([
  ["recipient_disabled", "Recipient disabled or removed"],
  ["order_changed", "Order no longer eligible"],
  ["send_uncertain", "WhatsApp did not confirm delivery"],
]);

export function OrderStaffAlertsTab({ active = true }: { active?: boolean }) {
  const tr = useAdminText();
  const setting = useSiteSetting<unknown>(ORDER_STAFF_WHATSAPP_SETTINGS_KEY, null);
  const update = useUpdateSiteSetting();
  const [saved, setSaved] = useState<OrderStaffWhatsAppSettings | null>(null);
  const [draft, setDraft] = useState<OrderStaffWhatsAppSettings | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const formId = useId();

  useEffect(() => {
    if (saved || setting.isLoading || setting.isError) return;
    setSaved(hydrateOrderStaffWhatsApp(setting.data));
  }, [saved, setting.data, setting.isLoading, setting.isError]);

  const current = draft ?? saved;
  const dirty = JSON.stringify(current) !== JSON.stringify(saved);

  function edit(next: OrderStaffWhatsAppSettings) {
    setDraft(next);
    setErrors([]);
  }

  function save() {
    if (!current || !dirty || setting.isError || update.isPending) return;
    const validated = validateStaffSettings(current);
    if (validated.ok === false) {
      setErrors(validated.errors);
      return;
    }
    update.mutate({ key: ORDER_STAFF_WHATSAPP_SETTINGS_KEY, value: validated.value }, {
      onSuccess: () => {
        setSaved(hydrateOrderStaffWhatsApp(validated.value));
        setDraft(null);
        setErrors([]);
        toast.success(tr("Team alerts saved"));
      },
      onError: () => {
        setErrors([SAVE_ERROR]);
        toast.error(SAVE_ERROR);
      },
    });
  }

  if (setting.isError) {
    return (
      <div className="space-y-3">
        <p role="alert" className="text-sm text-destructive">{tr("Could not load team alert settings.")}</p>
        <Button type="button" variant="outline" onClick={() => void setting.refetch()}>{tr("Try again")}</Button>
      </div>
    );
  }
  if (!current) {
    return (
      <div role="status" className="flex items-center gap-2 text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> {tr("Loading team alert settings…")}
      </div>
    );
  }

  const needsRecipient = current.enabled && current.recipients.length === 0;
  const visibleErrors = needsRecipient ? [STAFF_NEEDS_RECIPIENT_MESSAGE] : errors;
  const editRecipient = (index: number, values: Partial<StaffRecipient>) => {
    edit({ ...current, recipients: current.recipients.map((row, i) => i === index ? { ...row, ...values } : row) });
  };

  return (
    <div className="space-y-8">
      <SectionCard title={tr("Team WhatsApp alerts")} description={tr("Send order alerts to your team through the store’s Evolution WhatsApp connection.")}>
        <p role="note" className="rounded-lg border border-border bg-muted/50 p-3 text-sm">
          {tr("Add only authorized staff. Alerts are sent for orders with verified online payment and for confirmed cash on delivery orders. They share the customer’s name, phone number, delivery address, items and order total. Enable customer confirmations separately in the WhatsApp tab.")}
        </p>
        <form onSubmit={(event) => { event.preventDefault(); save(); }}>
          <fieldset disabled={update.isPending} className="space-y-4">
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor={`${formId}-enabled`}>{tr("Team alerts enabled")}</Label>
              <Switch
                id={`${formId}-enabled`}
                checked={current.enabled}
                onCheckedChange={(enabled) => {
                  if (enabled && !current.recipients.length) {
                    setErrors([STAFF_NEEDS_RECIPIENT_MESSAGE]);
                  } else {
                    edit({ ...current, enabled });
                  }
                }}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              {tr("Add up to")} {MAX_STAFF_RECIPIENTS} {tr("recipients. Use a Kuwait local number or include the country code.")}
            </p>
            {current.recipients.map((row, index) => {
              const rowId = `${formId}-${index}`;
              return (
                <div key={rowId} className="grid grid-cols-[1fr_auto] items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
                  <div className="col-span-2 space-y-2 sm:col-span-1">
                    <Label htmlFor={`${rowId}-label`}>{tr("Name or label")} {index + 1} {tr("(optional)")}</Label>
                    <Input id={`${rowId}-label`} value={row.label} maxLength={MAX_STAFF_LABEL_LENGTH}
                      onChange={(event) => editRecipient(index, { label: event.target.value })} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor={`${rowId}-phone`}>{tr("Phone number")} {index + 1}</Label>
                    <Input id={`${rowId}-phone`} type="tel" dir="ltr" value={row.phone} placeholder="+965 5000 0001"
                      onChange={(event) => editRecipient(index, { phone: event.target.value })} />
                  </div>
                  <Button type="button" variant="outline" size="icon" aria-label={`Remove recipient ${index + 1}`}
                    onClick={() => {
                      const recipients = current.recipients.filter((_, i) => i !== index);
                      edit({ enabled: current.enabled && recipients.length > 0, recipients });
                    }}>
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              );
            })}
            {visibleErrors.length > 0 && (
              <div role="alert" className="space-y-1 text-sm text-destructive">
                {visibleErrors.map((message) => <p key={message}>{message}</p>)}
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" disabled={current.recipients.length >= MAX_STAFF_RECIPIENTS}
                onClick={() => edit({ ...current, recipients: [...current.recipients, { label: "", phone: "" }] })}>
                <Plus className="mr-2 h-4 w-4" /> {tr("Add recipient")}
              </Button>
              <Button type="submit" disabled={!dirty || needsRecipient || update.isPending} className="bg-brand text-white hover:bg-brand/90">
                {update.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                {tr("Save team alerts")}
              </Button>
            </div>
          </fieldset>
        </form>
      </SectionCard>
      <SectionCard title={tr("Recent team alerts")} description={tr("The last 20 delivery records, with staff phone numbers masked.")}>
        <TeamAlertLog active={active} />
      </SectionCard>
    </div>
  );
}

function TeamAlertLog({ active }: { active: boolean }) {
  const tr = useAdminText();
  const query = useQuery({
    queryKey: ["order_staff_whatsapp_alerts"],
    enabled: active,
    queryFn: async () => {
      const { data, error } = await supabase.from("order_staff_whatsapp_alerts")
        .select("id,order_id,recipient,status,reason,updated_at")
        .order("updated_at", { ascending: false }).limit(20);
      if (error) throw new Error("Could not load the alert log.");
      return (data ?? []).map(({ recipient, reason, ...row }) => ({
        ...row,
        recipient: maskStaffPhone(recipient),
        reason: reason ? REASON_LABELS.get(reason) ?? "Details unavailable" : "—",
      }));
    },
  });

  if (query.isError) return <p className="text-sm text-destructive">{tr("Could not load the alert log.")}</p>;
  if (!active || query.isLoading) return <p className="text-sm text-muted-foreground">{tr("Loading team alerts…")}</p>;
  if (!query.data?.length) return <p className="text-sm text-muted-foreground">{tr("No team alerts yet.")}</p>;

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-muted-foreground">
          <tr>
            {["Updated", "Order ID", "Recipient", "Status", "Reason"].map((header) => (
              <th key={header} scope="col" className="px-3 py-2 font-medium">{header}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {query.data.map((row) => (
            <tr key={row.id} className="border-t border-border">
              <td className="whitespace-nowrap px-3 py-2"><time dateTime={row.updated_at}>{new Date(row.updated_at).toLocaleString()}</time></td>
              <td className="px-3 py-2 font-mono text-xs">{row.order_id}</td>
              <td className="whitespace-nowrap px-3 py-2" dir="ltr">{row.recipient}</td>
              <td className="px-3 py-2"><Badge variant="secondary">{row.status}</Badge></td>
              <td className="px-3 py-2">{row.reason}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
