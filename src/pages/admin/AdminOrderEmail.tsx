import { useAdminText } from "@/lib/adminText";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Eye,
  EyeOff,
  Loader2,
  MailCheck,
  Plus,
  RotateCcw,
  Save,
  Send,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/clientRuntime";
import { useSiteSetting, useUpdateSiteSetting } from "@/lib/db";
import { MAIL_SENDER, requestOutboundProvider, validMailRecipient, type OutboundProvider } from "@/lib/orderInbox";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { reserveSample } from "@/components/admin/mail/sampleDelivery";
import { OrderStaffAlertsTab } from "@/components/admin/OrderStaffAlertsTab";
import { OrderWhatsAppTab } from "@/components/admin/OrderWhatsAppTab";
import { SectionCard } from "@/components/admin/SectionCard";
import { EmailLivePreview } from "@/components/admin/EmailLivePreview";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DEFAULT_SUBJECTS,
  DEFAULT_TEMPLATES,
  ORDER_EMAIL_TOKENS,
  buildOrderTokens,
  renderTemplate,
  SAMPLE_ITEMS,
  SAMPLE_ORDER,
  type EmailAudience,
  type EmailLang,
  type TemplateKey,
} from "@/lib/orderEmailTemplate";

const SETTINGS_KEY = "order_email";
const PROVIDER_QUERY_KEY = ["order-inbox-outbound-provider"];
const PROVIDER_LABELS = { gmail: "Gmail SMTP", resend: "Resend" } as const;
const OUTBOUND_PROVIDERS = ["gmail", "resend"] as const;
type OrderMessageChannel = "email" | "whatsapp" | "team";

interface OrderEmailSettings {
  enabled: boolean;
  smtp_host: string;
  smtp_port: number;
  smtp_secure: boolean;
  smtp_user: string;
  smtp_pass: string;
  from_email: string;
  from_name: string;
  reply_to: string;
  storefront_url: string;
  /** Legacy mirrors of admin_emails, kept in sync so an old function still works. */
  to: string;
  cc: string[];
  admin_emails: string[];
  notify_customer: boolean;
  notify_admins: boolean;
  customer_language: EmailLang;
  admin_language: EmailLang;
  subjects: Partial<Record<TemplateKey, string>>;
  templates: Partial<Record<TemplateKey, string>>;
}

const DEFAULT: OrderEmailSettings = {
  enabled: true,
  smtp_host: "",
  smtp_port: 587,
  smtp_secure: false,
  smtp_user: "",
  smtp_pass: "",
  from_email: "",
  from_name: "Curemed",
  reply_to: "",
  storefront_url: "",
  to: "",
  cc: [],
  admin_emails: [],
  notify_customer: true,
  notify_admins: true,
  customer_language: "ar",
  admin_language: "en",
  subjects: {},
  templates: {},
};

/** Older saves stored recipients as to + cc[]; admin_emails is canonical now. */
function hydrate(raw: Partial<OrderEmailSettings> | null): OrderEmailSettings {
  const merged = { ...DEFAULT, ...(raw ?? {}) };
  const adminEmails = merged.admin_emails?.length
    ? merged.admin_emails
    : [merged.to, ...(merged.cc ?? [])].filter((v) => v && v.includes("@"));
  return {
    ...merged,
    admin_emails: adminEmails,
    cc: merged.cc ?? [],
    subjects: merged.subjects ?? {},
    templates: merged.templates ?? {},
  };
}

interface EmailLogRow {
  id: string;
  audience: string;
  lang: string;
  recipient: string;
  subject: string;
  status: string;
  error_message: string | null;
  created_at: string;
}

export default function AdminOrderEmail() {
  const tr = useAdminText();
  const settingQ = useSiteSetting<Partial<OrderEmailSettings> | null>(SETTINGS_KEY, null);
  const update = useUpdateSiteSetting();

  const [draft, setDraft] = useState<OrderEmailSettings>(DEFAULT);
  const [saved, setSaved] = useState<OrderEmailSettings>(DEFAULT);
  const [hydrated, setHydrated] = useState(false);

  // Password is never round-tripped into the form — only overwritten when typed.
  const [passInput, setPassInput] = useState("");
  const [passEditing, setPassEditing] = useState(false);
  const [showPass, setShowPass] = useState(false);

  const [newAdminEmail, setNewAdminEmail] = useState("");
  const [audienceTab, setAudienceTab] = useState<EmailAudience>("customer");
  const [previewLang, setPreviewLang] = useState<EmailLang>("en");

  const [channel, setChannel] = useState<OrderMessageChannel>("email");
  const [testTo, setTestTo] = useState("");
  const [testOrderId, setTestOrderId] = useState("");
  const [sendingTest, setSendingTest] = useState(false);
  const testInFlight = useRef(false);
  const queryClient = useQueryClient();
  const providerQ = useQuery({
    queryKey: PROVIDER_QUERY_KEY,
    queryFn: () => requestOutboundProvider({ action: "provider" }),
    retry: false,
  });
  const providerState = providerQ.isSuccess ? providerQ.data : undefined;
  const legacy = providerState?.mode === "legacy";
  const inbox = providerState?.mode === "inbox";
  useEffect(() => {
    if (providerState && !legacy) setAudienceTab("customer");
  }, [providerState, legacy]);
  const [providerChoice, setProviderChoice] = useState<{ provider: OutboundProvider; revision: number }>();
  const [savingProvider, setSavingProvider] = useState(false);
  const providerInFlight = useRef(false);
  const selectedProvider = providerChoice?.revision === providerState?.revision
    ? providerChoice?.provider ?? providerState?.provider
    : providerState?.provider;
  const testAddress = inbox ? testTo.trim().toLowerCase() : testTo.trim();
  const permittedTestAddress = validMailRecipient(testAddress, 254);
  const canTest = legacy || (inbox && providerState.ready[providerState.provider] && permittedTestAddress
    && selectedProvider === providerState.provider);

  const saveProvider = async () => {
    if (providerInFlight.current || testInFlight.current || providerQ.isFetching || !inbox || !selectedProvider ||
      selectedProvider === providerState.provider || !providerState.ready[selectedProvider]) return;

    providerInFlight.current = true;
    setSavingProvider(true);
    try {
      const next = await requestOutboundProvider({
        action: "setProvider", provider: selectedProvider, revision: providerState.revision,
      });
      if (next.mode !== "inbox" || next.provider !== selectedProvider || next.revision <= providerState.revision) {
        throw new Error("unexpected_provider_state");
      }
      await queryClient.cancelQueries({ queryKey: PROVIDER_QUERY_KEY });
      queryClient.setQueryData(PROVIDER_QUERY_KEY, next);
      toast.success(tr("Outbound provider saved"));
    } catch {
      await providerQ.refetch();
      toast.error(tr("Could not confirm the provider change. Check the current delivery status."));
    } finally {
      providerInFlight.current = false;
      setProviderChoice(undefined);
      setSavingProvider(false);
    }
  };

  useEffect(() => {
    if (settingQ.isLoading || hydrated) return;
    const next = hydrate(settingQ.data ?? null);
    setDraft(next);
    setSaved(next);
    setHydrated(true);
  }, [settingQ.data, settingQ.isLoading, hydrated]);

  const dirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(saved) || (passEditing && passInput.trim().length > 0),
    [draft, saved, passEditing, passInput],
  );

  const templateKey = `${audienceTab}_${previewLang}` as TemplateKey;
  const currentTemplate = draft.templates[templateKey] || DEFAULT_TEMPLATES[templateKey];
  const currentSubject = draft.subjects[templateKey] || DEFAULT_SUBJECTS[templateKey];

  const previewHtml = useMemo(() => {
    const tokens = buildOrderTokens(SAMPLE_ORDER, SAMPLE_ITEMS, {
      lang: previewLang,
      storefrontUrl: draft.storefront_url,
      storeName: legacy ? draft.from_name : "CureMed Kuwait",
    });
    return renderTemplate(currentTemplate, tokens);
  }, [currentTemplate, previewLang, draft.storefront_url, draft.from_name, legacy]);

  const logsQ = useQuery({
    queryKey: ["order_email_logs"],
    enabled: legacy,
    queryFn: async (): Promise<EmailLogRow[]> => {
      const { data, error } = await supabase
        .from("order_email_logs" as never)
        .select("*")
        .order("created_at", { ascending: false })
        .limit(20);
      if (error) return [];
      return (data ?? []) as unknown as EmailLogRow[];
    },
  });

  /**
   * One save for the whole key. The upsert replaces `value` wholesale, so a
   * partial payload here would silently destroy the SMTP credentials.
   */
  const save = () => {
    if (!providerState) return;
    const nextPass = passEditing && passInput.trim() ? passInput.trim() : draft.smtp_pass;
    const adminEmails = draft.admin_emails.filter((e) => e.includes("@"));
    const payload: OrderEmailSettings = legacy ? {
      ...draft,
      smtp_pass: nextPass,
      smtp_port: Number(draft.smtp_port) || 587,
      admin_emails: adminEmails,
      // Mirror the legacy shape so an un-upgraded function still delivers.
      to: adminEmails[0] ?? "",
      cc: adminEmails.slice(1),
    } : {
      ...saved,
      enabled: draft.enabled,
      notify_customer: draft.notify_customer,
      customer_language: draft.customer_language,
      storefront_url: draft.storefront_url,
      subjects: draft.subjects,
      templates: draft.templates,
    };
    update.mutate(
      { key: SETTINGS_KEY, value: payload },
      {
        onSuccess: () => {
          setDraft(payload);
          setSaved(payload);
          setPassInput("");
          setPassEditing(false);
          setShowPass(false);
          toast.success(tr("Order email settings saved"));
        },
        onError: (e: unknown) => toast.error((e as Error)?.message ?? "Failed to save"),
      },
    );
  };

  const addAdminEmail = () => {
    const value = newAdminEmail.trim().toLowerCase();
    if (!value.includes("@")) return toast.error(tr("Enter a valid email address"));
    if (draft.admin_emails.includes(value)) return setNewAdminEmail("");
    setDraft({ ...draft, admin_emails: [...draft.admin_emails, value] });
    setNewAdminEmail("");
  };

  const sendTest = async () => {
    if (!canTest || testInFlight.current || providerInFlight.current || providerQ.isFetching) return;
    testInFlight.current = true;
    setSendingTest(true);
    try {
      const sample = inbox ? await reserveSample(testAddress, audienceTab, previewLang) : null;
      if (sample?.previous === "sent") return toast.success(tr("The previous test was accepted. No new email was sent."));
      if (sample?.previous === "failed") return toast.error(tr("The previous test failed. You can start a new test."));
      if (sample?.previous) return toast.message("The previous test is still unconfirmed. Check the email inbox.");
      const { data, error } = await supabase.functions.invoke("send-order-email", {
        body: {
          mode: "test",
          audience: audienceTab,
          lang: previewLang,
          test_to: testAddress || undefined,
          ...(sample ? { request_id: sample.id } : { order_id: testOrderId.trim() || undefined }),
        },
      });
      if (error) throw error;
      const res = data as {
        success?: boolean;
        skipped?: boolean;
        reason?: string;
        error?: { message?: string };
        results?: { status: string; error: string | null; reason?: string }[];
      } | null;

      const failed = res?.results?.find((r) => r.status === "failed");
      const skipped = res?.results?.find((r) => r.status === "skipped");
      const sent = res?.results?.some((r) => r.status === "sent");
      const uncertain = res?.results?.some((r) => r.status === "uncertain" || r.status === "sending");
      if (uncertain) return toast.error(res?.error?.message ?? "Test email delivery could not be confirmed.");
      if (failed || res?.skipped || (res?.success === true && (sent || skipped))) {
        sample?.release();
      }
      if (failed) return toast.error(failed.error ?? res?.error?.message ?? "Test email failed");
      if (res?.skipped || (skipped && !sent)) {
        return toast.message(`Skipped: ${res?.reason ?? skipped?.reason ?? "test email was not sent"}`);
      }
      if (res?.success === false) return toast.error(res.error?.message ?? "Test email failed");
      if (!res?.success || !sent) return toast.error(tr("Test email delivery could not be confirmed."));
      toast.success(tr("Test email sent. Check the inbox."));
    } catch {
      toast.error(tr("Test email delivery could not be confirmed."));
    } finally {
      testInFlight.current = false;
      setSendingTest(false);
      if (legacy) void logsQ.refetch();
    }
  };

  if (settingQ.isLoading) {
    return (
      <div className="p-6 md:p-10 flex items-center gap-2 text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> {tr("Loading email settings…")}
      </div>
    );
  }

  return (
    <div className="p-6 md:p-10 w-full max-w-none space-y-8">
      <AdminPageHeader
        title={tr("Order Messages")}
        subtitle={tr("Manage customer email confirmations, WhatsApp messages and team alerts.")}
        eyebrow="Automation"
        eyebrowIcon={MailCheck}
        gradient="cyan-sky-blue"
        actions={channel === "email" && (
          <div className="flex items-center gap-2">
            {dirty && <span className="text-xs text-muted-foreground">{tr("Unsaved changes")}</span>}
            <Button onClick={save} disabled={!dirty || !providerState || update.isPending} className="bg-brand hover:bg-brand/90 text-white">
              {update.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
              {tr("Save email settings")}
            </Button>
          </div>
        )}
      />

      <Tabs value={channel} onValueChange={(v) => setChannel(v as OrderMessageChannel)} className="space-y-8">
        <TabsList className="h-auto max-w-full flex-wrap justify-start">
          <TabsTrigger value="email">{tr("Email")}</TabsTrigger>
          <TabsTrigger value="whatsapp">{tr("WhatsApp")}</TabsTrigger>
          <TabsTrigger value="team">{tr("Team alerts")}</TabsTrigger>
        </TabsList>
        {/* Tabs stay mounted so switching never discards unsaved changes. */}
        <TabsContent value="email" forceMount className="space-y-8 data-[state=inactive]:hidden">

      <SectionCard title={tr("Outbound provider")} description={tr("The release mode is controlled by the operator. Order Inbox always receives mail through Resend.")}>
        {!providerState && (
          providerQ.isError ? (
            <div className="space-y-2">
              <p role="alert">{tr("Could not load the current delivery status.")}</p>
              <Button variant="outline" disabled={providerQ.isFetching} onClick={() => void providerQ.refetch()}>
                {tr("Refresh delivery status")}
              </Button>
            </div>
          ) : <p role="status">{tr("Loading delivery status…")}</p>
        )}
        {legacy && <p role="status">{tr("Legacy mode. Outbound mail uses the legacy SMTP settings below.")}</p>}
        {providerState?.mode === "paused" && <p role="status">{tr("Paused mode. Outbound mail is suspended.")}</p>}
        {inbox && (
          <div className="space-y-3">
            <p className="text-sm">{tr("From and Reply-To use")} {MAIL_SENDER}{tr(". Automatic confirmations go only to the customer.")}</p>
            {!providerState.ready.gmail && (
              <p className="text-sm text-muted-foreground">{tr("Gmail SMTP requires server setup and current verification of the orders address.")}</p>
            )}
            <p role="status" className="text-sm font-medium">
              {tr("Inbox mode. Active provider:")} {PROVIDER_LABELS[providerState.provider]}
              {!providerState.ready[providerState.provider] && " (not ready)"}
            </p>
            <fieldset className="space-y-2" disabled={savingProvider || sendingTest || providerQ.isFetching}>
              <legend className="text-sm font-medium">{tr("Choose outbound provider")}</legend>
              {OUTBOUND_PROVIDERS.map((provider) => (
                <label key={provider} className="flex items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="order-email-provider"
                    checked={selectedProvider === provider}
                    disabled={!providerState.ready[provider]}
                    onChange={() => setProviderChoice({ provider, revision: providerState.revision })}
                  />
                  {PROVIDER_LABELS[provider]} ({providerState.ready[provider] ? tr("ready") : tr("not ready")})
                </label>
              ))}
            </fieldset>
            {selectedProvider && selectedProvider !== providerState.provider && (
              <p className="text-sm text-muted-foreground">{tr("Pending change:")} {PROVIDER_LABELS[selectedProvider]}{tr(". Save before testing.")}</p>
            )}
            <Button
              onClick={saveProvider}
              disabled={savingProvider || sendingTest || providerQ.isFetching || !selectedProvider ||
                selectedProvider === providerState.provider || !providerState.ready[selectedProvider]}
            >
              {savingProvider ? tr("Saving provider…") : tr("Save outbound provider")}
            </Button>
          </div>
        )}
        <Button asChild variant="outline"><Link to="/admin/email">{tr("Open email inbox")}</Link></Button>
      </SectionCard>

      <SectionCard title={tr("Delivery")} description={tr("Control order email and customer confirmations.")}>
        <div className="flex items-center justify-between gap-4">
          <div>
            <Label>{tr("Enabled")}</Label>
            <p className="text-xs text-muted-foreground">{tr("Turn off to stop order emails and Inbox replies.")}</p>
          </div>
          <Switch checked={draft.enabled} onCheckedChange={(v) => setDraft({ ...draft, enabled: v })} />
        </div>

        <div className="grid gap-4 md:grid-cols-2 pt-2">
          <AudienceControl
            label={tr("Email the customer")}
            hint="Sent to the address on the order."
            enabled={draft.notify_customer}
            onToggle={(v) => setDraft({ ...draft, notify_customer: v })}
            lang={draft.customer_language}
            onLang={(v) => setDraft({ ...draft, customer_language: v })}
          />
          {legacy && <AudienceControl
            label={tr("Email your team")}
            hint="Sent to the admin recipients below."
            enabled={draft.notify_admins}
            onToggle={(v) => setDraft({ ...draft, notify_admins: v })}
            lang={draft.admin_language}
            onLang={(v) => setDraft({ ...draft, admin_language: v })}
          />}
        </div>
      </SectionCard>

      {legacy && <>
      <SectionCard
        title={tr("Admin recipients")}
        description={tr("The first address is the To; the rest are Cc. Customers are never Cc'd.")}
      >
        <div className="flex flex-wrap gap-2">
          {draft.admin_emails.length === 0 && (
            <p className="text-xs text-muted-foreground">{tr("No admin recipients yet.")}</p>
          )}
          {draft.admin_emails.map((email, i) => (
            <Badge key={email} variant="secondary" className="gap-1 py-1 pl-2 pr-1">
              {i === 0 && <span className="text-[10px] uppercase opacity-60">{tr("to")}</span>}
              {email}
              <button
                type="button"
                aria-label={`Remove ${email}`}
                onClick={() =>
                  setDraft({ ...draft, admin_emails: draft.admin_emails.filter((e) => e !== email) })
                }
                className="ml-1 rounded hover:bg-background/60 p-0.5"
              >
                <X className="h-3 w-3" />
              </button>
            </Badge>
          ))}
        </div>
        <div className="flex gap-2 pt-2">
          <Input
            value={newAdminEmail}
            onChange={(e) => setNewAdminEmail(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addAdminEmail())}
            placeholder="orders@curemedkw.com"
            type="email"
          />
          <Button type="button" variant="outline" onClick={addAdminEmail}>
            <Plus className="h-4 w-4 mr-1" /> {tr("Add")}
          </Button>
        </div>
      </SectionCard>

      <SectionCard title="SMTP" description={tr("Credentials are stored server-side and never exposed to the storefront.")}>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label={tr("Host")}>
            <Input value={draft.smtp_host} onChange={(e) => setDraft({ ...draft, smtp_host: e.target.value })} placeholder="smtp.example.com" />
          </Field>
          <Field label={tr("Encryption")}>
            {/*
              Port and TLS are bound together deliberately. Setting implicit TLS
              on 587 makes the client send a TLS ClientHello to a STARTTLS port;
              the server answers with its plaintext "220" greeting and the TLS
              layer reports "received corrupt message of type InvalidContentType".
              Exposing the two as free fields let that combination be saved.
            */}
            <Select
              value={draft.smtp_port === 465 ? "ssl" : "starttls"}
              onValueChange={(v) =>
                setDraft({
                  ...draft,
                  smtp_port: v === "ssl" ? 465 : 587,
                  smtp_secure: v === "ssl",
                })
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ssl">{tr("SSL/TLS — port 465 (recommended)")}</SelectItem>
                <SelectItem value="starttls">{tr("STARTTLS — port 587")}</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field label={tr("Username")}>
            <Input value={draft.smtp_user} onChange={(e) => setDraft({ ...draft, smtp_user: e.target.value })} autoComplete="off" />
          </Field>
          <Field label={tr("Password")}>
            <div className="flex gap-2">
              <Input
                type={showPass ? "text" : "password"}
                value={passEditing ? passInput : draft.smtp_pass ? "••••••••" : ""}
                onChange={(e) => {
                  setPassEditing(true);
                  setPassInput(e.target.value);
                }}
                onFocus={() => setPassEditing(true)}
                placeholder={draft.smtp_pass ? tr("Stored — type to replace") : tr("SMTP password")}
                autoComplete="new-password"
              />
              <Button type="button" variant="outline" size="icon" onClick={() => setShowPass((v) => !v)} aria-label={tr("Toggle password visibility")}>
                {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </Button>
            </div>
          </Field>
          <Field label={tr("From email")}>
            <Input value={draft.from_email} onChange={(e) => setDraft({ ...draft, from_email: e.target.value })} placeholder="no-reply@curemedkw.com" />
          </Field>
          <Field label={tr("From name")}>
            <Input value={draft.from_name} onChange={(e) => setDraft({ ...draft, from_name: e.target.value })} />
          </Field>
          <Field label={tr("Reply-to (optional)")}>
            <Input value={draft.reply_to} onChange={(e) => setDraft({ ...draft, reply_to: e.target.value })} placeholder="support@curemedkw.com" />
          </Field>
        </div>
        {draft.smtp_port !== 465 && (
          <p className="text-xs text-amber-600 dark:text-amber-500 pt-1">
            {tr("Gmail requires SSL/TLS on port 465 — STARTTLS on 587 is not negotiated by the mail library this function uses, and sends will fail.")}
          </p>
        )}
      </SectionCard>
      </>}

      <div className="grid gap-6 lg:grid-cols-2 items-start">
        <SectionCard
          title={tr("Templates")}
          description={legacy
            ? tr("Customize customer and admin templates. Cash on delivery uses built-in confirmation templates.")
            : tr("Customize customer emails in English and Arabic. Cash on delivery uses built-in confirmation templates.")}
        >
          <Field label={tr("Storefront URL")}>
            <Input value={draft.storefront_url} onChange={(e) => setDraft({ ...draft, storefront_url: e.target.value })} placeholder="https://curemedkw.com" />
          </Field>
          <div className="flex flex-wrap items-center gap-3">
            <Tabs value={audienceTab} onValueChange={(v) => setAudienceTab(v as EmailAudience)}>
              <TabsList className="h-auto max-w-full flex-wrap justify-start">
                <TabsTrigger value="customer">{tr("Customer")}</TabsTrigger>
                {legacy && <TabsTrigger value="admin">{tr("Admin")}</TabsTrigger>}
              </TabsList>
            </Tabs>
            <div className="flex items-center gap-1 rounded-md border border-border overflow-hidden text-xs">
              {(["en", "ar"] as const).map((l) => (
                <button
                  key={l}
                  type="button"
                  onClick={() => setPreviewLang(l)}
                  aria-pressed={previewLang === l}
                  className={
                    previewLang === l
                      ? "px-3 py-1.5 bg-brand text-white"
                      : "px-3 py-1.5 bg-background hover:bg-muted text-muted-foreground"
                  }
                >
                  {l.toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          <TemplateForm
            templateKey={templateKey}
            subject={currentSubject}
            html={currentTemplate}
            isCustomSubject={Boolean(draft.subjects[templateKey])}
            isCustomHtml={Boolean(draft.templates[templateKey])}
            onSubject={(v) => setDraft({ ...draft, subjects: { ...draft.subjects, [templateKey]: v } })}
            onHtml={(v) => setDraft({ ...draft, templates: { ...draft.templates, [templateKey]: v } })}
            onResetSubject={() => {
              const next = { ...draft.subjects };
              delete next[templateKey];
              setDraft({ ...draft, subjects: next });
            }}
            onResetHtml={() => {
              const next = { ...draft.templates };
              delete next[templateKey];
              setDraft({ ...draft, templates: next });
            }}
          />
        </SectionCard>

        <div className="lg:sticky lg:top-6 space-y-4">
          <EmailLivePreview html={previewHtml} />
          {(inbox || legacy) && <SectionCard title={tr("Send a test")} description={inbox
            ? tr("Uses the sample order and sends only to the permitted address you enter.")
            : tr("Use the sample order or enter a real order ID.")}>
            <div className="grid gap-3">
              <Field label={tr("Send to")} htmlFor="order-email-test-address">
                <Input id="order-email-test-address" value={testTo} onChange={(e) => setTestTo(e.target.value)}
                  placeholder="you@example.com" type="email" required={inbox} disabled={sendingTest} />
              </Field>
              {inbox && testAddress && !permittedTestAddress && (
                <p className="text-xs text-destructive">{tr("Enter a valid test address other than the order inbox or company info mailbox.")}</p>
              )}
              {legacy && <Field label={tr("Order id (optional)")} htmlFor="order-email-test-order">
                <Input id="order-email-test-order" value={testOrderId} onChange={(e) => setTestOrderId(e.target.value)}
                  placeholder={tr("Render a real order's line items")} disabled={sendingTest} />
              </Field>}
              <p className="text-xs text-muted-foreground">
                {tr("Sends the")} <strong>{audienceTab}</strong> {tr("template in")} <strong>{previewLang.toUpperCase()}</strong>.
              </p>
              <Button type="button" variant="outline" onClick={sendTest}
                disabled={!canTest || sendingTest || savingProvider || providerQ.isFetching}>
                {sendingTest ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Send className="h-4 w-4 mr-2" />}
                {tr("Send test")}
              </Button>
            </div>
          </SectionCard>}
        </div>
      </div>

      {legacy && <SectionCard title={tr("Recent sends")} description={tr("One row per email. Written even when a send fails.")}>
        {logsQ.isLoading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> {tr("Loading…")}
          </div>
        ) : (logsQ.data ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">{tr("No emails sent yet.")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-start text-xs text-muted-foreground border-b border-border">
                  <th className="py-2 pr-4 font-medium">{tr("When")}</th>
                  <th className="py-2 pr-4 font-medium">{tr("Audience")}</th>
                  <th className="py-2 pr-4 font-medium">{tr("Lang")}</th>
                  <th className="py-2 pr-4 font-medium">{tr("Recipient")}</th>
                  <th className="py-2 pr-4 font-medium">{tr("Status")}</th>
                </tr>
              </thead>
              <tbody>
                {(logsQ.data ?? []).map((row) => (
                  <tr key={row.id} className="border-b border-border/60">
                    <td className="py-2 pr-4 whitespace-nowrap text-xs text-muted-foreground">
                      {new Date(row.created_at).toLocaleString()}
                    </td>
                    <td className="py-2 pr-4">{row.audience}</td>
                    <td className="py-2 pr-4 uppercase text-xs">{row.lang}</td>
                    <td className="py-2 pr-4 break-all">{row.recipient}</td>
                    <td className="py-2 pr-4">
                      <Badge variant={row.status === "sent" ? "secondary" : "destructive"}>{row.status}</Badge>
                      {row.error_message && (
                        <span className="block text-xs text-destructive mt-1">{row.error_message}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>}
        </TabsContent>
        <TabsContent value="whatsapp" forceMount className="data-[state=inactive]:hidden">
          <OrderWhatsAppTab />
        </TabsContent>
        <TabsContent value="team" forceMount className="data-[state=inactive]:hidden">
          <OrderStaffAlertsTab active={channel === "team"} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function Field({ label, htmlFor, children }: { label: string; htmlFor?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor} className="text-xs">{label}</Label>
      {children}
    </div>
  );
}

function AudienceControl({
  label,
  hint,
  enabled,
  onToggle,
  lang,
  onLang,
}: {
  label: string;
  hint: string;
  enabled: boolean;
  onToggle: (v: boolean) => void;
  lang: EmailLang;
  onLang: (v: EmailLang) => void;
}) {
  const tr = useAdminText();
  return (
    <div className="rounded-xl border border-border p-4 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <Label>{label}</Label>
          <p className="text-xs text-muted-foreground">{hint}</p>
        </div>
        <Switch checked={enabled} onCheckedChange={onToggle} />
      </div>
      <Select value={lang} onValueChange={(v) => onLang(v as EmailLang)}>
        <SelectTrigger>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="en">{tr("English")}</SelectItem>
          <SelectItem value="ar">العربية</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}

function TemplateForm({
  templateKey,
  subject,
  html,
  isCustomSubject,
  isCustomHtml,
  onSubject,
  onHtml,
  onResetSubject,
  onResetHtml,
}: {
  templateKey: TemplateKey;
  subject: string;
  html: string;
  isCustomSubject: boolean;
  isCustomHtml: boolean;
  onSubject: (v: string) => void;
  onHtml: (v: string) => void;
  onResetSubject: () => void;
  onResetHtml: () => void;
}) {
  const tr = useAdminText();
  const htmlRef = useRef<HTMLTextAreaElement>(null);

  const insertToken = (token: string) => {
    const el = htmlRef.current;
    const snippet = `{{${token}}}`;
    if (!el) return onHtml(html + snippet);
    const start = el.selectionStart ?? html.length;
    const end = el.selectionEnd ?? html.length;
    onHtml(html.slice(0, start) + snippet + html.slice(end));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + snippet.length, start + snippet.length);
    });
  };

  return (
    <div className="space-y-4" key={templateKey}>
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <Label className="text-xs">{tr("Subject")}</Label>
          {isCustomSubject && (
            <button type="button" onClick={onResetSubject} className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1">
              <RotateCcw className="h-3 w-3" /> {tr("Reset to default")}
            </button>
          )}
        </div>
        <Input value={subject} onChange={(e) => onSubject(e.target.value)} className="font-mono text-xs" />
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <Label className="text-xs">{tr("HTML body")}</Label>
          {isCustomHtml && (
            <button type="button" onClick={onResetHtml} className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1">
              <RotateCcw className="h-3 w-3" /> {tr("Reset to default")}
            </button>
          )}
        </div>
        <Textarea
          ref={htmlRef}
          value={html}
          onChange={(e) => onHtml(e.target.value)}
          rows={22}
          className="font-mono text-xs"
          spellCheck={false}
        />
      </div>

      <div className="space-y-1.5">
        <Label className="text-xs">{tr("Placeholders — click to insert")}</Label>
        <div className="flex flex-wrap gap-1.5">
          {ORDER_EMAIL_TOKENS.map((token) => (
            <button
              key={token}
              type="button"
              onClick={() => insertToken(token)}
              className="rounded border border-border bg-muted/50 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              {`{{${token}}}`}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
