import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminOrders from "@/pages/admin/AdminOrders";
import type { Order } from "@/lib/db";
import { I18nProvider } from "@/lib/i18n";
import { ShipaPackingPanel } from "./ShipaPackingPanel";
import { setPackingReceipt } from "./ShipaPackingApi";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), invoke: vi.fn(), orders: vi.fn(), order: vi.fn() }));
vi.mock("@/integrations/supabase/clientRuntime", () => ({
  supabase: { rpc: mocks.rpc, functions: { invoke: mocks.invoke } },
}));
vi.mock("@/lib/db", () => ({
  useOrders: mocks.orders,
  useOrder: mocks.order,
  useUpdateOrder: () => ({}),
  useDeleteOrder: () => ({}),
  useCreateNotification: () => ({}),
}));

const orderId = "10000000-0000-4000-8000-000000000001";
const shipmentId = "10000000-0000-4000-8000-000000000002";
const fingerprint = "a".repeat(64);
const order: Order = {
  id: orderId, orderNumber: "CM-PACKING", userId: null, customerName: "Sandbox buyer",
  customerEmail: "buyer@example.test", customerPhone: "+96550000001", country: "Kuwait",
  governorate: "Hawally", city: "Hawally", area: "Hawally", block: "1", street: "1",
  building: "2", addressLine: "Test address", notes: "", adminNotes: "",
  subtotal: 20, discountAmount: 0, deliveryFee: 0, deliverySpeed: null, shippingPolicySnapshot: null,
  total: 20, couponCode: null, paymentMethod: "pay_by_link",
  paymentStatus: "paid", orderStatus: "processing", createdAt: "2026-11-01T00:00:00Z",
  updatedAt: "2026-11-01T00:00:00Z", items: [],
};
const previewMetadata = { inputFingerprint: fingerprint, settingsRevision: 8 };
const destination = { city: "Salmiya", address: "Salmiya, Block 4, Street 6, Building 27" };
const preview = { ...previewMetadata, accepted: true, reasons: [], destination };
const shipment = { shipmentId, orderId, environment: "sandbox", state: "queued" };
const created = {
  shipment,
  dispatch: { status: "created", code: "created", summary: { shipmentId, state: "created", shipaRef: "SHIP-123" } },
};

function success(data: unknown) {
  return { data: { success: true, data }, error: null };
}

function enterParcel() {
  for (const [label, value] of [["Weight (kg)", "1.5"], ["Length (cm)", "21"], ["Width (cm)", "15"], ["Height (cm)", "8"]]) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }
}

function confirm() {
  fireEvent.change(screen.getByLabelText("Review reason"), { target: { value: " Parcel checked " } });
  fireEvent.click(screen.getByLabelText(/reviewed the paid pricing/));
  fireEvent.click(screen.getByLabelText(/confirm the parcel is packed/));
  return screen.getByRole("button", { name: "Create sandbox shipment" });
}

async function review() {
  enterParcel();
  fireEvent.click(screen.getByRole("button", { name: "Review parcel" }));
  await screen.findByLabelText("Review reason");
}

function panel() {
  return render(<ShipaPackingPanel order={order} initiallyOpen />);
}

beforeEach(() => {
  mocks.invoke.mockReset();
  mocks.orders.mockReturnValue({ data: [order] });
  mocks.order.mockImplementation((id: string | undefined) => ({ data: id ? order : undefined }));
});

afterEach(() => {
  cleanup();
  setPackingReceipt(orderId, null);
  localStorage.removeItem("curemed.lang");
  document.documentElement.lang = "en";
  document.documentElement.dir = "ltr";
});

describe("Ready for Pickup", () => {
  it("opens packing from Orders and submits the exact reviewed sandbox parcel once", async () => {
    mocks.invoke.mockResolvedValueOnce(success(preview));
    let complete: (value: ReturnType<typeof success>) => void = () => {};
    mocks.invoke.mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; }));
    render(<AdminOrders />);
    fireEvent.click(screen.getAllByRole("button", { name: "Ready for Pickup" })[0]);
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Sandbox buyer");

    await review();
    expect(screen.getByText("Shipa preview destination")).toBeVisible();
    expect(screen.getByText(destination.city)).toBeVisible();
    expect(screen.getByText(destination.address)).toBeVisible();
    expect(screen.getByRole("button", { name: "Create sandbox shipment" })).toBeDisabled();
    const submit = confirm();
    fireEvent.click(submit);
    fireEvent.click(submit);
    expect(screen.getByText("Creating sandbox shipment...")).toBeInTheDocument();

    const overrides = { parcel: { count: 1, weightKg: 1.5, dimensionsCm: { lengthCm: 21, widthCm: 15, heightCm: 8 } } };
    expect(mocks.invoke.mock.calls).toEqual([
      ["shipa-admin", { timeout: 30_000, body: { action: "shipment.preview", orderId, request: { environment: "sandbox", overrides } } }],
      ["shipa-admin", { timeout: 30_000, body: { action: "shipment.create", orderId, request: {
        environment: "sandbox", overrides, expectedSettingsRevision: 8,
        expectedInputFingerprint: fingerprint, acknowledgePricing: true, packedConfirmed: true,
        reviewReason: "Parcel checked",
      } } }],
    ]);
    complete(success(created));
    expect(await screen.findByText("Sandbox shipment created.")).toBeInTheDocument();
    expect(screen.getByText("Shipa reference: SHIP-123")).toBeInTheDocument();
  });

  it("requires a fresh preview after measurements change and blocks delivery findings", async () => {
    mocks.invoke.mockResolvedValueOnce(success(preview)).mockResolvedValueOnce(success({
      ...previewMetadata, accepted: false, reasons: ["destination_incomplete"],
    }));
    panel();
    await review();
    confirm();
    fireEvent.change(screen.getByLabelText("Weight (kg)"), { target: { value: "2" } });
    expect(screen.queryByRole("button", { name: "Create sandbox shipment" })).toBeNull();
    expect(screen.queryByText(destination.address)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Review parcel" }));
    expect(await screen.findByText(/order destination is incomplete/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create sandbox shipment" })).toBeNull();
    expect(mocks.invoke).toHaveBeenCalledTimes(2);
  });

  it("allows pricing acknowledgement with a reviewed destination", async () => {
    mocks.invoke.mockResolvedValueOnce(success({
      ...previewMetadata, accepted: false, reasons: ["catalog_price_mismatch"], destination,
    }));
    panel();
    await review();
    expect(screen.getByText(destination.address)).toBeVisible();
    expect(confirm()).toBeEnabled();
  });

  it("shows pricing findings but blocks creation without a preview destination", async () => {
    mocks.invoke.mockResolvedValueOnce(success({
      ...previewMetadata, accepted: false, reasons: ["catalog_price_mismatch", "coupon_requires_review"],
    }));
    panel();
    enterParcel();
    fireEvent.click(screen.getByRole("button", { name: "Review parcel" }));
    expect(await screen.findByText("A paid item price differs from the catalog.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Create sandbox shipment" })).toBeNull();
    expect(mocks.invoke).toHaveBeenCalledOnce();
  });

  it.each([
    ["missing", undefined],
    ["null", null],
    ["missing an address", { city: destination.city }],
    ["a blank city", { ...destination, city: " " }],
    ["a blank address", { ...destination, address: " " }],
    ["a non-string address", { ...destination, address: 12 }],
    ["an unexpected field", { ...destination, country: "Kuwait" }],
  ])("blocks an accepted preview with destination %s", async (_description, invalidDestination) => {
    mocks.invoke.mockResolvedValueOnce(success({ ...preview, destination: invalidDestination }));
    panel();
    enterParcel();
    fireEvent.click(screen.getByRole("button", { name: "Review parcel" }));
    expect(await screen.findByText(/could not review the parcel/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Create sandbox shipment" })).toBeNull();
    expect(mocks.invoke).toHaveBeenCalledOnce();
  });

  it("localizes the preview label in Arabic and preserves the returned destination", async () => {
    localStorage.setItem("curemed.lang", "ar");
    mocks.invoke.mockResolvedValueOnce(success(preview));
    render(<I18nProvider><ShipaPackingPanel order={order} initiallyOpen /></I18nProvider>);
    enterParcel();
    fireEvent.click(screen.getByRole("button", { name: "مراجعة الطرد" }));
    expect(await screen.findByText("الوجهة في معاينة شيبا")).toBeVisible();
    expect(screen.getByText(destination.city)).toBeVisible();
    expect(screen.getByText(destination.address)).toBeVisible();
  });

  it("invalidates the review after a definite conflict with no intent receipt", async () => {
    mocks.invoke.mockResolvedValueOnce(success(preview)).mockResolvedValueOnce({
      error: { context: new Response(JSON.stringify({
        success: false, error: { code: "conflict", message: "upstream detail" },
      }), { status: 409 }) },
    });
    panel();
    await review();
    fireEvent.click(confirm());
    expect(await screen.findByText(/order or Shipa settings changed/)).toBeInTheDocument();
    expect(screen.queryByText("upstream detail")).toBeNull();
    expect(screen.queryByRole("button", { name: "Create sandbox shipment" })).toBeNull();
    expect(screen.getByRole("button", { name: "Review parcel" })).toBeEnabled();
  });

  it("keeps a lost create acknowledgement locked when the order panel is reopened", async () => {
    mocks.invoke.mockResolvedValueOnce(success(preview)).mockRejectedValueOnce(new Error("synthetic transport loss"));
    const view = panel();
    await review();
    fireEvent.click(confirm());
    expect(await screen.findByText(/booking could not be confirmed/i)).toBeInTheDocument();
    view.unmount();

    panel();
    expect(screen.getByText(/booking could not be confirmed/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Review parcel" })).toBeNull();
    expect(mocks.invoke).toHaveBeenCalledTimes(2);
    mocks.rpc.mockResolvedValueOnce({ data: { rows: [{ order_id: orderId, shipment_id: shipmentId }] } });
    mocks.invoke.mockResolvedValueOnce(success({ ...shipment, state: "created", shipaRef: "SBSD123" }));
    fireEvent.click(screen.getByRole("button", { name: "Check shipment status" }));
    expect(await screen.findByText(/SBSD123/)).toBeVisible();
    expect(mocks.invoke.mock.calls[2][1].body).toEqual({ action: "shipment.read", shipmentId });
  });

  it.each(["http-intent", "uncertain-dispatch", "persistence-uncertain"])(
    "uses only shipment.read after %s and binds the status to the same sandbox order",
    async (scenario) => {
      const uncertain = scenario === "http-intent" ? {
        error: { context: new Response(JSON.stringify({
          success: false, error: { code: "conflict", intent: { id: shipmentId, state: "queued" } },
        }), { status: 409 }) },
      } : success({
        shipment,
        dispatch: scenario === "uncertain-dispatch"
          ? { status: "uncertain", code: "provider_uncertain" }
          : { status: "persistence_uncertain", code: "persistence_uncertain" },
      });
      mocks.invoke.mockResolvedValueOnce(success(preview)).mockResolvedValueOnce(uncertain)
        .mockResolvedValueOnce(success({ ...shipment, environment: "live", state: "created", shipaRef: "WRONG" }))
        .mockResolvedValueOnce(success({ ...shipment, state: "created", shipaRef: "SHIP-123" }));
      panel();
      await review();
      fireEvent.click(confirm());
      const check = await screen.findByRole("button", { name: "Check shipment status" });
      fireEvent.click(check);
      expect(await screen.findByText(/could not confirm the saved shipment state/)).toBeInTheDocument();
      expect(screen.queryByText(/WRONG/)).toBeNull();
      fireEvent.click(check);
      expect(await screen.findByText("Sandbox shipment created.")).toBeInTheDocument();
      expect(mocks.invoke).toHaveBeenLastCalledWith("shipa-admin", { timeout: 30_000, body: { action: "shipment.read", shipmentId } });
      expect(mocks.invoke).toHaveBeenCalledTimes(4);
    },
  );

  it.each(["queued", "needs_review"])("requires a fresh review after verified %s non-dispatch", async (state) => {
    mocks.invoke.mockResolvedValueOnce(success(preview))
      .mockResolvedValueOnce(success({ shipment, dispatch: { status: "not_started", code: "budget_exhausted" } }))
      .mockResolvedValueOnce(success({ ...shipment, state, attemptCount: 0, shipaRef: null }));
    panel();
    await review();
    fireEvent.click(confirm());
    expect(await screen.findByText(/did not start dispatch/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Check shipment status" }));
    expect(await screen.findByRole("button", { name: "Review parcel" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Create sandbox shipment" })).toBeNull();
    expect(mocks.invoke).toHaveBeenCalledTimes(3);
  });

  it.each([
    ["not_started", "needs_review", 1],
    ["not_started", "needs_review", undefined],
    ["not_started", "queued", 1],
    ["not_started", "unknown", 0],
    ["uncertain", "needs_review", 0],
  ] as const)("keeps %s locked for %s with attempts %s", async (status, state, attemptCount) => {
    mocks.invoke.mockResolvedValueOnce(success(preview))
      .mockResolvedValueOnce(success({ shipment, dispatch: { status, code: "context_mismatch" } }))
      .mockResolvedValueOnce(success({ ...shipment, state, attemptCount, shipaRef: null }));
    panel();
    await review();
    fireEvent.click(confirm());
    fireEvent.click(await screen.findByRole("button", { name: "Check shipment status" }));
    expect(await screen.findByText(/Saved shipment state:/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Review parcel" })).toBeNull();
    expect(mocks.invoke).toHaveBeenCalledTimes(3);
  });

  it("refuses to continue from an invalid preview fingerprint", async () => {
    mocks.invoke.mockResolvedValueOnce(success({ ...preview, inputFingerprint: "invalid" }));
    panel();
    enterParcel();
    fireEvent.click(screen.getByRole("button", { name: "Review parcel" }));
    expect(await screen.findByText(/could not review the parcel/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create sandbox shipment" })).toBeNull();
    expect(mocks.invoke).toHaveBeenCalledOnce();
  });

  it("does not show the booking action for unpaid orders", async () => {
    mocks.orders.mockReturnValue({ data: [{ ...order, paymentStatus: "pending" }] });
    render(<AdminOrders />);
    await waitFor(() => expect(screen.getByText(order.orderNumber)).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Ready for Pickup" })).toBeNull();
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it("shows frozen v2 delivery speed and fee separately from preview correction (OBJ-06)", async () => {
    const v2Order = {
      ...order,
      deliveryFee: 1.25,
      deliverySpeed: "next_day",
      total: 21.25,
      shippingPolicySnapshot: { version: 1, far: true },
    } as Order;
    render(<ShipaPackingPanel order={v2Order} initiallyOpen />);
    expect(screen.getByText(/1\.250/)).toBeVisible();
    expect(screen.getByText(/Standard delivery/i)).toBeVisible();
    expect(screen.getByText(/extra time/i)).toBeVisible();
  });

  it("displays KD 0.000 (not plain Free) for v2 free orders (P2-5)", () => {
    const v2FreeOrder = {
      ...order,
      deliveryFee: 0,
      deliverySpeed: "next_day",
      total: 20,
      shippingPolicySnapshot: { version: 1, far: false },
    } as Order;
    render(<ShipaPackingPanel order={v2FreeOrder} initiallyOpen />);
    expect(screen.getByText(/KD 0\.000/)).toBeVisible();
  });
});
