import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_ORDER_STAFF_WHATSAPP,
  formatStaffPhone,
  hydrateOrderStaffWhatsApp,
  maskStaffPhone,
  normalizeStaffPhone,
  validateStaffSettings,
} from "@/lib/orderStaffAlerts";
import { OrderStaffAlertsTab } from "./OrderStaffAlertsTab";

const boundary = vi.hoisted(() => ({
  setting: { data: null as unknown, isLoading: false, isError: false, refetch: vi.fn() },
  rows: [] as unknown[],
  logError: null as unknown,
  mutate: vi.fn(),
  isPending: false,
  from: vi.fn(),
  select: vi.fn(),
  order: vi.fn(),
  limit: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  useSiteSetting: () => boundary.setting,
  useUpdateSiteSetting: () => ({ mutate: boundary.mutate, isPending: boundary.isPending }),
}));
vi.mock("@/integrations/supabase/clientRuntime", () => ({ supabase: { from: boundary.from } }));
vi.mock("sonner", () => ({ toast: { success: boundary.success, error: boundary.error } }));

describe("staff phone helpers", () => {
  it.each([
    ["50000001", "96550000001"],
    ["5000 0001", "96550000001"],
    ["+965 5000-0001", "96550000001"],
    ["00965 (5000) 0001", "96550000001"],
    ["96550000001", "96550000001"],
    ["٥٠٠٠٠٠٠١", "96550000001"],
    ["+٩٦٥ ٥٠٠٠ ٠٠٠١", "96550000001"],
    ["+44 20 7946 0958", "442079460958"],
    ["0044 20 7946 0958", "442079460958"],
    ["442079460958", "442079460958"],
    ["+201001234567", "201001234567"],
  ])("normalizes %s to %s", (raw, expected) => {
    expect(normalizeStaffPhone(raw)).toBe(expected);
  });

  it.each([
    "", "   ", "abc", "5000000", "+50000001", "0050000001", "05000000001", "0501234567",
    "+0442079460958", "+", "00", "1234567890123456", "123456789012345678",
    "+965 5000 000", "9655000000", "96550000001234", "965 0 0000 0001", "96500000001",
    "5000.0001", "5000/0001", "+96550000001x", "50 +000001", "٥٠٠٠٠٠٠x",
  ])("rejects %j", (raw) => {
    expect(normalizeStaffPhone(raw)).toBeNull();
  });

  it("formats Kuwait numbers readably and others with a plus", () => {
    expect(formatStaffPhone("96550000001")).toBe("+965 5000 0001");
    expect(formatStaffPhone("442079460958")).toBe("+442079460958");
  });

  it("masks all but the last four digits and tolerates an empty recipient", () => {
    expect(maskStaffPhone("96550000001")).toBe("+•••••••0001");
    expect(maskStaffPhone("+965 5000 0001")).toBe("+•••••••0001");
    expect(maskStaffPhone("123")).toBe("+•••");
    expect(maskStaffPhone(null)).toBe("—");
    expect(maskStaffPhone("")).toBe("—");
  });

  it("hydrates missing, malformed or partial stored settings into a safe off state", () => {
    expect(hydrateOrderStaffWhatsApp(null)).toEqual(DEFAULT_ORDER_STAFF_WHATSAPP);
    expect(hydrateOrderStaffWhatsApp({ enabled: "yes", recipients: "nope" } as never))
      .toEqual({ enabled: false, recipients: [] });
    expect(hydrateOrderStaffWhatsApp({
      enabled: true,
      recipients: [{ phone: "96550000001", label: "Ops" }, { phone: 5 }, null, { phone: "96550000002" }],
    } as never)).toEqual({
      enabled: true,
      recipients: [{ label: "Ops", phone: "+965 5000 0001" }, { label: "", phone: "+965 5000 0002" }],
    });
  });

  describe("validateStaffSettings", () => {
    const row = (phone: string, label = "") => ({ label, phone });

    it("returns canonical digits and trimmed labels", () => {
      const result = validateStaffSettings({ enabled: true, recipients: [row("5000 0001", "  Ops  "), row("+44 20 7946 0958")] });
      expect(result).toEqual({
        ok: true,
        value: { enabled: true, recipients: [{ label: "Ops", phone: "96550000001" }, { label: "", phone: "442079460958" }] },
      });
    });

    it("allows a disabled, empty list", () => {
      expect(validateStaffSettings({ enabled: false, recipients: [] }))
        .toEqual({ ok: true, value: { enabled: false, recipients: [] } });
    });

    it("refuses to enable alerts with no recipients", () => {
      const result = validateStaffSettings({ enabled: true, recipients: [] });
      expect(result.ok).toBe(false);
      expect(result.ok === false && result.errors.join(" ")).toMatch(/at least one recipient/i);
    });

    it("names the row with a malformed phone", () => {
      const result = validateStaffSettings({ enabled: false, recipients: [row("5000 0001"), row("12345")] });
      expect(result.ok === false && result.errors).toEqual(["Recipient 2: enter a valid phone number."]);
    });

    it("rejects duplicates after normalisation", () => {
      const result = validateStaffSettings({ enabled: false, recipients: [row("50000001"), row("+965 5000 0001")] });
      expect(result.ok === false && result.errors).toEqual(["Recipient 2: this phone number is already in the list."]);
    });

    it("rejects labels over 60 characters and lists over 20 recipients", () => {
      const long = validateStaffSettings({ enabled: false, recipients: [row("50000001", "x".repeat(61))] });
      expect(long.ok === false && long.errors).toEqual(["Recipient 1: the label can be at most 60 characters."]);
      const many = Array.from({ length: 21 }, (_, i) => row(`+9655000${String(1000 + i)}`));
      const result = validateStaffSettings({ enabled: false, recipients: many });
      expect(result.ok === false && result.errors).toContain("Add at most 20 recipients.");
    });

    it("accepts exactly 20 recipients and a 60-character label", () => {
      const twenty = Array.from({ length: 20 }, (_, i) => row(`+9655000${String(1000 + i)}`, i === 0 ? "x".repeat(60) : ""));
      expect(validateStaffSettings({ enabled: true, recipients: twenty }).ok).toBe(true);
    });
  });
});

describe("order staff alerts tab", () => {
  const clients: QueryClient[] = [];
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("ResizeObserver", class {
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    boundary.setting = { data: null, isLoading: false, isError: false, refetch: vi.fn() };
    boundary.rows = [];
    boundary.logError = null;
    boundary.isPending = false;
    boundary.limit.mockImplementation(async () => ({ data: boundary.rows, error: boundary.logError }));
    boundary.order.mockImplementation(() => ({ limit: boundary.limit }));
    boundary.select.mockImplementation(() => ({ order: boundary.order }));
    boundary.from.mockImplementation(() => ({ select: boundary.select }));
  });
  afterEach(() => {
    cleanup();
    clients.splice(0).forEach((client) => client.clear());
    vi.unstubAllGlobals();
  });

  function renderTab() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    clients.push(client);
    return render(<QueryClientProvider client={client}><OrderStaffAlertsTab /></QueryClientProvider>);
  }
  const saveButton = () => screen.getByRole("button", { name: "Save team alerts" });
  const enabledSwitch = () => screen.getByRole("switch", { name: "Team alerts enabled" });
  const addRecipient = () => fireEvent.click(screen.getByRole("button", { name: "Add recipient" }));
  const phoneInputs = () => screen.queryAllByLabelText(/^Phone number/) as HTMLInputElement[];
  const labelInputs = () => screen.queryAllByLabelText(/^Name or label/) as HTMLInputElement[];

  it("starts switched off with no recipients and warns who will see customer data", () => {
    renderTab();

    expect(enabledSwitch()).not.toBeChecked();
    expect(phoneInputs()).toHaveLength(0);
    expect(saveButton()).toBeDisabled();
    const warning = screen.getByRole("note");
    expect(warning).toHaveTextContent(/authorized staff/i);
    for (const field of ["name", "phone number", "delivery address", "items", "total"]) {
      expect(warning).toHaveTextContent(new RegExp(field, "i"));
    }
    expect(warning).toHaveTextContent(/verified online payment/i);
    expect(warning).toHaveTextContent(/confirmed cash on delivery/i);
    expect(screen.queryByRole("button", { name: /test/i })).not.toBeInTheDocument();
  });

  it("saves only its own key with canonical phones, then shows them readably", async () => {
    boundary.mutate.mockImplementation((_vars, options) => options.onSuccess());
    renderTab();

    addRecipient();
    fireEvent.change(labelInputs()[0], { target: { value: " Ops " } });
    fireEvent.change(phoneInputs()[0], { target: { value: "٥٠٠٠ ٠٠٠١" } });
    fireEvent.click(enabledSwitch());
    fireEvent.click(saveButton());

    expect(boundary.mutate).toHaveBeenCalledTimes(1);
    expect(boundary.mutate.mock.calls[0][0]).toEqual({
      key: "order_staff_whatsapp",
      value: { enabled: true, recipients: [{ label: "Ops", phone: "96550000001" }] },
    });
    expect(boundary.success).toHaveBeenCalledWith("Team alerts saved");
    expect(phoneInputs()[0].value).toBe("+965 5000 0001");
    expect(labelInputs()[0].value).toBe("Ops");
    expect(saveButton()).toBeDisabled();
  });

  it("loads stored recipients readably and removes one", () => {
    boundary.setting.data = {
      enabled: true,
      recipients: [{ label: "Ops", phone: "96550000001" }, { label: "", phone: "96550000002" }],
    };
    renderTab();

    expect(enabledSwitch()).toBeChecked();
    expect(phoneInputs().map((input) => input.value)).toEqual(["+965 5000 0001", "+965 5000 0002"]);

    fireEvent.click(screen.getByRole("button", { name: "Remove recipient 1" }));

    expect(phoneInputs().map((input) => input.value)).toEqual(["+965 5000 0002"]);
    expect(saveButton()).toBeEnabled();
  });

  it("does not save a malformed or duplicate phone and says which row is wrong", () => {
    renderTab();
    addRecipient();
    addRecipient();
    fireEvent.change(phoneInputs()[0], { target: { value: "50000001" } });
    fireEvent.change(phoneInputs()[1], { target: { value: "+965 5000 0001" } });
    fireEvent.click(saveButton());

    expect(boundary.mutate).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Recipient 2: this phone number is already in the list.");

    fireEvent.change(phoneInputs()[1], { target: { value: "12345" } });
    fireEvent.click(saveButton());

    expect(boundary.mutate).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Recipient 2: enter a valid phone number.");
  });

  it("cannot be enabled, or stay enabled, without recipients", () => {
    renderTab();

    fireEvent.click(enabledSwitch());
    expect(enabledSwitch()).not.toBeChecked();
    expect(screen.getByRole("alert")).toHaveTextContent(/at least one recipient/i);

    addRecipient();
    fireEvent.change(phoneInputs()[0], { target: { value: "50000001" } });
    fireEvent.click(enabledSwitch());
    expect(enabledSwitch()).toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: "Remove recipient 1" }));
    expect(enabledSwitch()).not.toBeChecked();
  });

  it("blocks saving a stored enabled setting that has no recipients", () => {
    boundary.setting.data = { enabled: true, recipients: [] };
    renderTab();

    expect(enabledSwitch()).toBeChecked();
    expect(saveButton()).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent(/at least one recipient/i);

    fireEvent.click(enabledSwitch());
    expect(enabledSwitch()).not.toBeChecked();
    expect(saveButton()).toBeEnabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps the draft unsaved and reports the error when the save fails", () => {
    boundary.mutate.mockImplementation((_vars, options) => options.onError(new Error("permission denied: +96550000001")));
    renderTab();
    addRecipient();
    fireEvent.change(phoneInputs()[0], { target: { value: "50000001" } });
    fireEvent.click(saveButton());

    expect(boundary.error).toHaveBeenCalledWith("Could not save team alerts. Try again.");
    expect(screen.getByRole("alert")).toHaveTextContent("Could not save team alerts. Try again.");
    expect(screen.getByRole("alert")).not.toHaveTextContent("permission denied");
    expect(phoneInputs()[0].value).toBe("50000001");
    expect(saveButton()).toBeEnabled();
    expect(boundary.success).not.toHaveBeenCalled();
  });

  it("never overwrites settings it failed to load", () => {
    boundary.setting = { data: undefined, isLoading: false, isError: true, refetch: vi.fn() };
    renderTab();

    expect(screen.getByRole("alert")).toHaveTextContent(/could not load/i);
    expect(screen.queryByRole("button", { name: "Save team alerts" })).not.toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(boundary.setting.refetch).toHaveBeenCalledTimes(1);
    expect(boundary.mutate).not.toHaveBeenCalled();
  });

  it("shows a loading state while the setting loads", () => {
    boundary.setting = { data: undefined, isLoading: true, isError: false, refetch: vi.fn() };
    renderTab();

    expect(screen.getByText(/loading team alert settings/i)).toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  });

  it("lists the last 20 alerts with masked phones, status, time and reason", async () => {
    boundary.rows = [{
      id: "a1", order_id: "o1", recipient: "96550000009", status: "skipped", reason: "recipient_disabled",
      updated_at: "2026-11-06T10:00:00Z",
    }, {
      id: "a2", order_id: "o2", recipient: null, status: "sent", reason: null, updated_at: "2026-11-06T09:00:00Z",
    }, {
      id: "a3", order_id: "o3", recipient: "96550000007", status: "uncertain", reason: "Provider error for +96550000007",
      updated_at: "2026-11-06T08:00:00Z",
    }];
    boundary.setting.data = { enabled: true, recipients: [{ label: "", phone: "96550000001" }] };
    renderTab();

    const log = await screen.findByRole("table");
    expect(within(log).getByText("+•••••••0009")).toBeInTheDocument();
    expect(within(log).getByText("skipped")).toBeInTheDocument();
    expect(within(log).getByText("sent")).toBeInTheDocument();
    expect(within(log).getByText("Recipient disabled or removed")).toBeInTheDocument();
    expect(within(log).getByText("Details unavailable")).toBeInTheDocument();
    const sentRow = within(log).getByRole("row", { name: /o2.*sent/ });
    expect(within(sentRow).getAllByRole("cell", { name: "—" })).toHaveLength(2);
    expect(sentRow.querySelector("time")).toHaveAttribute("datetime", "2026-11-06T09:00:00Z");
    expect(document.body).not.toHaveTextContent("96550000009");
    expect(document.body).not.toHaveTextContent("96550000007");
    expect(boundary.from).toHaveBeenCalledWith("order_staff_whatsapp_alerts");
    expect(boundary.select).toHaveBeenCalledWith("id,order_id,recipient,status,reason,updated_at");
    expect(boundary.order).toHaveBeenCalledWith("updated_at", { ascending: false });
    expect(boundary.limit).toHaveBeenCalledWith(20);
  });

  it("explains an empty or unreadable log without touching the settings form", async () => {
    renderTab();
    expect(await screen.findByText(/no team alerts yet/i)).toBeInTheDocument();
    cleanup();

    boundary.logError = new Error("boom");
    renderTab();
    await waitFor(() => expect(screen.getByText(/could not load the alert log/i)).toBeInTheDocument());
    expect(enabledSwitch()).toBeInTheDocument();
  });
});
