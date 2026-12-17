import { useAdminText } from "@/lib/adminText";
// Curemed — read-only Evolution WhatsApp status banner for authenticated admins.
//
// Reads only the existing authenticated `readStatus` action when `isAdmin` is
// true. Never calls `requestConnect`, never retries failures automatically,
// never exposes QR codes, credentials, or raw server errors, and performs no
// database writes or queries.

import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, WifiOff } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  evolutionPairingClient,
  type EvolutionConnectionState,
  type EvolutionPairingClient,
} from "@/lib/evolutionPairing";

export interface EvolutionStatusBannerProps {
  /** Must be true before any status call runs or any banner renders. */
  readonly isAdmin: boolean;
  /** Read-only status client; defaults to the authenticated runtime client. */
  readonly client?: Pick<EvolutionPairingClient, "readStatus">;
  /** Optional refresh cadence in ms (default 60s; 0 disables periodic polling). */
  readonly pollIntervalMs?: number;
}

type BannerView =
  | { readonly kind: "loading" }
  | { readonly kind: "state"; readonly state: EvolutionConnectionState }
  | { readonly kind: "error"; readonly message: string };

const STATE_COPY: Record<
  EvolutionConnectionState,
  { readonly title: string; readonly detail: string }
> = {
  connected: {
    title: "WhatsApp connected",
    detail: "The business phone is paired.",
  },
  connecting: {
    title: "WhatsApp reconnecting",
    detail: "Waiting for a connection.",
  },
  disconnected: {
    title: "WhatsApp disconnected",
    detail: "Check the connection in WhatsApp settings.",
  },
  unknown: {
    title: "WhatsApp status unknown",
    detail: "The instance did not report a recognized state.",
  },
};

const AR_COPY: typeof STATE_COPY = {
  connected: { title: "واتساب متصل", detail: "هاتف العمل متصل." },
  connecting: { title: "جارٍ الاتصال بواتساب", detail: "في انتظار اكتمال الاتصال." },
  disconnected: { title: "واتساب غير متصل", detail: "تحقق من الاتصال في إعدادات واتساب." },
  unknown: { title: "حالة واتساب غير معروفة", detail: "لم ترسل الخدمة حالة اتصال معروفة." },
};

export function EvolutionStatusBanner({
  isAdmin,
  client = evolutionPairingClient,
  pollIntervalMs = 60_000,
}: EvolutionStatusBannerProps) {
  const tr = useAdminText();
  const [view, setView] = useState<BannerView>({ kind: "loading" });
  const [refreshing, setRefreshing] = useState(false);
  const [lastChecked, setLastChecked] = useState<Date | null>(null);
  const { lang, dir } = useI18n();
  const ar = lang === "ar";

  const mountedRef = useRef(true);
  const generationRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      generationRef.current += 1;
    };
  }, []);

  const refreshStatus = useCallback(
    async (showSpinner: boolean) => {
      if (!isAdmin) return;
      const generation = generationRef.current + 1;
      generationRef.current = generation;
      if (showSpinner) setRefreshing(true);

      try {
        const result = await client.readStatus();
        if (!mountedRef.current || generation !== generationRef.current) return;
        if (result.ok === true) {
          setLastChecked(new Date());
          setView({ kind: "state", state: result.connection.state });
        } else {
          setView({ kind: "error", message: result.message });
        }
      } catch {
        if (mountedRef.current && generation === generationRef.current) {
          setView({ kind: "error", message: "Could not check WhatsApp status." });
        }
      } finally {
        if (mountedRef.current && generation === generationRef.current) {
          setRefreshing(false);
        }
      }
    },
    [client, isAdmin],
  );

  useEffect(() => {
    if (!isAdmin) {
      generationRef.current += 1;
      setRefreshing(false);
      setLastChecked(null);
      setView({ kind: "loading" });
      return;
    }

    void refreshStatus(false);

    if (pollIntervalMs <= 0) return;
    const timer = setInterval(() => {
      void refreshStatus(false);
    }, pollIntervalMs);
    return () => clearInterval(timer);
  }, [isAdmin, pollIntervalMs, refreshStatus]);

  if (!isAdmin) return null;

  if (view.kind === "loading") {
    return (
      <div
        role="status"
        aria-live="polite"
        className="border-b border-border bg-background/80 backdrop-blur-sm px-6 py-2 text-xs text-muted-foreground flex items-center gap-2"
      >
        <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
        <span>{ar ? "جارٍ التحقق من اتصال واتساب…" : tr("Checking WhatsApp status…")}</span>
      </div>
    );
  }

  const isError = view.kind === "error";
  const state = view.kind === "state" ? view.state : null;
  const isHealthy = state === "connected";
  const isAlert = isError || state === "disconnected" || state === "unknown";
  const isWarning = state === "connecting" || state === "unknown";

  const copy = ar ? AR_COPY : STATE_COPY;
  const title = isError ? (ar ? "تعذّر فحص اتصال واتساب" : "WhatsApp status unavailable") : copy[view.state].title;
  const detail = isError ? (ar ? "حاول تحديث الحالة." : view.message) : copy[view.state].detail;
  const refreshLabel = ar ? "تحديث حالة واتساب" : "Refresh WhatsApp status";

  return (
    <div
      dir={dir}
      role={isAlert ? "alert" : "status"}
      aria-live={isAlert ? "assertive" : "polite"}
      className={cn(
        "border-b px-4 py-2 text-sm shrink-0 space-y-1",
        isHealthy && "border-emerald-500/20 bg-emerald-500/[0.06] text-foreground",
        isWarning && "border-amber-500/30 bg-amber-500/10 text-foreground",
        (isError || state === "disconnected") &&
          "border-destructive/40 bg-destructive/10 text-destructive",
      )}
    >
      <div className="flex items-center gap-2">
        {isHealthy ? (
          <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
        ) : state === "disconnected" || isError ? (
          <WifiOff className="h-4 w-4 shrink-0" />
        ) : (
          <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
        )}
        <span className="font-medium flex-1">{title}</span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => void refreshStatus(true)}
          disabled={refreshing}
          aria-label={refreshLabel}
          title={refreshLabel}
          className="h-7 px-2"
        >
          <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
        </Button>
      </div>
      {!isHealthy && <p className="text-xs">{detail}</p>}
      {lastChecked && <p className="text-xs text-muted-foreground">
        {ar ? "آخر فحص ناجح " : tr("Last checked")}
        <time dateTime={lastChecked.toISOString()}>{lastChecked.toLocaleTimeString(lang)}</time>
      </p>}
      {!isHealthy && <Link className="block text-xs underline" to="/admin/integrations/whatsapp">
        {ar ? "فتح إعدادات واتساب" : tr("Open WhatsApp settings")}
      </Link>}
    </div>
  );
}
