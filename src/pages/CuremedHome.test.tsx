import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { getPublished } from "@/lib/landingStore";
import { createLandingDocument } from "@/lib/landingBuilder";
import { useRevealStorefront } from "@/hooks/useRevealStorefront";
import CuremedHome from "./CuremedHome";

vi.mock("@/lib/landingStore", () => ({ getPublished: vi.fn() }));
vi.mock("@/lib/db", () => ({
  DEFAULT_PRODUCT_CARD_HOVER: {},
  useFeaturedProducts: () => ({ data: [] }),
  useBrandingBrandCardLogo: () => ({}),
  useFeaturedGlassOpacity: () => ({}),
  useProductCardHover: () => ({}),
  useSiteSetting: () => ({}),
  useEcommerceGates: () => ({}),
}));
vi.mock("@/lib/cart", () => ({ useCart: () => ({}) }));
vi.mock("@/components/landing/LandingPage", () => ({
  LandingPage: () => {
    useRevealStorefront(true);
    return <div>Published builder homepage</div>;
  },
}));
vi.mock("@/components/site/SiteLayout", () => ({
  SiteLayout: ({ children }: { children: React.ReactNode }) => {
    useRevealStorefront(true);
    return <main>{children}</main>;
  },
}));
vi.mock("@/components/site/Seo", () => ({
  Seo: ({ path }: { path: string }) => <meta data-testid="seo" content={path} />,
}));
vi.mock("@/components/site/HeroSlider", () => ({ HeroSlider: () => <div>Legacy hero</div> }));
vi.mock("@/components/site/CategoryCarousel", () => ({ CategoryCarousel: () => null }));
vi.mock("@/components/site/ProductCard", () => ({ ProductCard: () => null }));
vi.mock("@/components/site/Testimonials", () => ({ Testimonials: () => null }));
vi.mock("@/components/site/FAQ", () => ({ FAQ: () => null }));
vi.mock("@/components/site/Newsletter", () => ({ Newsletter: () => null }));
vi.mock("@/components/site/AutoScrollMarquee", () => ({ AutoScrollMarquee: () => null }));

const published = vi.mocked(getPublished);
afterEach(() => {
  cleanup();
  document.getElementById("store-preview")?.remove();
  published.mockReset();
});

function renderHome(container?: HTMLElement) {
  const cache = new QueryClient();
  render(<QueryClientProvider client={cache}>
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><CuremedHome /></MemoryRouter>
  </QueryClientProvider>, { container });
  return cache;
}

it.each([null, { schemaVersion: 2 }, { ...createLandingDocument(), sections: [] }, new Error("RPC unavailable")])(
  "renders the legacy home when the published snapshot cannot be used",
  async (response) => {
    if (response instanceof Error) published.mockRejectedValue(response);
    else published.mockResolvedValue(response);
    const cache = renderHome();
    await waitFor(() => expect(cache.isFetching()).toBe(0));
    expect(screen.getByText("Legacy hero")).toBeInTheDocument();
    expect(screen.queryByText("Published builder homepage")).not.toBeInTheDocument();
  },
);

it.each(["published", "empty", "error"])("retains server preview and SEO until the query finishes %s", async (outcome) => {
  let settle: () => void;
  published.mockImplementation(() => new Promise((resolve, reject) => {
    settle = () => {
      if (outcome === "error") reject(new Error("RPC unavailable"));
      else resolve(outcome === "published" ? createLandingDocument() : null);
    };
  }));
  const preview = document.createElement("main");
  preview.id = "store-preview";
  preview.textContent = "Static storefront preview";
  const root = document.createElement("div");
  root.id = "root";
  root.hidden = true;
  document.body.append(preview, root);
  renderHome(root);

  expect(preview).toBeVisible();
  expect(root).not.toBeVisible();
  expect(screen.getByTestId("seo")).toHaveAttribute("content", "/curemed");
  expect(screen.queryByText("Legacy hero")).not.toBeInTheDocument();
  await act(async () => settle());
  expect(await screen.findByText(outcome === "published" ? "Published builder homepage" : "Legacy hero")).toBeVisible();
  expect(preview).not.toBeInTheDocument();
  expect(root).toBeVisible();
  expect(screen.getByTestId("seo")).toHaveAttribute("content", "/curemed");
});
