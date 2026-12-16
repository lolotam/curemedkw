import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminOrderEmail from "./AdminOrderEmail";

const { invoke, toast } = vi.hoisted(() => ({
  invoke: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() },
}));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/integrations/supabase/clientRuntime", () => ({
  supabase: {
    functions: { invoke },
    from: () => ({ select: () => ({ order: () => ({ limit: async () => ({ data: [] }) }) }) }),
  },
}));
vi.mock("@/lib/db", () => ({
  useSiteSetting: () => ({ data: null, isLoading: false }),
  useUpdateSiteSetting: () => ({ isPending: false }),
}));
vi.mock("@/components/admin/OrderWhatsAppTab", () => ({ OrderWhatsAppTab: () => null }));
vi.mock("@/components/admin/OrderStaffAlertsTab", () => ({ OrderStaffAlertsTab: () => null }));

const active = { mode: "inbox", provider: "resend", revision: 3, ready: { gmail: true, resend: true } };
const ok = (data: unknown) => ({ data, error: null });
const sent = ok({ success: true, results: [{ status: "sent" }] });

function mount() {
  const client = new QueryClient();
  return render(
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <QueryClientProvider client={client}><AdminOrderEmail /></QueryClientProvider>
    </MemoryRouter>,
  );
}

function sendButton() {
  return screen.getByRole("button", { name: "Send test" });
}

function sendCalls() {
  return invoke.mock.calls.filter(([fn]) => fn === "send-order-email");
}

describe("Order email settings", () => {
  beforeEach(() => {
    vi.stubGlobal("crypto", webcrypto);
    sessionStorage.clear();
    vi.clearAllMocks();
    invoke.mockReset().mockResolvedValue(ok(active));
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("keeps the active provider separate and saves an exclusive switch with its revision", async () => {
    invoke.mockResolvedValueOnce(ok(active))
      .mockResolvedValueOnce(ok({ ...active, provider: "gmail", revision: 4 }));
    mount();
    const gmail = await screen.findByRole("radio", { name: "Gmail SMTP (ready)" });
    expect(screen.getByRole("radio", { name: "Resend (ready)" })).toBeChecked();
    expect(screen.queryByText("Admin recipients")).not.toBeInTheDocument();
    expect(screen.queryByText("Username")).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/order id/i)).not.toBeInTheDocument();
    fireEvent.click(gmail);
    expect(gmail).toBeChecked();
    expect(screen.getByText(/Active provider: Resend/)).toBeInTheDocument();
    expect(screen.getByText("Pending change: Gmail SMTP. Save before testing.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Send to"), { target: { value: "tester@example.test" } });
    expect(sendButton()).toBeDisabled();
    expect(invoke).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Save outbound provider" }));
    await screen.findByText(/Active provider: Gmail SMTP/);
    expect(invoke).toHaveBeenLastCalledWith("order-inbox", {
      body: { action: "setProvider", provider: "gmail", revision: 3 },
    });
    expect(screen.getByRole("button", { name: "Save outbound provider" })).toBeDisabled();
    expect(toast.success).toHaveBeenCalledWith("Outbound provider saved");
  });

  it("disables unready providers", async () => {
    invoke.mockResolvedValueOnce(ok({ ...active, ready: { gmail: false, resend: true } }));
    mount();
    expect(await screen.findByRole("radio", { name: "Gmail SMTP (not ready)" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save outbound provider" })).toBeDisabled();
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("refetches after a conflict and shows the operator's current mode", async () => {
    invoke.mockResolvedValueOnce(ok(active))
      .mockResolvedValueOnce({ data: null, error: { message: "conflict" } })
      .mockResolvedValueOnce(ok({ ...active, mode: "paused", revision: 4 }));
    mount();
    fireEvent.click(await screen.findByRole("radio", { name: "Gmail SMTP (ready)" }));
    fireEvent.click(screen.getByRole("button", { name: "Save outbound provider" }));
    await screen.findByText(/Paused mode/);
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send test" })).not.toBeInTheDocument();
    expect(invoke).toHaveBeenLastCalledWith("order-inbox", { body: { action: "provider" } });
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("hides mode-dependent controls if delivery status cannot be loaded", async () => {
    invoke.mockRejectedValueOnce(new Error("offline"));
    mount();
    await screen.findByRole("alert");
    expect(screen.queryByText("Admin recipients")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send test" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Refresh delivery status" }));
    await screen.findByText(/Active provider: Resend/);
  });

  it("requires a permitted recipient, blocks double clicks and retains the request ID for manual retries", async () => {
    let finish!: (value: unknown) => void;
    invoke.mockResolvedValueOnce(ok(active))
      .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
      .mockResolvedValueOnce(ok({ status: null }))
      .mockResolvedValueOnce(ok({ success: false, results: [{ status: "uncertain" }] }))
      .mockResolvedValueOnce(ok({ status: "sent" }));
    mount();
    await screen.findByText(/Active provider: Resend/);
    expect(sendButton()).toBeDisabled();
    const address = screen.getByLabelText("Send to");
    for (const value of ["broken", "i.n.f.o+test@curemedkw.com", "orders@notify.curemedkw.com"]) {
      fireEvent.change(address, { target: { value } });
      expect(sendButton()).toBeDisabled();
    }
    fireEvent.change(address, { target: { value: "tester@example.test" } });
    fireEvent.click(sendButton());
    fireEvent.click(sendButton());
    await waitFor(() => expect(sendCalls()).toHaveLength(1));
    const [, first] = sendCalls()[0];
    expect(first.body).toEqual({
      mode: "test", audience: "customer", lang: "en", test_to: "tester@example.test",
      request_id: expect.stringMatching(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i),
    });
    await act(async () => finish({ data: null, error: { message: "offline" } }));
    expect(sendCalls()).toHaveLength(1);
    expect(toast.success).not.toHaveBeenCalled();
    fireEvent.click(sendButton());
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));
    expect(sendCalls()).toHaveLength(2);
    expect(toast.success).not.toHaveBeenCalled();
    fireEvent.click(sendButton());
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    expect(sendCalls()).toEqual(Array(2).fill(["send-order-email", first]));
    expect(toast.success).toHaveBeenCalledWith("The previous test was accepted. No new email was sent.");
  });

  it("checks a lost sample receipt after a reload and a sender switch without a second email", async () => {
    invoke.mockResolvedValueOnce(ok(active))
      .mockResolvedValueOnce({ data: null, error: new Error("lost response") })
      .mockResolvedValueOnce(ok({ ...active, provider: "gmail", revision: 4 }))
      .mockResolvedValueOnce(ok({ status: "sent" }));
    const first = mount();
    await screen.findByText(/Active provider: Resend/);
    fireEvent.change(screen.getByLabelText("Send to"), { target: { value: "test@example.test" } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    const id = sendCalls()[0][1].body.request_id;
    expect(JSON.stringify(sessionStorage)).not.toContain("test@example.test");
    first.unmount();
    mount();
    await screen.findByText(/Active provider: Gmail SMTP/);
    fireEvent.change(screen.getByLabelText("Send to"), { target: { value: "TEST@example.test" } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(invoke).toHaveBeenLastCalledWith("order-inbox", { body: { action: "delivery", request_id: id } });
    expect(sendCalls()).toHaveLength(1);
  });

  it.each([
    { success: false, skipped: true, reason: "disabled" },
    { success: true, results: [{ status: "failed", error: "Test failed" }] },
  ])("does not report an unsuccessful send as sent (%j)", async (outcome) => {
    invoke.mockResolvedValueOnce(ok(active)).mockResolvedValueOnce(ok(outcome));
    mount();
    await screen.findByText(/Active provider: Resend/);
    fireEvent.change(screen.getByLabelText("Send to"), { target: { value: "tester@example.test" } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(sendButton()).toBeEnabled());
    expect(toast.success).not.toHaveBeenCalled();
    expect(outcome.skipped ? toast.message : toast.error).toHaveBeenCalled();
  });

  it("keeps the existing test body and SMTP controls in legacy mode", async () => {
    invoke.mockResolvedValueOnce(ok({ ...active, mode: "legacy" })).mockResolvedValueOnce(sent);
    mount();
    await screen.findByText(/Legacy mode/);
    expect(screen.getByText("Admin recipients")).toBeInTheDocument();
    expect(screen.getByText("Username")).toBeInTheDocument();
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Order id (optional)"), { target: { value: "legacy-order" } });
    fireEvent.click(sendButton());
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(sendCalls()[0][1].body).toEqual({
      mode: "test", audience: "customer", lang: "en", test_to: undefined, order_id: "legacy-order",
    });
  });
});
