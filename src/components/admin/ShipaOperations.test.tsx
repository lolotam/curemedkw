import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminIntegrations from "@/pages/admin/AdminIntegrations";
import {
  createFakeInvoke, readinessFixture, settingsEnvelopeFixture, successResponse,
} from "@/test/shipaAdminFixtures";
import { SHIPA_OPERATIONS_REFRESH_MS, type ShipaOperationsRow } from "./ShipaOperationsData";

const { rpc, invoke, abortSignal } = vi.hoisted(() => ({
  rpc: vi.fn(), invoke: vi.fn(), abortSignal: vi.fn(),
}));

vi.mock("@/integrations/supabase/clientRuntime", () => ({
  supabase: { rpc, functions: { invoke } },
}));

const row: ShipaOperationsRow = {
  order_id: "order-1",
  order_number: "CM-701",
  created_at: "2026-12-17T08:00:00Z",
  shipment_id: "shipment-1",
  customer_ref: "reference-1",
  shipa_ref: "sandbox-1",
  state: "created",
  provider_status: "IN_TRANSIT",
  last_error: "provider_timeout",
  attempts: 2,
  synced_at: "2026-12-17T09:00:00Z",
  story: [{ date: 1700000000, status: "In transit", statusCode: "IN_TRANSIT" }],
  events: [{ at: "2026-12-17T09:00:00Z", action: "poll_failed", code: "provider_timeout" }],
  notices: [{ channel: "whatsapp", stage: "shipment_booked" }],
};

const data = {
  counts: { booked: 12, exceptions: 3, unshipped: 6, stale: 2 },
  total: 21,
  day: "2026-12-17",
  rows: [row],
};

beforeEach(() => {
  const fake = createFakeInvoke();
  fake.queueResult(successResponse(settingsEnvelopeFixture()));
  fake.queueResult(successResponse(readinessFixture()));
  invoke.mockReset().mockImplementation(fake.invoke);
  abortSignal.mockReset().mockResolvedValue({ data, error: null });
  rpc.mockReset().mockReturnValue({ abortSignal });
});

afterEach(() => vi.useRealTimers());

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><AdminIntegrations /></QueryClientProvider>);
}

function selectTab(name: string) {
  fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0, ctrlKey: false });
}

function expectQuery(page: number, search: string, filter: string) {
  expect(rpc).toHaveBeenLastCalledWith(
    "shipa_sandbox_dashboard", { _page: page, _search: search, _filter: filter },
  );
}

describe("Shipa Sandbox operations", () => {
  it("keeps Settings accessible and reports the dashboard counts and date", async () => {
    renderPage();
    await screen.findByText("Revision 7");
    expect(rpc).not.toHaveBeenCalled();
    selectTab("Overview");
    expect(await screen.findByRole("button", { name: "Booked 12" })).toBeVisible();
    expectQuery(1, "", "all");
    expect(screen.getByText("GPS unavailable")).toBeVisible();
    expect(screen.getByText("Shipping label unavailable")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Exceptions 3" }));
    expect(await screen.findByText("provider_timeout")).toBeVisible();
    expectQuery(1, "", "exceptions");

    selectTab("Daily report");
    expect(await screen.findByText("2026-12-17")).toBeVisible();
    expect(screen.getByText("Snapshot of current totals", { exact: false })).toBeVisible();
    expectQuery(1, "", "all");
    selectTab("Settings");
    expect(screen.getByText("Revision 7")).toBeVisible();
  });

  it("pages at twenty orders and resets the page for a search or filter", async () => {
    renderPage();
    selectTab("Shipments");
    expect(await screen.findByText("Page 1 of 2 · 21 orders")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("Page 2 of 2 · 21 orders")).toBeVisible();
    expectQuery(2, "", "all");
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();

    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "  CM-701 " } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await screen.findByText("Page 1 of 2 · 21 orders");
    expectQuery(1, "CM-701", "all");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByText("Page 2 of 2 · 21 orders");

    abortSignal.mockResolvedValue({ data: { ...data, rows: [], total: 0 }, error: null });
    fireEvent.change(screen.getByRole("combobox", { name: "Filter shipments" }), {
      target: { value: "needs_review" },
    });
    expect(await screen.findByText("No matching orders")).toBeVisible();
    expectQuery(1, "CM-701", "needs_review");
  });

  it("shows provider times as raw values and displays activity and notification records", async () => {
    renderPage();
    selectTab("Tracking timeline");
    fireEvent.click(await screen.findByText("CM-701"));
    expect(screen.getByText("Raw provider time 1700000000")).toBeVisible();
    expect(screen.getByText("In transit")).toBeVisible();

    selectTab("Activity logs");
    fireEvent.click(await screen.findByText("CM-701"));
    expect(screen.getByText("poll_failed")).toBeVisible();
    expect(screen.getByText("provider_timeout")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Mock notifications" })).toBeVisible();
    expect(screen.getByText("whatsapp")).toBeVisible();
    expect(screen.getByText("shipment_booked")).toBeVisible();
  });

  it("retries manually and refetches on the dashboard timer", async () => {
    vi.useFakeTimers();
    abortSignal.mockResolvedValueOnce({ data: null, error: { message: "Private backend detail" } });
    renderPage();
    selectTab("Overview");
    await act(async () => vi.advanceTimersByTimeAsync(10));
    expect(screen.getByRole("alert")).toHaveTextContent("Shipa Sandbox dashboard unavailable");
    expect(screen.queryByText("Private backend detail")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Refresh dashboard" }));
    await act(async () => vi.advanceTimersByTimeAsync(10));
    expect(screen.getByRole("button", { name: "Booked 12" })).toBeVisible();
    expect(rpc).toHaveBeenCalledTimes(2);

    abortSignal.mockResolvedValue({ data: { ...data, counts: { ...data.counts, booked: 13 } }, error: null });
    await act(async () => vi.advanceTimersByTimeAsync(SHIPA_OPERATIONS_REFRESH_MS + 10));
    expect(screen.getByRole("button", { name: "Booked 13" })).toBeVisible();
    expect(rpc).toHaveBeenCalledTimes(3);
    selectTab("Settings");
    await act(async () => vi.advanceTimersByTimeAsync(SHIPA_OPERATIONS_REFRESH_MS));
    expect(rpc).toHaveBeenCalledTimes(3);
  });
});
