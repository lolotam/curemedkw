import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const { invokeMock, sessionMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  sessionMock: vi.fn(),
}));

vi.mock("@/integrations/supabase/clientRuntime", () => ({
  supabase: {
    functions: { invoke: invokeMock },
    auth: {
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      getSession: async () => ({ data: { session: null } }),
      signOut: async () => {},
    },
  },
}));

vi.mock("@/lib/admin", () => ({
  useAdminSession: () => sessionMock(),
  adminLogout: vi.fn(),
}));

vi.mock("@/lib/theme", () => ({
  useTheme: () => ({ theme: "light", toggle: () => {} }),
}));

vi.mock("@/lib/db", () => ({
  useUnreadMessageCount: () => ({ data: 0 }),
  useBrandingLogo: () => ({ data: "" }),
  useBrandingLogoRemoveBg: () => ({ data: false }),
}));

import { AdminLayout } from "@/components/admin/AdminLayout";
import { EvolutionStatusBanner } from "@/components/admin/EvolutionStatusBanner";
import {
  EVOLUTION_PAIRING_ERROR_MESSAGES,
  createEvolutionPairingClient,
  type EvolutionPairingResult,
} from "@/lib/evolutionPairing";

function renderBanner(
  isAdmin: boolean,
  readStatus = vi.fn<() => Promise<EvolutionPairingResult>>(),
) {
  const client = createEvolutionPairingClient(async (fn, options) => {
    expect(fn).toBe("whatsapp-pairing");
    expect(options.body.action).toBe("status");
    const result = await readStatus();
    return {
      data:
        result.ok === true
          ? { success: true, connection: result.connection }
          : { success: false, error: { code: result.code, message: result.message } },
      error: null,
    };
  });
  return {
    readStatus,
    ...render(
      <MemoryRouter>
        <EvolutionStatusBanner isAdmin={isAdmin} client={client} pollIntervalMs={0} />
      </MemoryRouter>,
    ),
  };
}

describe("EvolutionStatusBanner", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    sessionMock.mockReset();
  });

  it("renders nothing and never calls readStatus when isAdmin is false", () => {
    const readStatus = vi.fn();
    const { container } = renderBanner(false, readStatus);
    expect(container.firstChild).toBeNull();
    expect(readStatus).not.toHaveBeenCalled();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("shows connected status without offering connect or leaking sensitive data", async () => {
    const readStatus = vi.fn(async (): Promise<EvolutionPairingResult> => ({
      ok: true,
      connection: { state: "connected", qrDataUrl: null },
    }));
    renderBanner(true, readStatus);
    expect(await screen.findByText("WhatsApp connected")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Open WhatsApp settings/i })).toBeNull();
    expect(readStatus).toHaveBeenCalledTimes(1);
  });

  it("shows connecting, disconnected, and unknown states with settings link", async () => {
    for (const [state, expectedTitle] of [
      ["connecting", "WhatsApp reconnecting"],
      ["disconnected", "WhatsApp disconnected"],
      ["unknown", "WhatsApp status unknown"],
    ] as const) {
      const readStatus = vi.fn(async (): Promise<EvolutionPairingResult> => ({
        ok: true,
        connection: { state, qrDataUrl: null },
      }));
      const { unmount } = renderBanner(true, readStatus);
      expect(await screen.findByText(expectedTitle)).toBeInTheDocument();
      expect(screen.getByRole("link", { name: /Open WhatsApp settings/i })).toHaveAttribute(
        "href",
        "/admin/integrations/whatsapp",
      );
      unmount();
    }
  });

  it("drops raw server error text and shows fixed local failure wording", async () => {
    invokeMock.mockResolvedValue({
      data: null,
      error: {
        context: new Response(
          JSON.stringify({
            success: false,
            error: {
              code: "provider_unauthorized",
              message: "RAW_SECRET_TOKEN_LEAK",
            },
          }),
          { status: 502 },
        ),
      },
    });

    render(
      <MemoryRouter>
        <EvolutionStatusBanner isAdmin={true} pollIntervalMs={0} />
      </MemoryRouter>,
    );

    expect(
      await screen.findByText(EVOLUTION_PAIRING_ERROR_MESSAGES.provider_unauthorized),
    ).toBeInTheDocument();
    expect(screen.queryByText(/RAW_SECRET_TOKEN_LEAK/)).toBeNull();
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith("whatsapp-pairing", {
      body: { action: "status" },
    });
  });

  it("supports manual refresh and fences stale responses", async () => {
    vi.useFakeTimers();
    try {
      let resolveFirst!: (value: EvolutionPairingResult) => void;
      const firstPromise = new Promise<EvolutionPairingResult>((resolve) => {
        resolveFirst = resolve;
      });
      const readStatus = vi
        .fn<() => Promise<EvolutionPairingResult>>()
        .mockImplementationOnce(() => firstPromise)
        .mockResolvedValueOnce({ ok: true, connection: { state: "connected", qrDataUrl: null } });

      render(
        <MemoryRouter>
          <EvolutionStatusBanner
            isAdmin={true}
            client={{ readStatus }}
            pollIntervalMs={20}
          />
        </MemoryRouter>,
      );

      // Poll fires after 20ms while initial readStatus is still pending, then resolves as connected.
      await act(() => vi.advanceTimersByTimeAsync(20));
      expect(readStatus).toHaveBeenCalledTimes(2);
      expect(screen.getByText("WhatsApp connected")).toBeInTheDocument();

      // Late resolution of the older request must not overwrite the newer connected state.
      await act(async () => {
        resolveFirst({ ok: true, connection: { state: "unknown", qrDataUrl: null } });
      });
      expect(screen.getByText("WhatsApp connected")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("refreshes manually and prevents concurrent duplicate clicks while refreshing", async () => {
    let resolveManual!: (value: EvolutionPairingResult) => void;
    const manualPromise = new Promise<EvolutionPairingResult>((resolve) => {
      resolveManual = resolve;
    });
    const readStatus = vi
      .fn<() => Promise<EvolutionPairingResult>>()
      .mockResolvedValueOnce({ ok: true, connection: { state: "disconnected", qrDataUrl: null } })
      .mockImplementationOnce(() => manualPromise);

    renderBanner(true, readStatus);
    expect(await screen.findByText("WhatsApp disconnected")).toBeInTheDocument();

    const btn = screen.getByRole("button", { name: /Refresh WhatsApp status/i });
    fireEvent.click(btn);
    expect(btn).toBeDisabled();
    fireEvent.click(btn);
    expect(readStatus).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolveManual({ ok: true, connection: { state: "connected", qrDataUrl: null } });
    });
    expect(await screen.findByText("WhatsApp connected")).toBeInTheDocument();
    expect(btn).not.toBeDisabled();
  });

  it("gates readStatus behind isAdmin inside AdminLayout", async () => {
    sessionMock.mockReturnValue({
      user: { id: "u-non-admin", email: "user@curemedkw.com" },
      isAdmin: false,
      loading: false,
    });
    const { unmount } = render(
      <MemoryRouter initialEntries={["/admin"]}>
        <Routes>
          <Route path="/admin" element={<AdminLayout />}>
            <Route index element={<div>Overview</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText("Not authorized")).toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalled();
    unmount();

    sessionMock.mockReturnValue({
      user: { id: "u-admin", email: "admin@curemedkw.com" },
      isAdmin: true,
      loading: false,
    });
    invokeMock.mockResolvedValue({
      data: { success: true, connection: { state: "connected", qrDataUrl: null } },
      error: null,
    });

    render(
      <MemoryRouter initialEntries={["/admin"]}>
        <Routes>
          <Route path="/admin" element={<AdminLayout />}>
            <Route index element={<div>Overview</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("whatsapp-pairing", {
        body: { action: "status" },
      }),
    );
    expect(await screen.findByText("WhatsApp connected")).toBeInTheDocument();
  });
});
