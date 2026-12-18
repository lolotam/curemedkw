import { ProductImageDefaultModel } from "@/components/admin/ProductImageDefaultModel";
import { HiggsfieldConnection } from "@/components/admin/HiggsfieldConnection";
import { useLocation } from "react-router-dom";
import { useAdminText } from "@/lib/adminText";
import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Sparkles,
  Check,
  ChevronsUpDown,
  RotateCcw,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  Cpu,
  MessageSquare,
  Image as ImageIcon,
  Zap,
  Loader2,
  FileText,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/clientRuntime";
import { Card } from "@/components/ui/card";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { cn } from "@/lib/utils";
import {
  useProviderModels,
  PROVIDERS,
  PROVIDER_LABELS,
  type Provider,
  type ProviderModel,
  type ModelKind,
} from "@/lib/aiProviders";
import {
  useAiModels,
  DEFAULT_SLOTS,
  SLOT_LABELS,
  type Slot,
} from "@/lib/aiModels";
import { useUpscalePrompt, DEFAULT_UPSCALE_PROMPT } from "@/lib/upscalePrompt";
import { useLongDescPrompt, DEFAULT_LONG_DESC_PROMPT } from "@/lib/longDescPrompt";
import { useScrapeEndpoint } from "@/lib/scrapeEndpoint";
import { Textarea } from "@/components/ui/textarea";
import { Server } from "lucide-react";

function formatPricePerM(value?: string | number) {
  if (value === undefined || value === null || value === "") return "—";
  const n = typeof value === "string" ? parseFloat(value) : value;
  if (!Number.isFinite(n) || n === 0) return "—";
  const perM = n * 1_000_000;
  if (perM < 0.01) return `$${perM.toFixed(4)}`;
  if (perM < 1) return `$${perM.toFixed(3)}`;
  return `$${perM.toFixed(2)}`;
}

export default function AdminModels() {
  const tr = useAdminText();
  const { search } = useLocation();
  const oauth = new URLSearchParams(search);
  const { slots, setSlot, resetSlot, resetAll } = useAiModels();
  const cache = useQueryClient();
  const [syncing, setSyncing] = useState(false);
  const [syncResults, setSyncResults] = useState<{ provider: Provider; count: number | null }[]>([]);
  async function syncAllProviders() {
    if (syncing) return;
    setSyncing(true);
    setSyncResults([]);
    try {
      const results = await Promise.all(PROVIDERS.map(async provider => {
        try {
          const { data, error } = await supabase.functions.invoke("sync-provider-models", { body: { provider } });
          return { provider, count: !error && typeof data?.count === "number" ? data.count : null };
        } catch { return { provider, count: null }; }
      }));
      setSyncResults(results);
      await cache.invalidateQueries({ queryKey: ["provider-models"] });
      if (results.some(result => result.count === null)) toast.error(tr("Some providers could not sync. Their saved models were retained."));
      else toast.success(tr("All provider model catalogs updated and saved."));
    } finally { setSyncing(false); }
  }

  return (
    <div className="p-6 md:p-10 w-full max-w-none">
      <AdminPageHeader
        eyebrow="AI"
        eyebrowIcon={Sparkles}
        title={tr("AI Models")}
        subtitle={tr("Configure AI providers and models for chat (used by AI product import) and image generation. Within each tab, models are tried top-to-bottom — Primary first, then Fallback #2, then #3.")}
        gradient="indigo-violet-purple"
        actions={<Button onClick={() => void syncAllProviders()} disabled={syncing} className="gap-2">
          <RefreshCw className={`h-4 w-4 ${syncing ? "animate-spin" : ""}`} />
          {syncing ? tr("Syncing providers…") : tr("Sync / refresh all providers")}
        </Button>}
      />
      {syncResults.length > 0 && <div role="status" className="mb-5 flex flex-wrap gap-2">
        {syncResults.map(result => <Badge key={result.provider} variant={result.count === null ? "destructive" : "secondary"}>
          {PROVIDER_LABELS[result.provider]}: {result.count === null ? tr("Sync failed — previous catalog retained") : `${result.count} models saved`}
        </Badge>)}
      </div>}


      <Card className="p-5 mb-6 flex items-center gap-4">
        <div className="h-12 w-12 rounded-xl bg-gradient-to-br from-brand to-brand/60 flex items-center justify-center shrink-0">
          <Sparkles className="h-6 w-6 text-white" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="font-semibold text-base">{tr("Multi-provider gateway")}</h2>
            <Badge variant="secondary" className="gap-1 text-[10px]">
              <CheckCircle2 className="h-3 w-3" /> {tr("Active")}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            {tr("OpenRouter, OpenAI, Google, Anthropic, and Atlas Cloud. Each provider uses its own configured API key secret.")}
          </p>
        </div>
      </Card>

      <Tabs defaultValue={oauth.get("tab") === "image" || oauth.has("state") || oauth.has("code") || oauth.has("error") ? "image" : "chat"} className="w-full">
        <TabsList className="mb-6 grid h-auto w-full max-w-lg grid-cols-3">
          <TabsTrigger value="chat" className="min-w-0 flex-wrap gap-1.5 whitespace-normal px-1 sm:px-3">
            <MessageSquare className="h-3.5 w-3.5" /> {tr("Chat Models")}
          </TabsTrigger>
          <TabsTrigger value="image" className="min-w-0 flex-wrap gap-1.5 whitespace-normal px-1 sm:px-3">
            <ImageIcon className="h-3.5 w-3.5" /> {tr("Image Models")}
          </TabsTrigger>
          <TabsTrigger value="prompts" className="min-w-0 flex-wrap gap-1.5 whitespace-normal px-1 sm:px-3">
            <FileText className="h-3.5 w-3.5" /> {tr("Prompt Templates")}
          </TabsTrigger>
        </TabsList>

        {(["chat", "image"] as const).map((kind) => (
          <TabsContent key={kind} value={kind} className="space-y-4">
            {([0, 1, 2] as const).map((idx) => (
              <SlotCard
                key={idx}
                kind={kind}
                index={idx}
                label={SLOT_LABELS[idx]}
                slot={slots[kind][idx]}
                onChange={(v) => setSlot(kind, idx, v)}
                onReset={() => resetSlot(kind, idx)}
                isDefault={
                  slots[kind][idx].provider === DEFAULT_SLOTS[kind][idx].provider &&
                  slots[kind][idx].model === DEFAULT_SLOTS[kind][idx].model
                }
              />
            ))}
            {kind === "image" && (
              <>
                <HiggsfieldConnection />
                <ProductImageDefaultModel />
                <UpscalePromptCard />
              </>
            )}
            {kind === "chat" && (
              <>
                <LongDescPromptCard />
                <ScrapingEndpointCard />
              </>
            )}
          </TabsContent>
        ))}

        <TabsContent value="prompts" className="space-y-4">
          <UpscalePromptCard />
          <LongDescPromptCard />
          <ScrapingEndpointCard />
        </TabsContent>
      </Tabs>

      <div className="mt-6 flex justify-end">
        <Button variant="outline" size="sm" onClick={resetAll} className="gap-1.5">
          <RotateCcw className="h-3.5 w-3.5" /> {tr("Reset all to defaults")}
        </Button>
      </div>
    </div>
  );
}

function SlotCard({
  kind,
  index,
  label,
  slot,
  onChange,
  onReset,
  isDefault,
}: {
  kind: ModelKind;
  index: 0 | 1 | 2;
  label: string;
  slot: Slot;
  onChange: (v: Slot) => void;
  onReset: () => void;
  isDefault: boolean;
}) {
  const tr = useAdminText();
  return (
    <Card className="p-5">
      <div className="flex items-start gap-4">
        <div
          className={cn(
            "h-10 w-10 rounded-lg flex items-center justify-center font-bold text-sm shrink-0",
            index === 0
              ? "bg-brand text-white"
              : "bg-muted text-muted-foreground border border-border",
          )}
        >
          {index + 1}
        </div>

        <div className="flex-1 min-w-0 space-y-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2">
              <Cpu className="h-4 w-4 text-muted-foreground" />
              <h3 className="font-semibold text-sm">{label}</h3>
              {index === 0 && (
                <Badge variant="default" className="text-[10px]">{tr("Primary")}</Badge>
              )}
            </div>
            <div className="flex items-center gap-3">
              <TestConnectionButton slot={slot} kind={kind} />
              {!isDefault && (
                <button
                  type="button"
                  onClick={onReset}
                  className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
                >
                  <RotateCcw className="h-3 w-3" /> {tr("Reset to default")}
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-[180px_1fr] gap-3">
            <ProviderSelect
              value={slot.provider}
              onChange={(provider) => {
                // When provider switches, clear the model so admin must pick a valid one.
                onChange({ provider, model: "" });
              }}
            />
            <ModelSelect
              kind={kind}
              provider={slot.provider}
              value={slot.model}
              onChange={(model) => onChange({ provider: slot.provider, model })}
            />
          </div>
        </div>
      </div>
    </Card>
  );
}

function ProviderSelect({
  value,
  onChange,
}: {
  value: Provider;
  onChange: (p: Provider) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="w-full justify-between font-normal h-11"
        >
          <span className="truncate text-start">{PROVIDER_LABELS[value]}</span>
          <ChevronsUpDown className="h-4 w-4 opacity-50 shrink-0 ml-2" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[var(--radix-popover-trigger-width)] p-0 z-50 bg-popover"
        align="start"
      >
        <Command>
          <CommandList>
            <CommandGroup>
              {PROVIDERS.map((p) => (
                <CommandItem
                  key={p}
                  value={p}
                  onSelect={() => {
                    onChange(p);
                    setOpen(false);
                  }}
                >
                  <Check
                    className={cn(
                      "mr-2 h-4 w-4 shrink-0",
                      value === p ? "opacity-100" : "opacity-0",
                    )}
                  />
                  {PROVIDER_LABELS[p]}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function ModelSelect({
  kind,
  provider,
  value,
  onChange,
}: {
  kind: ModelKind;
  provider: Provider;
  value: string;
  onChange: (id: string) => void;
}) {
  const tr = useAdminText();
  const [open, setOpen] = useState(false);
  const { data, isLoading, error, refetch, isRefetching } = useProviderModels(provider);

  const filtered = useMemo(() => {
    return (data ?? []).filter((m) => m.kind === kind).sort((a, b) => a.id.localeCompare(b.id));
  }, [data, kind]);

  const selected = filtered.find((m) => m.id === value);

  if (error) {
    return (
      <div className="rounded-md border border-destructive/50 bg-destructive/5 p-3 flex items-start gap-2">
        <AlertCircle className="h-4 w-4 text-destructive mt-0.5 shrink-0" />
        <div className="flex-1 min-w-0">
          <p className="text-xs font-medium text-destructive truncate">
            {(error as Error).message || "Failed to load models"}
          </p>
          <p className="text-[10px] text-muted-foreground mt-0.5">
            {tr("Check that the provider's API key secret is configured.")}
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={() => refetch()} disabled={isRefetching}>
          {tr("Retry")}
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            className="w-full justify-between font-normal h-11"
            disabled={isLoading}
          >
            <span className="truncate text-start">
              {isLoading
                ? tr("Loading models…")
                : selected
                  ? selected.name
                  : value || `Pick a ${kind} model`}
            </span>
            <ChevronsUpDown className="h-4 w-4 opacity-50 shrink-0 ml-2" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          className="w-[var(--radix-popover-trigger-width)] p-0 z-50 bg-popover"
          align="start"
        >
          <Command>
            <CommandInput placeholder={`Search ${kind} models…`} />
            <CommandList className="max-h-80">
              <CommandEmpty>{tr("No")} {kind} {tr("models found.")}</CommandEmpty>
              <CommandGroup>
                {filtered.map((m) => (
                  <CommandItem
                    key={m.id}
                    value={`${m.id} ${m.name}`}
                    onSelect={() => {
                      onChange(m.id);
                      setOpen(false);
                    }}
                  >
                    <Check
                      className={cn(
                        "mr-2 h-4 w-4 shrink-0",
                        value === m.id ? "opacity-100" : "opacity-0",
                      )}
                    />
                    <div className="flex-1 min-w-0">
                      <div className="text-sm truncate">{m.name}</div>
                      <div className="text-[10px] text-muted-foreground truncate font-mono">
                        {m.id}
                      </div>
                    </div>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>

      {isLoading ? (
        <Skeleton className="h-9" />
      ) : selected && (selected.context_length || selected.pricing) ? (
        <div className="grid grid-cols-3 gap-2">
          <Meta label={tr("Context")} value={selected.context_length ? `${selected.context_length.toLocaleString()} tok` : "—"} />
          <Meta label={tr("In / 1M")} value={formatPricePerM(selected.pricing?.prompt)} />
          <Meta label={tr("Out / 1M")} value={formatPricePerM(selected.pricing?.completion)} />
        </div>
      ) : null}
    </div>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-border bg-muted/30 px-2.5 py-1.5">
      <div className="text-[9px] uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className="text-xs font-medium tabular-nums truncate">{value}</div>
    </div>
  );
}

function TestConnectionButton({ slot, kind }: { slot: Slot; kind: ModelKind }) {
  const tr = useAdminText();
  const [loading, setLoading] = useState(false);
  const disabled = loading || !slot.model;
  const onClick = async () => {
    if (!slot.model) {
      toast.error(tr("Pick a model first"));
      return;
    }
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("ai-test-connection", {
        body: { provider: slot.provider, model: slot.model, kind },
      });
      if (error) {
        toast.error(`Test failed: ${error.message}`);
      } else if (data?.ok) {
        toast.success(`Connection OK (${data.latency_ms}ms)`);
      } else {
        toast.error(`Test failed: ${data?.error ?? "unknown error"}`);
      }
    } catch (e) {
      toast.error(`Test failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setLoading(false);
    }
  };
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1 disabled:opacity-50"
    >
      {loading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Zap className="h-3 w-3" />}
      {tr("Test connection")}
    </button>
  );
}

function UpscalePromptCard() {
  const tr = useAdminText();
  const { prompt, loading, save, reset } = useUpscalePrompt();
  const [draft, setDraft] = useState(prompt);
  useEffect(() => { setDraft(prompt); }, [prompt]);
  const dirty = draft.trim() !== prompt.trim();
  const isDefault = prompt.trim() === DEFAULT_UPSCALE_PROMPT.trim();
  return (
    <Card className="p-5">
      <div className="flex items-start gap-4">
        <div className="h-10 w-10 rounded-lg flex items-center justify-center bg-muted text-muted-foreground border border-border shrink-0">
          <Sparkles className="h-4 w-4" />
        </div>
        <div className="flex-1 min-w-0 space-y-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <h3 className="font-semibold text-sm">{tr("AI Upscaling Prompt")}</h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                {tr("Used when admins choose the AI engine in the image upscaler. Keep it focused on preserving product details.")}
              </p>
            </div>
            {!isDefault && (
              <button
                type="button"
                onClick={reset}
                className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
              >
                <RotateCcw className="h-3 w-3" /> {tr("Reset to default")}
              </button>
            )}
          </div>
          <Textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            disabled={loading}
            rows={6}
            className="font-mono text-xs"
          />
          <div className="flex justify-end">
            <Button size="sm" onClick={() => save(draft)} disabled={!dirty || loading}>
              {tr("Save prompt")}
            </Button>
          </div>
        </div>
      </div>
    </Card>
  );
}

function LongDescPromptCard() {
  const tr = useAdminText();
  const { prompt, loading, save, reset } = useLongDescPrompt();
  const [draft, setDraft] = useState(prompt);
  useEffect(() => { setDraft(prompt); }, [prompt]);
  const dirty = draft.trim() !== prompt.trim();
  const isDefault = prompt.trim() === DEFAULT_LONG_DESC_PROMPT.trim();
  return (
    <Card className="p-5">
      <div className="flex items-start gap-4">
        <div className="h-10 w-10 rounded-lg flex items-center justify-center bg-muted text-muted-foreground border border-border shrink-0">
          <FileText className="h-4 w-4" />
        </div>
        <div className="flex-1 min-w-0 space-y-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <h3 className="font-semibold text-sm">{tr("Long Description Prompt")}</h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                {tr("Used when admins click \"AI Rewrite\" on a product's long description.")}
              </p>
            </div>
            {!isDefault && (
              <button
                type="button"
                onClick={reset}
                className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
              >
                <RotateCcw className="h-3 w-3" /> {tr("Reset to default")}
              </button>
            )}
          </div>
          <Textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            disabled={loading}
            rows={8}
            className="font-mono text-xs"
          />
          <div className="flex justify-end">
            <Button size="sm" onClick={() => save(draft)} disabled={!dirty || loading}>
              {tr("Save prompt")}
            </Button>
          </div>
        </div>
      </div>
    </Card>
  );
}

function ScrapingEndpointCard() {
  const tr = useAdminText();
  const { endpoint, loading, save } = useScrapeEndpoint();
  const [testing, setTesting] = useState(false);

  const testConnection = async () => {
    setTesting(true);
    try {
      const { data, error } = await supabase.functions.invoke("scrape-product", {
        body: { url: "https://example.com", endpoint },
      });
      if (error || data?.error) {
        toast.error(`Connection failed: ${data?.error || error?.message}`);
      } else {
        toast.success(`${endpoint === "cloud" ? "Cloud" : "Self-hosted"} endpoint is reachable`);
      }
    } catch (e) {
      toast.error(`Connection failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setTesting(false);
    }
  };

  return (
    <Card className="p-5">
      <div className="flex items-start gap-4">
        <div className="h-10 w-10 rounded-lg flex items-center justify-center bg-muted text-muted-foreground border border-border shrink-0">
          <Server className="h-4 w-4" />
        </div>
        <div className="flex-1 min-w-0 space-y-3">
          <div>
            <h3 className="font-semibold text-sm">{tr("Scraping Endpoint")}</h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              {tr("Choose which Firecrawl instance to use for AI product import.")}
            </p>
          </div>

          {loading ? (
            <Skeleton className="h-16" />
          ) : (
            <div className="space-y-2">
              <label className="flex items-center gap-3 p-3 rounded-lg border border-border hover:bg-muted/40 cursor-pointer transition-colors">
                <input
                  type="radio"
                  name="scrape-endpoint-admin"
                  value="self-hosted"
                  checked={endpoint === "self-hosted"}
                  onChange={() => save("self-hosted")}
                  className="accent-brand"
                />
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium">Self-hosted — firecrawl.curemedkw.com</div>
                  <div className="text-xs text-muted-foreground">{tr("Free, runs on your server. No API credits used.")}</div>
                </div>
                {endpoint === "self-hosted" && (
                  <Badge variant="secondary" className="text-[10px] shrink-0">{tr("Active")}</Badge>
                )}
              </label>

              <label className="flex items-center gap-3 p-3 rounded-lg border border-border hover:bg-muted/40 cursor-pointer transition-colors">
                <input
                  type="radio"
                  name="scrape-endpoint-admin"
                  value="cloud"
                  checked={endpoint === "cloud"}
                  onChange={() => save("cloud")}
                  className="accent-brand"
                />
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium">{tr("Cloud — api.firecrawl.dev")}</div>
                  <div className="text-xs text-muted-foreground">{tr("Official Firecrawl API (uses API credits).")}</div>
                </div>
                {endpoint === "cloud" && (
                  <Badge variant="secondary" className="text-[10px] shrink-0">{tr("Active")}</Badge>
                )}
              </label>
            </div>
          )}

          <div className="flex items-center gap-4 pt-1">
            <button
              type="button"
              onClick={testConnection}
              disabled={testing || loading}
              className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1 disabled:opacity-50"
            >
              {testing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Zap className="h-3 w-3" />}
              {tr("Test connection")}
            </button>
          </div>
        </div>
      </div>
    </Card>
  );
}
