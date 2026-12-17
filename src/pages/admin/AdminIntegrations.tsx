import { useAdminText } from "@/lib/adminText";
// Shipa — the admin integrations page.
//
// What this page is
// -----------------
// The Settings tab has one configuration card for Shipa: the enable
// switch, the two dispatch modes, the active environment, the per-environment
// non-secret draft, the API key and the readiness facts.
//
// What this page deliberately does not do
// ---------------------------------------
// * It never books a shipment, never cancels one and never touches a payment.
//   The operations tabs read the Sandbox dashboard.
// * It never invents remote state. A heartbeat, an approval, a merchant
//   entitlement and a readiness fact are only ever what the server returned.
// * It never persists a secret. The API key lives in one transient string and is
//   cleared when the request finishes, when the environment changes and when
//   the page is reloaded.
// * It never silently disables anything. Disabling stays reachable even when
//   the scheduler, the key or the runtime is missing.

import { useState, type ReactNode } from "react";
import {
  Activity, AlertTriangle, CalendarDays, LayoutDashboard, Loader2, Package,
  Plug, RefreshCw, Route, ShieldAlert,
} from "lucide-react";
import { AdminGlassCard, AdminPageShell } from "@/components/admin/AdminPageShell";
import { ShipaOperations, type ShipaOperationsTab } from "@/components/admin/ShipaOperations";
import { ShipaCredentialPanel } from "@/components/admin/ShipaCredentialPanel";
import {
  ShipaConfirmationDialogs,
  ShipaEnvironmentFields,
  ShipaEnvironmentPicker,
} from "@/components/admin/ShipaEnvironmentFields";
import {
  ShipaIntegrationControls,
  ShipaReadinessPanel,
  ShipaStatusBadges,
} from "@/components/admin/ShipaReadinessPanel";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useShipaConfiguration } from "@/hooks/useShipaConfiguration";
import { CUREMED_PICKUP_PATCH } from "@/lib/shipaAdminPolicy";

const SHIPA_OPERATIONS_TABS = [
  ["overview", "Overview", LayoutDashboard],
  ["shipments", "Shipments", Package],
  ["tracking", "Tracking timeline", Route],
  ["activity", "Activity logs", Activity],
  ["exceptions", "Exceptions", AlertTriangle],
  ["report", "Daily report", CalendarDays],
] as const;

export default function AdminIntegrations() {
  const tr = useAdminText();
  const [tab, setTab] = useState<ShipaOperationsTab | "settings">("settings");
  const {
    settingsState,
    readinessState,
    saved: storedSaved,
    draft: storedDraft,
    editorEnvironment,
    apiKeyText,
    removeConfirmOpen,
    liveDialogOpen,
    reloadDialogOpen,
    pending,
    status,
    errorMessage,
    conflict,
    probeNotice,
    readinessPending,
    validationErrors,
    dirty,
    readiness,
    heartbeatCurrent,
    automaticAlreadyEnabled,
    activationIssues,
    busy,
    editorDraft,
    editorSettings,
    editorCredential,
    settingsErrorMessage,
    settingsFailed,
    probeDisabledReason,
    setReloadDialogOpen,
    setDraft,
    setApiKeyText,
    setRemoveConfirmOpen,
    setLiveDialogOpen,
    loadSettings,
    refreshReadiness,
    requestSave,
    onSaveKey,
    onRemoveKey,
    confirmLiveSave,
    requestProbe,
    requestReload,
    patchEnvironment,
    updateEditor,
    changeEditorEnvironment,
  } = useShipaConfiguration();
  // A failed read confirms nothing. The hook keeps the last copy so an
  // unsaved edit is not lost, but the page shows no stored value as current.
  const saved = settingsFailed ? null : storedSaved;
  const draft = settingsFailed ? null : storedDraft;

  const settingsContent = (
    <>
      <div className="space-y-6">
        {(settingsFailed || errorMessage !== null) && (
          <Notice
            title={settingsFailed
              ? tr("The Shipa configuration could not be read")
              : conflict
              ? "Nothing was saved"
              : "The request could not be confirmed"}
          >
            <p>{settingsFailed ? settingsErrorMessage : errorMessage}</p>
            {settingsFailed && (
              <>
                <p className="mt-2">
                  {tr("Nothing is shown as configured, because nothing could be confirmed. Try again.")}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-3"
                  onClick={() => void loadSettings()}
                  disabled={busy}
                >
                  <RefreshCw className="mr-2 h-4 w-4" /> {tr("Try again")}
                </Button>
              </>
            )}
            {conflict && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={() => setReloadDialogOpen(true)}
              >
                {tr("Reload the stored configuration")}
              </Button>
            )}
          </Notice>
        )}

        {status !== null && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-lg border border-border p-3 text-sm"
          >
            {status}
          </div>
        )}

        {automaticAlreadyEnabled && !heartbeatCurrent && (
          <Notice tone="warning" title={tr("The scheduler receipt is not current")}>
            {tr("Automatic dispatch stays enabled exactly as it is saved. Work that is already queued keeps waiting and is dispatched once the scheduler runs again — nothing is cancelled and nothing is silently switched off.")}
          </Notice>
        )}

        <AdminGlassCard
          title={tr("Shipa delivery")}
          gradient="emerald-teal-cyan"
          action={<ShipaStatusBadges settings={saved} />}
        >
          {draft === null
            ? (
              settingsFailed
                ? (
                  <p className="text-sm text-muted-foreground">
                    {tr("Configuration is unavailable. Retry the read above.")}
                  </p>
                )
                : (
                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" /> {tr("Loading the Shipa configuration…")}
                  </div>
                )
            )
            : (
              <div className="space-y-8">
                <ShipaIntegrationControls
                  enabled={draft.enabled}
                  dispatchMode={draft.dispatchMode}
                  environment={draft.environment}
                  activationIssues={activationIssues}
                  busy={busy}
                  savePending={pending === "save"}
                  dirty={dirty}
                  saveDisabled={busy || activationIssues.length > 0}
                  onEnabledChange={(enabled) =>
                    setDraft((current) => (current === null ? current : { ...current, enabled }))}
                  onDispatchModeChange={(dispatchMode) =>
                    setDraft((
                      current,
                    ) => (current === null ? current : { ...current, dispatchMode }))}
                  onEnvironmentChange={(environment) => {
                    setApiKeyText("");
                    setRemoveConfirmOpen(false);
                    setDraft((
                      current,
                    ) => (current === null ? current : { ...current, environment }));
                  }}
                  onSave={() => requestSave()}
                />

                <section className="space-y-5 border-t border-border pt-6">
                  <h3 className="text-sm font-semibold">{tr("Environment configuration")}</h3>
                  <ShipaEnvironmentPicker
                    environment={editorEnvironment}
                    busy={busy}
                    onChange={changeEditorEnvironment}
                  />
                  <ShipaEnvironmentFields
                    environment={editorEnvironment}
                    value={editorSettings ?? draft[editorEnvironment].settings}
                    weightText={editorDraft?.weightText ?? ""}
                    dimensionsText={{
                      lengthCm: editorDraft?.lengthText ?? "",
                      widthCm: editorDraft?.widthText ?? "",
                      heightCm: editorDraft?.heightText ?? "",
                    }}
                    errors={validationErrors}
                    disabled={busy}
                    onPatch={(patch) => patchEnvironment(editorEnvironment, patch)}
                    onWeightText={(weightText) =>
                      updateEditor((target) => ({ ...target, weightText }))}
                    onDimensionsText={(text) =>
                      updateEditor((target) => ({
                        ...target,
                        lengthText: text.lengthCm,
                        widthText: text.widthCm,
                        heightText: text.heightCm,
                      }))}
                    onApplyCuremedPickup={() =>
                      patchEnvironment(editorEnvironment, CUREMED_PICKUP_PATCH)}
                  />
                </section>

                {editorCredential !== null && (
                  <section className="space-y-4 border-t border-border pt-6">
                    <h3 className="text-sm font-semibold">{tr("API key")}</h3>
                    <ShipaCredentialPanel
                      environment={editorEnvironment}
                      credential={editorCredential}
                      apiKeyText={apiKeyText}
                      busy={busy}
                      removeConfirmOpen={removeConfirmOpen}
                      onRemoveConfirmOpenChange={setRemoveConfirmOpen}
                      onApiKeyText={setApiKeyText}
                      onSaveKey={onSaveKey}
                      onRemoveKey={onRemoveKey}
                    />
                  </section>
                )}

                <section className="space-y-4 border-t border-border pt-6">
                  <h3 className="text-sm font-semibold">{tr("Readiness and verification")}</h3>
                  <ShipaReadinessPanel
                    state={readinessState.status}
                    readiness={readiness}
                    errorMessage={readinessState.status === "error" ? readinessState.message : null}
                    environment={editorEnvironment}
                    probeDisabled={busy || readinessPending || dirty || apiKeyText.trim() !== "" ||
                      saved === null}
                    refreshPending={busy || readinessPending}
                    probeDisabledReason={probeDisabledReason}
                    probePending={pending === "probe"}
                    probeNotice={probeNotice}
                    onProbe={() => void requestProbe()}
                    onRetry={() => void refreshReadiness()}
                  />
                  {readinessPending && (
                    <p className="text-xs text-muted-foreground">{tr("Refreshing the readiness facts…")}</p>
                  )}
                </section>
              </div>
            )}
        </AdminGlassCard>
      </div>

      <ShipaConfirmationDialogs
        liveOpen={liveDialogOpen}
        liveMode={draft?.dispatchMode ?? "manual_after_packing"}
        onLiveOpenChange={setLiveDialogOpen}
        onConfirmLive={confirmLiveSave}
        reloadOpen={reloadDialogOpen}
        onReloadOpenChange={setReloadDialogOpen}
        onConfirmReload={() => void requestReload()}
      />
    </>
  );

  return (
    <AdminPageShell
      title={tr("Integrations")}
      subtitle={tr("Monitor Shipa Sandbox shipments and manage delivery settings.")}
      eyebrow="Integrations"
      eyebrowIcon={Plug}
      gradient="emerald-teal-cyan"
      actions={tab === "settings" && (
        <Button
          type="button"
          variant="outline"
          onClick={() => setReloadDialogOpen(true)}
          disabled={busy || draft === null}
        >
          {pending === "reload"
            ? <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            : <RefreshCw className="mr-2 h-4 w-4" />}
          {tr("Reload")}
        </Button>
      )}
    >
      <Tabs value={tab} onValueChange={(value) => setTab(value as typeof tab)} className="space-y-5">
        <TabsList aria-label={tr("Shipa integration")} className="h-auto w-full flex-wrap justify-start gap-1 p-1.5">
          {SHIPA_OPERATIONS_TABS.map(([value, label, Icon]) => (
            <TabsTrigger key={value} value={value} className="min-h-10 gap-2">
              <Icon className="h-4 w-4" aria-hidden />{tr(label)}
            </TabsTrigger>
          ))}
          <TabsTrigger value="settings" className="min-h-10 gap-2">
            <Plug className="h-4 w-4" aria-hidden />{tr("Settings")}
          </TabsTrigger>
        </TabsList>
        {tab !== "settings" && (
          <TabsContent value={tab}>
            <ShipaOperations tab={tab} onTabChange={setTab} />
          </TabsContent>
        )}
        <TabsContent value="settings" forceMount className="data-[state=inactive]:hidden">
          {settingsContent}
        </TabsContent>
      </Tabs>
    </AdminPageShell>
  );
}

/** One bounded message region. */
function Notice({
  title,
  children,
  tone = "error",
}: {
  title: string;
  children: ReactNode;
  tone?: "error" | "warning";
}) {
  return (
    <Alert variant={tone === "error" ? "destructive" : "default"}>
      <ShieldAlert className="h-4 w-4" />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
}
