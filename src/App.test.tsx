import { render, waitFor } from "@testing-library/react";
import { transferableAbortController } from "node:util";

// Exercise the actual route table with local stand-ins for data and the destination page.
vi.mock("@/lib/db", () => ({
  useSiteSetting: () => ({ data: "default" }),
  useEcommerceGates: () => ({ showCart: true, canCheckout: true }),
  useLoaderPageEnabled: () => ({ data: true, isLoading: false }),
}));
vi.mock("@/components/site/BrandingHead", () => ({ BrandingHead: () => null }));
vi.mock("@/integrations/supabase/clientRuntime", () => ({ supabase: {
  auth: {
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }),
    getSession: async () => ({ data: { session: null } }),
  },
} }));
vi.mock("@/pages/Checkout", () => ({ default: () => null }));

afterEach(() => vi.unstubAllGlobals());

describe("legacy cart route", () => {
  it("redirects to checkout", async () => {
    // Match Node's Request with a native AbortSignal for data-router navigation in JSDOM.
    vi.stubGlobal("AbortController", transferableAbortController().constructor);
    window.history.pushState({}, "", "/cart");
    const { default: App } = await import("@/App");

    render(<App />);

    await waitFor(() => {
      expect(window.location.pathname).toBe("/checkout");
    });
  });
});
