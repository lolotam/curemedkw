import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminPageStyles from "./AdminPageStyles";

const boundary = vi.hoisted(() => ({
  lang: "en" as "en" | "ar",
  cart: {
    data: "default" as unknown,
    isLoading: false,
    isError: false,
    error: null as unknown,
  },
  checkout: {
    data: "default" as unknown,
    isLoading: false,
    isError: false,
    error: null as unknown,
  },
  mutateAsync: vi.fn(),
  isPending: false,
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  qk: { siteSetting: (key: string) => ["site_settings", key] },
  useSiteSetting: (key: string) =>
    key === "branding_cart_page_style" ? boundary.cart : boundary.checkout,
  useUpdateSiteSetting: () => ({ mutateAsync: boundary.mutateAsync, isPending: boundary.isPending }),
}));

vi.mock("@/lib/i18n", () => ({ useI18n: () => ({ lang: boundary.lang }) }));
vi.mock("sonner", () => ({ toast: { success: boundary.success, error: boundary.error } }));

describe("admin page styles", () => {
  const clients: QueryClient[] = [];

  beforeEach(() => {
    vi.clearAllMocks();
    boundary.lang = "en";
    boundary.cart = { data: "default", isLoading: false, isError: false, error: null };
    boundary.checkout = { data: "default", isLoading: false, isError: false, error: null };
    boundary.isPending = false;
  });

  afterEach(() => {
    cleanup();
    clients.splice(0).forEach((client) => client.clear());
  });

  function renderPage() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    clients.push(client);
    const utils = render(
      <QueryClientProvider client={client}>
        <AdminPageStyles />
      </QueryClientProvider>,
    );
    const rerender = () =>
      utils.rerender(
        <QueryClientProvider client={client}>
          <AdminPageStyles />
        </QueryClientProvider>,
      );
    return { rerender };
  }

  const cartGroup = () => screen.getByRole("radiogroup", { name: "Cart page" });
  const checkoutGroup = () => screen.getByRole("radiogroup", { name: "Checkout page" });
  const saveCart = () => screen.getByRole("button", { name: "Save cart page style" });
  const saveCheckout = () => screen.getByRole("button", { name: "Save checkout page style" });

  it("saves the cart style on its own key without touching checkout", async () => {
    boundary.mutateAsync.mockResolvedValueOnce(undefined);
    renderPage();

    expect(boundary.mutateAsync).not.toHaveBeenCalled();
    expect(screen.getAllByText("Saved")).toHaveLength(2);
    expect(saveCart()).toBeDisabled();
    expect(saveCheckout()).toBeDisabled();

    fireEvent.click(within(cartGroup()).getByRole("radio", { name: /Coast/ }));
    expect(saveCart()).toBeEnabled();
    fireEvent.click(saveCart());

    await waitFor(() => expect(boundary.mutateAsync).toHaveBeenCalledTimes(1));
    expect(boundary.mutateAsync.mock.calls[0][0]).toEqual({
      key: "branding_cart_page_style",
      value: "coast",
    });
    expect(boundary.success).toHaveBeenCalledWith("Cart page style saved");
    expect(boundary.error).not.toHaveBeenCalled();
    expect(within(checkoutGroup()).getByRole("radio", { name: /Default/ })).toBeChecked();
    expect(within(checkoutGroup()).getByRole("radio", { name: /Oasis/ })).not.toBeChecked();
    expect(saveCheckout()).toBeDisabled();
  });

  it("saves the checkout style on its own key, replacing the loaded value", async () => {
    boundary.checkout.data = "oasis";
    boundary.mutateAsync.mockResolvedValueOnce(undefined);
    renderPage();

    expect(within(checkoutGroup()).getByRole("radio", { name: /Oasis/ })).toBeChecked();
    fireEvent.click(within(checkoutGroup()).getByRole("radio", { name: /Express/ }));
    fireEvent.click(saveCheckout());

    await waitFor(() => expect(boundary.mutateAsync).toHaveBeenCalledTimes(1));
    expect(boundary.mutateAsync.mock.calls[0][0]).toEqual({
      key: "branding_checkout_page_style",
      value: "express",
    });
    expect(boundary.success).toHaveBeenCalledWith("Checkout page style saved");
    expect(within(cartGroup()).getByRole("radio", { name: /Default/ })).toBeChecked();
    expect(saveCart()).toBeDisabled();
  });

  it("keeps a card disabled until its setting loads, independently per page", () => {
    boundary.cart.isLoading = true;
    const { rerender } = renderPage();

    const cartRadios = within(cartGroup()).getAllByRole("radio");
    expect(cartRadios).toHaveLength(4);
    for (const radio of cartRadios) expect(radio).toBeDisabled();
    expect(saveCart()).toBeDisabled();

    expect(within(checkoutGroup()).getByRole("radio", { name: /Default/ })).toBeEnabled();
    expect(saveCheckout()).toBeDisabled();

    boundary.cart.isLoading = false;
    rerender();

    for (const radio of within(cartGroup()).getAllByRole("radio")) expect(radio).toBeEnabled();
    expect(saveCart()).toBeDisabled();
  });

  it("shows an inline error and keeps retrying possible when saving fails", async () => {
    boundary.mutateAsync.mockRejectedValueOnce(new Error("network down"));
    renderPage();

    fireEvent.click(within(cartGroup()).getByRole("radio", { name: /Coast/ }));
    fireEvent.click(saveCart());

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("network down");
    expect(boundary.error).toHaveBeenCalledWith("Save failed");
    expect(boundary.success).not.toHaveBeenCalled();
    expect(saveCart()).toBeEnabled();
  });

  it("reports a load failure instead of choices, leaving the other card usable", () => {
    boundary.cart = {
      data: undefined,
      isLoading: false,
      isError: true,
      error: new Error("fetch failed"),
    };
    renderPage();

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Couldn't load the saved style.");
    expect(alert).toHaveTextContent("fetch failed");
    expect(screen.queryByRole("radiogroup", { name: "Cart page" })).not.toBeInTheDocument();
    expect(saveCart()).toBeDisabled();

    expect(within(checkoutGroup()).getByRole("radio", { name: /Default/ })).toBeEnabled();
    expect(screen.getByText("Saved")).toBeInTheDocument();
  });

  it("preserves an unknown saved value until an admin explicitly replaces it", async () => {
    boundary.cart.data = "vintage";
    boundary.mutateAsync.mockResolvedValueOnce(undefined);
    renderPage();

    expect(boundary.mutateAsync).not.toHaveBeenCalled();
    expect(screen.getByText("Unrecognized saved style")).toBeInTheDocument();
    expect(screen.getByText("vintage")).toBeInTheDocument();
    for (const radio of within(cartGroup()).getAllByRole("radio")) {
      expect(radio).not.toBeChecked();
    }
    expect(saveCart()).toBeDisabled();

    fireEvent.click(within(cartGroup()).getByRole("radio", { name: /Oasis/ }));
    expect(saveCart()).toBeEnabled();
    fireEvent.click(saveCart());

    await waitFor(() => expect(boundary.mutateAsync).toHaveBeenCalledTimes(1));
    expect(boundary.mutateAsync.mock.calls[0][0]).toEqual({
      key: "branding_cart_page_style",
      value: "oasis",
    });
  });

  it("keeps a pending selection when the server refreshes", () => {
    const { rerender } = renderPage();
    fireEvent.click(within(cartGroup()).getByRole("radio", { name: /Coast/ }));
    boundary.cart.data = "express";
    rerender();
    expect(within(cartGroup()).getByRole("radio", { name: /Coast/ })).toBeChecked();
    expect(saveCart()).toBeEnabled();
    expect(saveCheckout()).toBeDisabled();
  });

  it("renders the screen in Arabic", () => {
    boundary.lang = "ar";
    renderPage();

    expect(screen.getByRole("heading", { name: "تصاميم الصفحات" })).toBeInTheDocument();
    expect(screen.getByRole("radiogroup", { name: "صفحة السلة" })).toBeInTheDocument();
    expect(screen.getByRole("radiogroup", { name: "صفحة إتمام الطلب" })).toBeInTheDocument();
    expect(within(screen.getByRole("radiogroup", { name: "صفحة السلة" })).getByRole("radio", { name: /الساحل/ })).toBeInTheDocument();
    expect(within(screen.getByRole("radiogroup", { name: "صفحة إتمام الطلب" })).getByRole("radio", { name: /السريع/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "حفظ تصميم صفحة السلة" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "حفظ تصميم صفحة إتمام الطلب" })).toBeInTheDocument();
    expect(screen.getAllByText("تم الحفظ")).toHaveLength(2);
  });
});
