import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FunctionsHttpError } from "@supabase/supabase-js";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WhatsAppDirectSettings } from "@/components/admin/WhatsAppDirectSettings";
import { EVOLUTION_PAIRING_ERROR_MESSAGES } from "@/lib/evolutionPairing";
import { I18nProvider, TRANSLATIONS } from "@/lib/i18n";

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));

vi.mock("@/integrations/supabase/clientRuntime", () => ({
  supabase: {
    functions: { invoke: invokeMock },
    auth: {
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
  },
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function pairingOk(state: "connected" | "disconnected" | "connecting" | "unknown" = "connected") {
  return { data: { success: true, connection: { state, qrDataUrl: null } }, error: null };
}

function pairingHttpError(code: string, message = "raw pairing detail", status = 503) {
  return {
    data: null,
    error: { context: new Response(JSON.stringify({ success: false, error: { code, message } }), { status }) },
  };
}

function inboxOk(data: unknown) {
  return { data: { success: true, data }, error: null };
}

function inboxHttpError(code: string, message = "raw server detail", status = 503) {
  const response = new Response(JSON.stringify({ success: false, error: { code, message } }), { status });
  return { data: null, error: new FunctionsHttpError(response) };
}

function renderSettings(withProvider = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        {withProvider ? (
          <I18nProvider>
            <WhatsAppDirectSettings />
          </I18nProvider>
        ) : (
          <WhatsAppDirectSettings />
        )}
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { client, ...render(tree) };
}

function inboxActions(): string[] {
  return invokeMock.mock.calls
    .filter(([fn]) => fn === "whatsapp-inbox")
    .map(([, opts]) => String((opts as { body: { action: string } }).body.action));
}

function pairingActions(): string[] {
  return invokeMock.mock.calls
    .filter(([fn]) => fn === "whatsapp-pairing")
    .map(([, opts]) => String((opts as { body: { action: string } }).body.action));
}

describe("WhatsAppDirectSettings", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    window.localStorage.clear();
  });

  afterEach(() => {
    window.localStorage.clear();
  });

  it("explains rejected pairing in Arabic while the phone is disconnected and leaves sync disabled", async () => {
    window.localStorage.setItem("curemed.lang", "ar");
    invokeMock.mockImplementation(async (fn: string, opts: { body: { action: string } }) => {
      if (fn === "whatsapp-inbox") return inboxOk({ connected: false, webhookReady: false });
      return opts.body.action === "connect"
        ? pairingHttpError("pairing_rejected", "private provider detail", 409)
        : pairingOk("disconnected");
    });
    renderSettings(true);
    await screen.findByText(TRANSLATIONS["admin.whatsapp.statusDisconnected"].ar);
    fireEvent.click(screen.getByRole("button", { name: "Show pairing code" }));
    expect(await screen.findByText(/رفض Evolution طلب الربط/)).toBeInTheDocument();
    expect(screen.queryByText(/private provider detail/)).toBeNull();
    expect(screen.getByRole("button", { name: TRANSLATIONS["admin.whatsapp.sync"].ar })).toBeDisabled();
    expect(pairingActions()).toEqual(["status", "connect"]);
    expect(inboxActions()).toEqual(["status"]);
  });

  it("distinguishes pending, error, and disconnected inbox states and hides raw error text", async () => {
    const inboxPending = deferred<ReturnType<typeof inboxHttpError>>();
    invokeMock.mockImplementation((fn: string) => {
      if (fn === "whatsapp-pairing") return Promise.resolve(pairingOk("disconnected"));
      return inboxPending.promise;
    });

    renderSettings();

    expect(screen.getByText(TRANSLATIONS["admin.whatsapp.statusChecking"].en)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Sync conversations and contacts/ })).toBeDisabled();

    await act(async () => {
      inboxPending.resolve(inboxHttpError("provider_unavailable", "SECRET_STACK_TRACE_123", 502));
    });

    expect(await screen.findByText(TRANSLATIONS["admin.whatsapp.error.providerUnavailable"].en)).toBeInTheDocument();
    expect(screen.queryByText(/SECRET_STACK_TRACE_123/)).toBeNull();
    expect(screen.queryByText(TRANSLATIONS["admin.whatsapp.disconnected"].en)).toBeNull();
    expect(screen.getByRole("button", { name: /Sync conversations and contacts/ })).toBeDisabled();

    invokeMock.mockImplementation((fn: string) => {
      if (fn === "whatsapp-pairing") return Promise.resolve(pairingOk("disconnected"));
      return Promise.resolve(inboxOk({ connected: false, webhookReady: false }));
    });
    fireEvent.click(screen.getByRole("button", { name: /Refresh status/ }));

    expect(await screen.findByText(TRANSLATIONS["admin.whatsapp.statusDisconnected"].en)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Sync conversations and contacts/ })).toBeDisabled();
  });

  it("refreshes both panels coherently on Refresh status without automatic connect or sync and clears stale failure", async () => {
    let phase: "broken" | "recovering" | "ready" = "broken";
    const pairingRecovery = deferred<ReturnType<typeof pairingOk>>();
    const inboxRecovery = deferred<ReturnType<typeof inboxOk>>();

    invokeMock.mockImplementation((fn: string) => {
      if (phase === "broken") {
        if (fn === "whatsapp-pairing") return Promise.resolve(pairingHttpError("not_configured", "private pairing secret"));
        return Promise.resolve(inboxHttpError("not_configured", "private inbox secret"));
      }
      if (phase === "recovering") {
        return fn === "whatsapp-pairing" ? pairingRecovery.promise : inboxRecovery.promise;
      }
      if (fn === "whatsapp-pairing") return Promise.resolve(pairingOk("connected"));
      return Promise.resolve(inboxOk({ connected: true, webhookReady: true }));
    });

    renderSettings();

    expect(await screen.findByText(EVOLUTION_PAIRING_ERROR_MESSAGES.not_configured)).toBeInTheDocument();
    expect(await screen.findByText(TRANSLATIONS["admin.whatsapp.error.notConfigured"].en)).toBeInTheDocument();
    expect(screen.queryByText(/private pairing secret|private inbox secret/)).toBeNull();

    phase = "recovering";
    fireEvent.click(screen.getByRole("button", { name: /Refresh status/ }));

    // Stale error disappears while retry is in flight.
    expect(screen.getByText(TRANSLATIONS["admin.whatsapp.statusChecking"].en)).toBeInTheDocument();
    expect(screen.queryByText(TRANSLATIONS["admin.whatsapp.error.notConfigured"].en)).toBeNull();
    expect(screen.getByRole("button", { name: /Refresh status/ })).toBeDisabled();

    phase = "ready";
    await act(async () => {
      pairingRecovery.resolve(pairingOk("connected"));
      inboxRecovery.resolve(inboxOk({ connected: true, webhookReady: true }));
    });

    expect(await screen.findByRole("button", { name: "Paired" })).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent(TRANSLATIONS["admin.whatsapp.connected"].en);
    expect(screen.queryByText(TRANSLATIONS["admin.whatsapp.error.notConfigured"].en)).toBeNull();
    expect(screen.queryByText(EVOLUTION_PAIRING_ERROR_MESSAGES.not_configured)).toBeNull();
    expect(screen.getByRole("button", { name: /Sync conversations and contacts/ })).toBeEnabled();

    expect(pairingActions()).toEqual(["status", "status"]);
    expect(inboxActions()).toEqual(["status", "status"]);
  });

  it("suppresses sync including force when inbox status drops to error or disconnected", async () => {
    let inboxState: "connected" | "error" | "disconnected" = "connected";

    invokeMock.mockImplementation((fn: string, opts?: { body: { action: string } }) => {
      if (fn === "whatsapp-pairing") return Promise.resolve(pairingOk("connected"));
      const action = opts?.body.action;
      if (action === "status") {
        if (inboxState === "error") return Promise.resolve(inboxHttpError("inbox_unavailable", "raw failure"));
        return Promise.resolve(inboxOk({ connected: inboxState === "connected", webhookReady: false }));
      }
      if (action === "webhook.ensure") {
        return Promise.resolve(inboxHttpError("webhook_conflict", "other hook", 409));
      }
      return Promise.resolve(inboxOk({}));
    });

    const { client } = renderSettings();

    const syncBtn = screen.getByRole("button", { name: /Sync conversations and contacts/ });
    await waitFor(() => expect(syncBtn).toBeEnabled());

    fireEvent.click(syncBtn);
    const forceBtn = await screen.findByRole("button", { name: /Replace webhook and sync/ });
    expect(forceBtn).toBeEnabled();

    // Even with cached connected data, a subsequent query error overrides status and disables force sync.
    inboxState = "error";
    await act(async () => {
      await client.refetchQueries({ queryKey: ["whatsapp-inbox", "connection"] });
    });

    expect(await screen.findByText(TRANSLATIONS["admin.whatsapp.statusError"].en)).toBeInTheDocument();
    expect(screen.getByRole("status")).not.toHaveTextContent(TRANSLATIONS["admin.whatsapp.connected"].en);
    expect(screen.getByRole("button", { name: /Sync conversations and contacts/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Replace webhook and sync/ })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: /Replace webhook and sync/ }));
    expect(inboxActions().filter((a) => a === "webhook.ensure")).toHaveLength(1);
    expect(inboxActions()).not.toContain("sync");
  });

  it.each([
    ["webhook_not_configured", "admin.whatsapp.error.webhookNotConfigured"],
    ["not_configured", "admin.whatsapp.error.notConfigured"],
    ["provider_unavailable", "admin.whatsapp.error.providerUnavailable"],
    ["session_disconnected", "admin.whatsapp.error.sessionDisconnected"],
    ["unknown_setup_boom", "admin.whatsapp.setupFailed"],
  ] as const)("explains setup failure %s distinctly without claiming sync paused", async (code, key) => {
    invokeMock.mockImplementation((fn: string, opts?: { body: { action: string } }) => {
      if (fn === "whatsapp-pairing") return Promise.resolve(pairingOk("connected"));
      const action = opts?.body.action;
      if (action === "status") return Promise.resolve(inboxOk({ connected: true, webhookReady: false }));
      if (action === "webhook.ensure") return Promise.resolve(inboxHttpError(code, "RAW_SECRET_MSG", 503));
      return Promise.resolve(inboxOk({ complete: true, processed: 1 }));
    });

    renderSettings();
    const syncBtn = screen.getByRole("button", { name: /Sync conversations and contacts/ });
    await waitFor(() => expect(syncBtn).toBeEnabled());

    fireEvent.click(syncBtn);

    expect(await screen.findByText(TRANSLATIONS[key].en)).toBeInTheDocument();
    expect(screen.queryByText(TRANSLATIONS["admin.whatsapp.syncFailed"].en)).toBeNull();
    expect(screen.queryByText(/RAW_SECRET_MSG/)).toBeNull();
    expect(inboxActions()).not.toContain("sync");
  });

  it("explains sync_conflict and generic sync pause with resumable progress and Arabic localization", async () => {
    window.localStorage.setItem("curemed.lang", "ar");
    let syncStep = 0;

    invokeMock.mockImplementation((fn: string, opts?: { body: { action: string } }) => {
      if (fn === "whatsapp-pairing") return Promise.resolve(pairingOk("connected"));
      const action = opts?.body.action;
      if (action === "status") return Promise.resolve(inboxOk({ connected: true, webhookReady: true }));
      if (action === "webhook.ensure") return Promise.resolve(inboxOk({ configured: true }));
      if (action === "sync") {
        syncStep += 1;
        if (syncStep === 1) return Promise.resolve(inboxOk({ complete: false, processed: 25 }));
        if (syncStep === 2) return Promise.resolve(inboxHttpError("sync_conflict", "RAW_CONFLICT", 409));
        if (syncStep === 3) return Promise.resolve(inboxHttpError("sync_unavailable", "RAW_PAUSED", 503));
        return Promise.resolve(inboxOk({ complete: true, processed: 60 }));
      }
      return Promise.resolve(inboxOk({}));
    });

    renderSettings(true);
    const syncBtn = screen.getByRole("button", { name: TRANSLATIONS["admin.whatsapp.sync"].ar });
    await waitFor(() => expect(syncBtn).toBeEnabled());

    // Batch 1 processes 25, batch 2 hits sync_conflict.
    fireEvent.click(syncBtn);
    expect(await screen.findByText(TRANSLATIONS["admin.whatsapp.error.syncConflict"].ar)).toBeInTheDocument();
    expect(screen.getByText(`${TRANSLATIONS["admin.whatsapp.processed"].ar}: 25`)).toBeInTheDocument();
    expect(screen.queryByText(/RAW_CONFLICT/)).toBeNull();

    // Retry hits generic sync failure -> shows Arabic resumable syncPaused, keeps progress 25.
    fireEvent.click(syncBtn);
    expect(await screen.findByText(TRANSLATIONS["admin.whatsapp.syncFailed"].ar)).toBeInTheDocument();
    expect(screen.getByText(`${TRANSLATIONS["admin.whatsapp.processed"].ar}: 25`)).toBeInTheDocument();
    expect(screen.queryByText(/RAW_PAUSED/)).toBeNull();

    // Retry resumes and completes to 60.
    fireEvent.click(syncBtn);
    await waitFor(() => {
      expect(screen.getByText(`${TRANSLATIONS["admin.whatsapp.processed"].ar}: 60`)).toBeInTheDocument();
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("preserves webhook_conflict consent and completes multi-batch sync on connected success", async () => {
    let webhookReady = false;
    let syncCall = 0;

    invokeMock.mockImplementation((fn: string, opts?: { body: { action: string; force?: boolean } }) => {
      if (fn === "whatsapp-pairing") return Promise.resolve(pairingOk("connected"));
      const action = opts?.body.action;
      if (action === "status") return Promise.resolve(inboxOk({ connected: true, webhookReady }));
      if (action === "webhook.ensure") {
        if (!opts?.body.force) return Promise.resolve(inboxHttpError("webhook_conflict", "conflict", 409));
        webhookReady = true;
        return Promise.resolve(inboxOk({ configured: true }));
      }
      if (action === "sync") {
        syncCall += 1;
        return Promise.resolve(inboxOk(syncCall === 1 ? { complete: false, processed: 40 } : { complete: true, processed: 75 }));
      }
      return Promise.resolve(inboxOk({}));
    });

    renderSettings();
    expect(await screen.findByText(/Run Sync in Settings to enable live updates/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Sync conversations and contacts/ }));
    expect(await screen.findByText(TRANSLATIONS["admin.whatsapp.webhookConflict"].en)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Replace webhook and sync/ }));

    await waitFor(() => {
      expect(screen.getByText(`${TRANSLATIONS["admin.whatsapp.processed"].en}: 75`)).toBeInTheDocument();
    });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/Run Sync in Settings to enable live updates/)).toBeNull();

    const ensureCalls = invokeMock.mock.calls
      .filter(([fn, opts]) => fn === "whatsapp-inbox" && (opts as { body: { action: string } }).body.action === "webhook.ensure")
      .map(([, opts]) => (opts as { body: { force?: boolean } }).body.force);
    expect(ensureCalls).toEqual([false, true]);
  });
});
