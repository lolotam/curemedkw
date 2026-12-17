import { useAdminText } from "@/lib/adminText";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  MessageCircle, Plus, X, Send, Loader2, Eye, EyeOff, KeyRound,
  Wifi, CheckCircle2, AlertTriangle, ExternalLink,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/clientRuntime";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { WhatsAppDirectSettings } from "@/components/admin/WhatsAppDirectSettings";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

interface WaSettings {
  enabled: boolean;
  language: "ar" | "en";
  api_key: string;
  /** Blank = use the edge function's built-in Postora URL. */
  endpoint: string;
  admin_numbers: string[];
  events: {
    order_paid: boolean;
    order_shipped: boolean;
    admin_new_order: boolean;
    cart_abandoned: boolean;
    review_request: boolean;
  };
  templates: Record<string, string>;
}

/** Shape returned by send-whatsapp's `{ action: "diagnose" }` probe. */
interface WaHealth {
  ok: boolean;
  endpoint: string;
  http_status?: number;
  api_key_valid?: boolean;
  whatsapp_connected?: boolean;
  account?: { username?: string; display_name?: string | null } | null;
  connect_url?: string | null;
  reason?: string;
  message?: string | null;
}

const DEFAULT: WaSettings = {
  enabled: true,
  language: "ar",
  api_key: "",
  endpoint: "",
  admin_numbers: [],
  events: {
    order_paid: true,
    order_shipped: false,
    admin_new_order: true,
    cart_abandoned: false,
    review_request: false,
  },
  templates: {},
};

const EVENTS: { key: keyof WaSettings["events"]; label: string; hint: string }[] = [
  { key: "admin_new_order", label: "Admin: new order alert", hint: "Sent to your admin numbers after every checkout" },
  { key: "order_paid", label: "Customer: order confirmation", hint: "Sent to the customer right after checkout" },
  { key: "order_shipped", label: "Customer: order shipped", hint: "Sent when an admin marks the order shipped" },
  { key: "cart_abandoned", label: "Customer: abandoned cart", hint: "(Future — needs cron)" },
  { key: "review_request", label: "Customer: review request", hint: "(Future — needs scheduler)" },
];

const TEMPLATE_FIELDS: { eventKey: string; placeholders: string }[] = [
  { eventKey: "admin_new_order", placeholders: "{{order_number}} {{customer_name}} {{customer_phone}} {{total}} {{items_summary}}" },
  { eventKey: "order_paid", placeholders: "{{customer_name}} {{order_number}} {{total}} {{invoice_url}}" },
  { eventKey: "order_shipped", placeholders: "{{order_number}} {{customer_name}}" },
];

export default function AdminWhatsApp() {
  const tr = useAdminText();
  return <Tabs defaultValue="direct" className="space-y-5">
    <TabsList className="h-auto max-w-full flex-wrap justify-start"><TabsTrigger value="postora">{tr("Postora connector")}</TabsTrigger><TabsTrigger value="direct">{tr("Direct API (Evolution)")}</TabsTrigger></TabsList>
    <TabsContent value="postora"><PostoraSettings /></TabsContent>
    <TabsContent value="direct"><WhatsAppDirectSettings /></TabsContent>
  </Tabs>;
}

function PostoraSettings() {
  const tr = useAdminText();
  const qc = useQueryClient();
  const [s, setS] = useState<WaSettings>(DEFAULT);
  const [newNum, setNewNum] = useState("");
  const [saving, setSaving] = useState(false);
  const [testTo, setTestTo] = useState("");
  const [sendingTest, setSendingTest] = useState(false);
  const [keyInput, setKeyInput] = useState("");
  const [keyEditing, setKeyEditing] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [checking, setChecking] = useState(false);
  const [health, setHealth] = useState<WaHealth | null>(null);

  const settingsQ = useQuery({
    queryKey: ["wa_settings"],
    queryFn: async () => {
      const { data } = await supabase
        .from("site_settings")
        .select("value")
        .eq("key", "whatsapp_integration")
        .maybeSingle();
      return (data?.value as any as WaSettings) ?? null;
    },
  });

  useEffect(() => {
    if (settingsQ.data) setS({ ...DEFAULT, ...settingsQ.data, events: { ...DEFAULT.events, ...(settingsQ.data.events ?? {}) } });
  }, [settingsQ.data]);

  const logsQ = useQuery({
    queryKey: ["wa_logs"],
    queryFn: async () => {
      const { data } = await supabase
        .from("whatsapp_send_logs")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(50);
      return data ?? [];
    },
    refetchInterval: 10000,
  });

  const save = async () => {
    setSaving(true);
    // Merge new key only if the admin typed one; otherwise keep stored value.
    const nextKey = keyEditing && keyInput.trim() ? keyInput.trim() : s.api_key;
    const payload: WaSettings = { ...s, api_key: nextKey };
    const { error } = await supabase
      .from("site_settings")
      .upsert({ key: "whatsapp_integration", value: payload as any }, { onConflict: "key" });
    setSaving(false);
    if (error) return toast.error(error.message);
    setS(payload);
    setKeyInput("");
    setKeyEditing(false);
    setShowKey(false);
    toast.success(tr("Settings saved"));
    qc.invalidateQueries({ queryKey: ["wa_settings"] });
  };

  const addNumber = () => {
    const n = newNum.replace(/[^\d+]/g, "");
    if (n.length < 6) return toast.error(tr("Enter a valid number with country code"));
    if (s.admin_numbers.includes(n)) return;
    setS({ ...s, admin_numbers: [...s.admin_numbers, n] });
    setNewNum("");
  };

  // Reads the SAVED settings server-side, so an unsaved key edit is not tested.
  const testConnection = async () => {
    setChecking(true);
    const { data, error } = await supabase.functions.invoke("send-whatsapp", {
      body: { action: "diagnose" },
    });
    setChecking(false);
    if (error) return toast.error(error.message);
    const h = data as WaHealth;
    setHealth(h);
    if (h.ok) toast.success(`Connected as ${h.account?.username ?? "WhatsApp account"}`);
    else toast.error(h.message ?? "Not connected — see details below");
  };

  const sendTest = async () => {
    if (!testTo) return toast.error(tr("Enter a test number"));
    setSendingTest(true);
    const { data, error } = await supabase.functions.invoke("send-whatsapp", {
      body: { event: "test", to: [testTo], data: {} },
    });
    setSendingTest(false);
    if (error) return toast.error(error.message);
    if ((data as any)?.skipped) toast.message(`Skipped: ${(data as any).reason}`);
    else toast.success(tr("Test sent — check WhatsApp & the log below"));
    qc.invalidateQueries({ queryKey: ["wa_logs"] });
  };

  return (
    <div className="p-6 md:p-10 max-w-5xl space-y-8">
      <header className="flex items-center gap-3">
        <div className="h-11 w-11 rounded-xl bg-[hsl(142,70%,49%)]/15 text-[hsl(142,70%,35%)] flex items-center justify-center">
          <MessageCircle className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-2xl font-bold">{tr("WhatsApp (Postora)")}</h1>
          <p className="text-sm text-muted-foreground">{tr("Order alerts & customer messages via your Postora WhatsApp account.")}</p>
        </div>
      </header>

      {/* Master toggle */}
      <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <Label className="text-base">{tr("Integration enabled")}</Label>
            <p className="text-xs text-muted-foreground">{tr("If off, no messages will be sent.")}</p>
          </div>
          <Switch checked={s.enabled} onCheckedChange={(v) => setS({ ...s, enabled: v })} />
        </div>
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <Label>{tr("Default message language")}</Label>
            <Select value={s.language} onValueChange={(v: "ar" | "en") => setS({ ...s, language: v })}>
              <SelectTrigger className="mt-1.5"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="ar">{tr("Arabic")}</SelectItem>
                <SelectItem value="en">{tr("English")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>

      {/* Postora API key */}
      <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-muted-foreground" />
            <Label className="text-base">{tr("Postora API key")}</Label>
          </div>
          <Badge variant={s.api_key ? "default" : "secondary"}>
            {s.api_key ? `Key set •••• ${s.api_key.slice(-4)}` : tr("No key")}
          </Badge>
        </div>
        <p className="text-xs text-muted-foreground">
          {tr("Paste the API key from your Postora account. Saved to the database and used by all WhatsApp messages — switch accounts anytime by pasting a new key and hitting Save.")}
        </p>
        {keyEditing ? (
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Input
                type={showKey ? "text" : "password"}
                placeholder={tr("Paste new Postora API key")}
                value={keyInput}
                onChange={(e) => setKeyInput(e.target.value)}
                autoComplete="off"
                className="pe-10"
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                className="absolute end-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                aria-label={showKey ? tr("Hide key") : tr("Show key")}
              >
                {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={() => { setKeyEditing(false); setKeyInput(""); setShowKey(false); }}
            >
              {tr("Cancel")}
            </Button>
          </div>
        ) : (
          <Button type="button" variant="outline" onClick={() => setKeyEditing(true)}>
            {s.api_key ? tr("Replace key") : tr("Add key")}
          </Button>
        )}
        {keyEditing && (
          <p className="text-xs text-muted-foreground">{tr("Click")} <b>{tr("Save settings")}</b> {tr("below to apply the new key.")}</p>
        )}
      </div>

      {/* Connection */}
      <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Wifi className="h-4 w-4 text-muted-foreground" />
          <Label className="text-base">{tr("Connection")}</Label>
        </div>
        <div>
          <Label className="text-sm">{tr("Postora endpoint")}</Label>
          <Input
            className="mt-1.5 font-mono text-xs"
            placeholder="https://api.postora.cloud/functions/v1/ecommerce-whatsapp-api"
            value={s.endpoint}
            onChange={(e) => setS({ ...s, endpoint: e.target.value })}
          />
          <p className="text-xs text-muted-foreground mt-1.5">
            {tr("Leave blank to use the built-in default. Only")} <code>api.postora.cloud</code> {tr("and")}{" "}
            <code>postora.cloud</code> {tr("over HTTPS are accepted — any other host is ignored and the default is used, so this field cannot redirect your API key elsewhere.")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" onClick={testConnection} disabled={checking}>
            {checking ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wifi className="h-4 w-4" />}
            <span className="ml-2">{tr("Test connection")}</span>
          </Button>
          <p className="text-xs text-muted-foreground flex-1 min-w-[16rem]">
            {tr("Checks the saved key without sending a message — save first if you just edited it.")}
          </p>
        </div>

        {health && (
          <div
            className={`rounded-xl border p-3 space-y-2 ${
              health.ok ? "border-emerald-500/40 bg-emerald-500/5" : "border-destructive/40 bg-destructive/5"
            }`}
          >
            <div className="flex items-center gap-2 font-medium text-sm">
              {health.ok
                ? <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                : <AlertTriangle className="h-4 w-4 text-destructive" />}
              {health.ok ? tr("Ready to send") : tr("Not ready")}
            </div>
            <ul className="text-xs text-muted-foreground space-y-1">
              <li>{tr("Endpoint reachable:")} <b>{health.reason === "unreachable" ? tr("no") : tr("yes")}</b></li>
              <li>{tr("API key valid:")} <b>{health.api_key_valid ? tr("yes") : tr("no")}</b></li>
              <li>
                {tr("WhatsApp account connected:")}{" "}
                <b>{health.whatsapp_connected ? `yes — ${health.account?.username ?? ""}` : tr("no")}</b>
              </li>
              {health.message && <li className="text-destructive break-words">{health.message}</li>}
            </ul>
            {health.connect_url && (
              <a
                href={health.connect_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs text-brand hover:underline"
              >
                {tr("Connect WhatsApp in Postora")} <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        )}
      </div>

      {/* Admin numbers */}
      <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
        <Label className="text-base">{tr("Admin WhatsApp numbers")}</Label>
        <p className="text-xs text-muted-foreground">{tr("Include country code, no spaces. e.g. 96560003759")}</p>
        <div className="flex gap-2">
          <Input
            placeholder="96560003759"
            value={newNum}
            onChange={(e) => setNewNum(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addNumber())}
          />
          <Button type="button" onClick={addNumber}><Plus className="h-4 w-4" /></Button>
        </div>
        <div className="flex flex-wrap gap-2 pt-2">
          {s.admin_numbers.length === 0 && (
            <p className={`text-xs ${s.events.admin_new_order ? "text-destructive" : "text-muted-foreground"}`}>
              {s.events.admin_new_order
                ? tr("No admin numbers — the new-order alert is on but has nowhere to send.")
                : tr("No admin numbers yet.")}
            </p>
          )}
          {s.admin_numbers.map((n) => (
            <Badge key={n} variant="secondary" className="gap-1.5">
              {n}
              <button onClick={() => setS({ ...s, admin_numbers: s.admin_numbers.filter((x) => x !== n) })}>
                <X className="h-3 w-3" />
              </button>
            </Badge>
          ))}
        </div>
      </div>

      {/* Events */}
      <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
        <Label className="text-base">{tr("Events")}</Label>
        {EVENTS.map((ev) => (
          <div key={ev.key} className="flex items-start justify-between gap-4 py-2 border-b border-border last:border-0">
            <div>
              <p className="font-medium text-sm">{tr(ev.label)}</p>
              <p className="text-xs text-muted-foreground">{tr(ev.hint)}</p>
            </div>
            <Switch
              checked={s.events[ev.key]}
              onCheckedChange={(v) => setS({ ...s, events: { ...s.events, [ev.key]: v } })}
            />
          </div>
        ))}
      </div>

      {/* Templates */}
      <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
        <Label className="text-base">{tr("Custom templates (optional)")}</Label>
        <p className="text-xs text-muted-foreground">{tr("Leave blank to use defaults. Suffix is the language code.")}</p>
        {TEMPLATE_FIELDS.map((f) => (
          <div key={f.eventKey} className="space-y-2">
            <Label className="text-sm">{f.eventKey} — {s.language}</Label>
            <Textarea
              rows={3}
              placeholder={`Default will be used. Placeholders: ${f.placeholders}`}
              value={s.templates[`${f.eventKey}_${s.language}`] ?? ""}
              onChange={(e) => setS({ ...s, templates: { ...s.templates, [`${f.eventKey}_${s.language}`]: e.target.value } })}
            />
          </div>
        ))}
      </div>

      <div className="flex gap-3">
        <Button onClick={save} disabled={saving} className="bg-brand hover:bg-brand/90 text-white">
          {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
          {tr("Save settings")}
        </Button>
      </div>

      <div className="rounded-2xl border border-border bg-card p-5 space-y-3">
        <Label className="text-base">{tr("Send a test message")}</Label>
        <div className="flex gap-2">
          <Input placeholder="96560003759" value={testTo} onChange={(e) => setTestTo(e.target.value)} />
          <Button onClick={sendTest} disabled={sendingTest} variant="outline">
            {sendingTest ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            <span className="ml-2">{tr("Send")}</span>
          </Button>
        </div>
      </div>

      {/* Logs */}
      <div className="rounded-2xl border border-border bg-card p-5">
        <div className="flex items-center justify-between mb-3">
          <Label className="text-base">{tr("Recent activity")}</Label>
          <Button size="sm" variant="ghost" onClick={() => logsQ.refetch()}>{tr("Refresh")}</Button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs uppercase text-muted-foreground border-b border-border">
              <tr>
                <th className="text-start py-2 pr-3">{tr("Time")}</th>
                <th className="text-start py-2 pr-3">{tr("Event")}</th>
                <th className="text-start py-2 pr-3">{tr("Recipient")}</th>
                <th className="text-start py-2 pr-3">{tr("Status")}</th>
                <th className="text-start py-2">{tr("Error")}</th>
              </tr>
            </thead>
            <tbody>
              {(logsQ.data ?? []).length === 0 && (
                <tr><td colSpan={5} className="py-6 text-center text-muted-foreground text-xs">{tr("No messages sent yet.")}</td></tr>
              )}
              {(logsQ.data ?? []).map((l: any) => (
                <tr key={l.id} className="border-b border-border/50">
                  <td className="py-2 pr-3 text-xs text-muted-foreground">{new Date(l.created_at).toLocaleString()}</td>
                  <td className="py-2 pr-3 font-mono text-xs">{l.event}</td>
                  <td className="py-2 pr-3 font-mono text-xs">{l.recipient}</td>
                  <td className="py-2 pr-3">
                    <Badge variant={l.status === "sent" ? "default" : l.status === "failed" ? "destructive" : "secondary"}>
                      {l.status}
                    </Badge>
                  </td>
                  <td className="py-2 text-xs text-destructive max-w-md truncate" title={l.error_message ?? ""}>{l.error_message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>


    </div>
  );
}
