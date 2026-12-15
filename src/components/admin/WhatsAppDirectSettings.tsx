import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EvolutionPairingCard } from "@/components/admin/EvolutionPairingCard";
import { callWhatsAppInbox } from "@/lib/whatsappInbox";
import { useI18n } from "@/lib/i18n";

const KNOWN_FAILURE_KEYS: Record<string, string> = {
  webhook_not_configured: "admin.whatsapp.error.webhookNotConfigured",
  not_configured: "admin.whatsapp.error.notConfigured",
  provider_unavailable: "admin.whatsapp.error.providerUnavailable",
  session_disconnected: "admin.whatsapp.error.sessionDisconnected",
  sync_conflict: "admin.whatsapp.error.syncConflict",
};

function resolveKnownFailureKey(code: string): string | null {
  return Object.prototype.hasOwnProperty.call(KNOWN_FAILURE_KEYS, code)
    ? KNOWN_FAILURE_KEYS[code]
    : null;
}

export function WhatsAppDirectSettings() {
  const { t } = useI18n();
  const cache = useQueryClient();
  const connection = useQuery({
    queryKey: ["whatsapp-inbox", "connection"],
    queryFn: () => callWhatsAppInbox<{ connected: boolean; webhookReady: boolean }>({ action: "status" }),
    refetchInterval: 15_000,
  });
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [syncFailureKey, setSyncFailureKey] = useState<string | null>(null);
  const [inboxRefreshing, setInboxRefreshing] = useState(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  async function refreshInboxStatus() {
    setInboxRefreshing(true);
    setSyncFailureKey(null);
    setConflict(false);
    try {
      await connection.refetch();
    } finally {
      if (active.current) setInboxRefreshing(false);
    }
  }

  const checking = connection.isPending || inboxRefreshing ||
    (connection.isFetching && (connection.isError || !connection.isFetchedAfterMount));
  const canSync = !checking && connection.isSuccess && connection.data?.connected === true;

  async function synchronize(force = false) {
    if (busy || !canSync) return;
    setBusy(true);
    setSyncFailureKey(null);
    setConflict(false);
    let setupComplete = false;
    try {
      await callWhatsAppInbox({ action: "webhook.ensure", force });
      setupComplete = true;
      let complete = false;
      while (!complete && active.current) {
        const receipt = await callWhatsAppInbox<{ complete: boolean; processed: number }>({ action: "sync" });
        complete = receipt.complete;
        if (active.current) setProgress(receipt.processed);
      }
      await cache.invalidateQueries({ queryKey: ["whatsapp-inbox"] });
    } catch (failure) {
      if (!active.current) return;
      const code = failure instanceof Error ? failure.message : "";
      if (!setupComplete && code === "webhook_conflict") setConflict(true);
      else setSyncFailureKey(resolveKnownFailureKey(code) ??
        (setupComplete ? "admin.whatsapp.syncFailed" : "admin.whatsapp.setupFailed"));
      if (code === "session_disconnected") await connection.refetch();
    } finally {
      if (active.current) setBusy(false);
    }
  }

  let statusKey = canSync ? "admin.whatsapp.connected" : "admin.whatsapp.statusDisconnected";
  if (checking) statusKey = "admin.whatsapp.statusChecking";
  else if (connection.isError) statusKey = resolveKnownFailureKey(connection.error.message) ?? "admin.whatsapp.statusError";

  return <div className="space-y-4">
    <EvolutionPairingCard onRefreshStatus={refreshInboxStatus} refreshing={inboxRefreshing} />
    <div className="rounded-lg border bg-card p-5 space-y-3">
      <p role="status" className={`text-sm ${connection.isError && !checking ? "text-destructive" : ""}`}>
        {t(statusKey)}
        {canSync && !connection.data.webhookReady && ` · ${t("admin.whatsapp.webhookMissing")}`}
      </p>
      <p className="text-sm text-muted-foreground">{t("admin.whatsapp.historyNote")}</p>
      <div className="flex flex-wrap gap-3">
        <Button onClick={() => void synchronize()} disabled={busy || !canSync}>
          <RefreshCw className={`me-2 h-4 w-4 ${busy ? "animate-spin" : ""}`} />
          {t("admin.whatsapp.sync")}
        </Button>
        <Button asChild variant="outline"><Link to="/admin/whatsapp/inbox"><MessageCircle className="me-2 h-4 w-4" />{t("admin.whatsapp.inbox")}</Link></Button>
      </div>
      {progress !== null && <p role="status">{t("admin.whatsapp.processed")}: {progress}</p>}
      {conflict && (
        <div role="alert" className="space-y-2">
          <p className="text-sm text-destructive">{t("admin.whatsapp.webhookConflict")}</p>
          <Button disabled={busy || !canSync} onClick={() => void synchronize(true)}>{t("admin.whatsapp.webhookForce")}</Button>
        </div>
      )}
      {syncFailureKey && <p role="alert" className="text-sm text-destructive">{t(syncFailureKey)}</p>}
    </div>
  </div>;
}
