import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate, type NavigateFunction } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { higgsfieldJobStorageKey } from "@/hooks/useHiggsfieldJob";
import type { Product } from "@/lib/db";
import AdminProductEditor from "./AdminProductEditor";

const mocks = vi.hoisted(() => ({
  useProduct: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  upload: vi.fn(),
  invoke: vi.fn(),
  errorToast: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: { error: mocks.errorToast, success: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/db", () => ({
  qk: { product: (id: string) => ["products", id] },
  useProduct: mocks.useProduct,
  useCreateProduct: () => ({ mutateAsync: mocks.create }),
  useUpdateProduct: () => ({ mutateAsync: mocks.update }),
  useDeleteProduct: () => ({}),
  useCategories: () => ({ data: [] }),
  useCreateCategory: () => ({}),
  useSiteSetting: () => ({ data: "", isPending: false, isError: false }),
  uploadProductImage: mocks.upload,
  slugify: (value: string) => value.toLowerCase().replace(/ /g, "-"),
}));
vi.mock("@/integrations/supabase/clientRuntime", () => ({ supabase: { functions: { invoke: mocks.invoke } } }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: "test-admin" } }) }));
vi.mock("@/lib/i18n", () => ({ useI18n: () => ({ lang: "en" }) }));
vi.mock("@/lib/logs", () => ({ logOperation: vi.fn() }));
vi.mock("@/lib/landingStore", () => ({ uploadLandingMedia: vi.fn() }));
vi.mock("@/components/admin/ProductImportFromUrl", () => ({ ProductImportFromUrl: () => null }));
vi.mock("@/components/admin/LandingThemeCard", () => ({ LandingThemeCard: () => null }));
vi.mock("@/components/admin/ImageUpscaleDialog", () => ({ default: () => null }));
vi.mock("@/components/admin/BulkImageUpscaleDialog", () => ({ default: () => null }));

const mainImage = "https://images.example.test/main.png";
const savedImage = "https://images.example.test/saved.png";
const manualImage = "https://images.example.test/manual.png";
const importedImage = "https://images.example.test/imported.png";
const product: Product = {
  id: "product-id", slug: "saved-product", brand: "flexitol", name: "Saved product", nameAr: "Saved product",
  category: "Foot Care", categoryId: null, categoryIds: [], categoryAr: "", price: 2, originalPrice: null,
  shortDescription: "", longDescription: "", shortDescriptionAr: "", longDescriptionAr: "",
  mainImage, gallery: [savedImage], ingredients: [], ingredientsAr: [], benefits: [], benefitsAr: [], usage: "", usageAr: "",
  size: "", sku: "SKU-1", stockStatus: "in_stock", featured: false, tags: [], sourceUrl: "",
  createdAt: "", updatedAt: "", landingTheme: "", landingAssets: {},
};
const otherProduct = { ...product, id: "other-id", slug: "other-product", mainImage: manualImage, gallery: [] };
const outputs = ["https://images.example.test/result-1.png", "https://images.example.test/result-2.png"];

function renderEditor(slug = product.slug) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  let navigate: NavigateFunction;
  function EditorRoute() {
    navigate = useNavigate();
    return <AdminProductEditor />;
  }
  const view = render(<QueryClientProvider client={client}>
    <MemoryRouter initialEntries={[`/admin/products/${slug}`]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes><Route path="/admin/products/:id" element={<EditorRoute />} /></Routes>
    </MemoryRouter>
  </QueryClientProvider>);
  return { ...view, client, navigate: (productSlug: string) => navigate(`/admin/products/${productSlug}`) };
}

function click(name: string) {
  fireEvent.click(screen.getByText(name, { selector: "button" }));
}

function edit(label: string, value: string) {
  fireEvent.change(within(screen.getByText(label).parentElement!).getByRole("textbox"), { target: { value } });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function draft(slug = product.slug) {
  return JSON.parse(localStorage.getItem(`lov:product-draft:${slug}`) ?? "null");
}

function downloadResult() {
  return {
    data: new Blob(["generated image"]),
    error: null,
    response: new Response(null, { headers: { "X-Image-Type": "image/png", "Content-Type": "application/octet-stream" } }),
  };
}

async function openRecoveredJob() {
  sessionStorage.setItem(
    higgsfieldJobStorageKey("test-admin", product.id, "curemed-product-image-job-higgsfield"), "job-id",
  );
  const view = renderEditor();
  click("Product image studio");
  await screen.findByAltText("Generated image 1");
  return view;
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  localStorage.clear();
  sessionStorage.clear();
  vi.resetAllMocks();
  mocks.useProduct.mockImplementation((slug) => ({
    data: [product, otherProduct].find((entry) => entry.slug === slug), isLoading: false,
  }));
  mocks.create.mockResolvedValue(product);
  mocks.update.mockResolvedValue(product);
  mocks.upload.mockResolvedValue(importedImage);
  mocks.invoke.mockImplementation(async (edge, { body }) => {
    if (edge === "translate-product") return { data: { skipped: true }, error: null };
    if (edge === "curemed-higgsfield" && body.action === "job") {
      return { data: { id: body.id, status: "succeeded", outputs }, error: null };
    }
    if (edge === "curemed-higgsfield" && body.action === "download") return downloadResult();
    throw new Error(`Unexpected Edge call ${edge} ${body.action}`);
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("product gallery autoplay", () => {
  const toggle = () => screen.getByRole("switch", { name: "Product gallery autoplay" });
  it("preserves an upload queued in the same batch as a successful autoplay save", async () => {
    const save = deferred<Product>();
    const upload = deferred<string>();
    mocks.update.mockReturnValueOnce(save.promise);
    mocks.upload.mockReturnValueOnce(upload.promise);
    const { container } = renderEditor();
    fireEvent.click(toggle());
    click("Save");
    const files = container.querySelectorAll<HTMLInputElement>('input[type="file"][multiple]');
    fireEvent.change(files[1], { target: { files: [new File(["manual"], "manual.png", { type: "image/png" })] } });
    await act(async () => {
      upload.resolve(manualImage);
      await Promise.resolve();
      save.resolve({ ...product, galleryAutoplay: false });
    });
    expect(draft()).toMatchObject({ gallery: [savedImage, manualImage] });
    expect(draft()).not.toHaveProperty("autoplayEdit");
    click("Save");
    expect(mocks.update.mock.calls[1][0].patch.gallery).toEqual([savedImage, manualImage]);
    expect(mocks.update.mock.calls[1][0].patch).not.toHaveProperty("galleryAutoplay");
    await waitFor(() => expect(draft()).toBeNull());
  });

  it("rebases a return to inheritance while the previous override is saving", async () => {
    const save = deferred<Product>();
    mocks.update.mockReturnValueOnce(save.promise);
    renderEditor();
    fireEvent.click(toggle());
    click("Save");
    click("Use site default");
    mocks.useProduct.mockReturnValue({ data: { ...product, galleryAutoplay: false } });
    await act(async () => save.resolve({ ...product, galleryAutoplay: false }));
    expect(draft().autoplayEdit).toEqual({ base: false, value: null });
    expect(toggle()).toBeChecked();
  });

  it("saves the new product's explicit choice", () => {
    mocks.create.mockReturnValue(new Promise(() => {}));
    renderEditor("new");
    expect(toggle()).toBeChecked();
    fireEvent.click(toggle());
    edit("Name *", product.name);
    edit("SKU *", product.sku);
    click("Save");
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ galleryAutoplay: false }));
  });
  it("ignores an old draft and omits untouched settings on unrelated saves", async () => {
    localStorage.setItem("lov:product-draft:" + product.slug, JSON.stringify(product));
    mocks.useProduct.mockReturnValue({ data: { ...product, galleryAutoplay: false } });
    renderEditor();
    expect(toggle()).not.toBeChecked();
    click("Save");
    await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce());
    expect(mocks.update.mock.calls[0][0].patch).not.toHaveProperty("galleryAutoplay");
  });
  it("sends explicit null to return to the site default", async () => {
    mocks.useProduct.mockReturnValue({ data: { ...product, galleryAutoplay: false } });
    renderEditor();
    click("Use site default");
    expect(toggle()).toBeChecked();
    click("Save");
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith({
      id: product.id, expectedAutoplay: false, patch: expect.objectContaining({ galleryAutoplay: null }),
    }));
  });
  it("refreshes a rejected save and preserves the draft without guessing which guard failed", async () => {
    mocks.update.mockRejectedValueOnce({ code: "PGRST116", message: "no rows returned" });
    const { client } = renderEditor();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    fireEvent.click(toggle());
    click("Save");
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ["products", product.slug] }));
    expect(mocks.errorToast).toHaveBeenCalledWith("Could not save this product. Review the latest settings and try again.");
    expect(draft().autoplayEdit).toEqual({ base: null, value: false });
    expect(screen.queryByText(/Gallery autoplay changed elsewhere/)).toBeNull();
  });
  it("detects a conflicting saved choice when restoring a draft", () => {
    localStorage.setItem("lov:product-draft:" + product.slug, JSON.stringify({
      ...product, autoplayEdit: { base: false, value: true },
    }));
    renderEditor();
    expect(screen.getByText(/Gallery autoplay changed elsewhere/)).toBeVisible();
    click("Save");
    expect(mocks.update).not.toHaveBeenCalled();
    click("Load saved setting");
    expect(screen.getByText("Using site default")).toBeVisible();
  });
});

describe("product editor image studio integration", () => {
  it("opens the studio only after the new product has been saved", async () => {
    const creation = deferred<Product>();
    mocks.create.mockReturnValue(creation.promise);
    renderEditor("new");

    expect(screen.queryByText("Product image studio", { selector: "button" })).not.toBeInTheDocument();
    edit("Name *", product.name);
    edit("SKU *", product.sku);
    click("Save");
    expect(mocks.create).toHaveBeenCalledOnce();
    expect(screen.queryByText("Product image studio", { selector: "button" })).not.toBeInTheDocument();

    await act(async () => creation.resolve(product));
    expect(await screen.findByText("Product image studio", { selector: "button" })).toBeEnabled();
    expect(mocks.useProduct).toHaveBeenLastCalledWith(product.slug);
  });

  it("merges a pending studio import with gallery edits, then keeps the previous main when promoted and saved", async () => {
    const upload = deferred<string>();
    mocks.upload.mockReturnValueOnce(upload.promise).mockResolvedValueOnce(manualImage);
    const { container, client } = await openRecoveredJob();
    client.setQueryData(["products", product.slug], product);
    click("Add image 2 to gallery");
    await waitFor(() => expect(mocks.upload).toHaveBeenCalledWith(
      expect.objectContaining({ name: "higgsfield-job-id-2.png", type: "image/png" }),
      { brand: "flexitol", productSlug: product.slug },
    ));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByTitle("Remove"));
    const fileInputs = container.querySelectorAll<HTMLInputElement>('input[type="file"][multiple]');
    fireEvent.change(fileInputs[1], { target: { files: [new File(["manual"], "manual.png", { type: "image/png" })] } });
    await waitFor(() => expect(draft().gallery).toEqual([manualImage]));
    await act(async () => upload.resolve(importedImage));

    expect(draft()).toMatchObject({ mainImage, gallery: [manualImage, importedImage] });
    expect(mocks.update).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByTitle("Set as main")[1]);
    expect(draft()).toMatchObject({ mainImage: importedImage, gallery: [mainImage, manualImage] });
    const saved = { ...product, mainImage: importedImage, gallery: [mainImage, manualImage] };
    mocks.update.mockResolvedValueOnce(saved);
    expect(client.getQueryData(["products", product.slug])).toEqual(product);
    click("Save");
    await waitFor(() => expect(client.getQueryData(["products", product.slug])).toEqual(saved));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith({
      id: product.id,
      patch: expect.objectContaining({ mainImage: importedImage, gallery: [mainImage, manualImage] }),
    }));
  });

  it("does not add a URL already present as the main image or in the gallery", async () => {
    mocks.upload.mockResolvedValueOnce(mainImage).mockResolvedValueOnce(savedImage);
    await openRecoveredJob();

    click("Add image 1 to gallery");
    await screen.findByText("Added to gallery", { selector: "button" });
    click("Add image 2 to gallery");
    await waitFor(() => expect(screen.getAllByText("Added to gallery", { selector: "button" })).toHaveLength(2));
    expect(draft()).toMatchObject({ mainImage, gallery: [savedImage] });
  });

  it("keeps the draft intact after download and upload errors and lets an admin retry", async () => {
    const invoke = mocks.invoke.getMockImplementation()!;
    mocks.invoke.mockImplementation(async (edge, options) => options.body.action === "download"
      ? { data: null, error: new Error("HTTP error"), response: Response.json({ error: "job_not_found" }, { status: 404 }) }
      : invoke(edge, options));
    await openRecoveredJob();
    click("Add image 1 to gallery");
    const error = "Image import failed. Try adding this result again.";
    expect(await screen.findByText(error)).toHaveAttribute("role", "alert");
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(draft()).toMatchObject({ mainImage, gallery: [savedImage] });

    mocks.invoke.mockImplementation(invoke);
    mocks.upload.mockRejectedValueOnce(new Error("storage upload failed"));
    click("Add image 1 to gallery");
    await waitFor(() => expect(mocks.upload).toHaveBeenCalledOnce());
    expect(await screen.findByText(error)).toBeVisible();
    expect(draft()).toMatchObject({ mainImage, gallery: [savedImage] });

    click("Add image 1 to gallery");
    await screen.findByText("Added to gallery", { selector: "button" });
    expect(draft()).toMatchObject({ mainImage, gallery: [savedImage, importedImage] });
  });

  it.each(["download", "upload"])("discards stale imports after navigation during %s", async (phase) => {
    const download = deferred<ReturnType<typeof downloadResult>>();
    const upload = deferred<string>();
    if (phase === "download") {
      const invoke = mocks.invoke.getMockImplementation()!;
      mocks.invoke.mockImplementation((edge, options) => options.body.action === "download"
        ? download.promise
        : invoke(edge, options));
    } else {
      mocks.upload.mockReturnValueOnce(upload.promise);
    }
    const { navigate } = await openRecoveredJob();
    click("Add image 1 to gallery");
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("curemed-higgsfield", {
      body: { action: "download", id: "job-id", index: 0 },
    }));
    if (phase === "upload") await waitFor(() => expect(mocks.upload).toHaveBeenCalledOnce());

    await act(async () => navigate(otherProduct.slug));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await act(async () => {
      download.resolve(downloadResult());
      upload.resolve(importedImage);
    });

    expect(mocks.upload).toHaveBeenCalledTimes(phase === "upload" ? 1 : 0);
    expect(draft()).toMatchObject({ mainImage, gallery: [savedImage] });
    expect(draft(otherProduct.slug)).toMatchObject({ mainImage: manualImage, gallery: [] });
  });
});
describe("product editor landing style", () => {
  const flexitolStyle = { ...product, landingTheme: "flexitol_aqua", landingAssets: { benefits: ["/b.png"] } };
  const goldStyle = { ...product, brand: "kapiva" as const, landingTheme: "gold_landing" };

  function useProductFixture(...fixtures: Product[]) {
    mocks.useProduct.mockImplementation((slug) => ({
      data: fixtures.find((entry) => entry.slug === slug), isLoading: false,
    }));
  }

  async function pickBrand(name: string) {
    const field = screen.getByText("Brand *").parentElement!;
    fireEvent.keyDown(within(field).getByRole("combobox"), { key: "Enter" });
    await act(async () => { fireEvent.click(screen.getByRole("option", { name })); });
  }

  it("keeps draft content without undoing a more recent style change from the table", async () => {
    const view = renderEditor();
    edit("Name *", "Draft title");
    view.unmount();
    useProductFixture(flexitolStyle);
    renderEditor();
    expect(draft()).toMatchObject({ name: "Draft title", landingTheme: "flexitol_aqua" });
    click("Save");
    await waitFor(() => expect(mocks.update).toHaveBeenCalled());
    const { patch } = mocks.update.mock.calls[0][0];
    expect(patch).toMatchObject({ name: "Draft title", landingTheme: "flexitol_aqua" });
    expect(patch).not.toHaveProperty("styleEdited");
  });

  it("keeps a deliberate style change in the draft", () => {
    localStorage.setItem(`lov:product-draft:${product.slug}`, JSON.stringify({
      ...product, styleEdited: true, landingTheme: "flexitol_quick",
    }));
    useProductFixture(flexitolStyle);
    renderEditor();
    expect(draft().landingTheme).toBe("flexitol_quick");
  });

  it("resets a style the new brand cannot use when the brand changes", async () => {
    useProductFixture(flexitolStyle);
    renderEditor();
    await pickBrand("Kapiva");
    expect(draft()).toMatchObject({ brand: "kapiva", landingTheme: "", landingAssets: { benefits: ["/b.png"] } });
    click("Save");
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith({
      id: flexitolStyle.id,
      patch: expect.objectContaining({ brand: "kapiva", landingTheme: "", landingAssets: { benefits: ["/b.png"] } }),
    }));
  });

  it("keeps a style the new brand can still use when the brand changes", async () => {
    useProductFixture(goldStyle);
    renderEditor();
    await pickBrand("NADA");
    expect(draft()).toMatchObject({ brand: "nada", landingTheme: "gold_landing" });
  });

  it("saves a restored draft's unavailable style as the default page", async () => {
    useProductFixture(flexitolStyle);
    localStorage.setItem(`lov:product-draft:${product.slug}`, JSON.stringify({
      name: product.name, sku: product.sku, brand: "kapiva", landingTheme: "flexitol_aqua",
    }));
    renderEditor();
    click("Save");
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith({
      id: flexitolStyle.id,
      patch: expect.objectContaining({ brand: "kapiva", landingTheme: "" }),
    }));
  });
});
