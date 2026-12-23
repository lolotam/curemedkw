import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate, type NavigateFunction } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { higgsfieldJobStorageKey } from "@/hooks/useHiggsfieldJob";
import type { Product } from "@/lib/db";
import AdminProductEditor from "./AdminProductEditor";

const mocks = vi.hoisted(() => ({
  lang: "en" as "en" | "ar",
  useProduct: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  upload: vi.fn(),
  invoke: vi.fn(),
  errorToast: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: { error: mocks.errorToast, success: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/db", () => ({
  qk: { products: ["products"], product: (id: string) => ["products", id] },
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
vi.mock("@/lib/i18n", () => ({ useI18n: () => ({ lang: mocks.lang }) }));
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
  createdAt: "", updatedAt: "", landingTheme: "", landingAssets: {}, isOfferRelease: false,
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
  // These scenarios exercise preservation of an existing draft. Opening
  // an unchanged product alone should no longer write one.
  localStorage.setItem("lov:product-draft:" + product.slug, JSON.stringify(product));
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
  mocks.lang = "en";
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

describe("product draft lifecycle", () => {
  it("serializes manual translation and save, including form submission from the keyboard", async () => {
    const save = deferred<Product>();
    const translation = deferred<{ data: { translation: { name_ar: string } } }>();
    mocks.update.mockReturnValueOnce(save.promise);
    mocks.invoke.mockReturnValueOnce(translation.promise);
    const { container } = renderEditor();
    edit("Name *", "Updated");
    click("Save");
    const translate = screen.getByText("Translate to Arabic", { selector: "button" });
    expect(translate).toBeDisabled();
    fireEvent.click(translate);
    expect(mocks.invoke).not.toHaveBeenCalled();
    await act(async () => save.resolve(product));
    click("Translate to Arabic");
    expect(mocks.invoke).toHaveBeenCalledWith("translate-product", {
      body: { productId: product.id, persist: true, overwrite: true },
    });
    expect(screen.getByText("Save", { selector: "button" })).toBeDisabled();
    fireEvent.submit(container.querySelector("form")!);
    expect(mocks.update).toHaveBeenCalledOnce();
    await act(async () => translation.resolve({ data: { translation: { name_ar: "ترجمة جديدة" } } }));
    expect(draft()).toBeNull();
    click("Save");
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(2));
    expect(mocks.update.mock.calls[1][0].patch).not.toHaveProperty("nameAr");
    edit("Name *", "Keep editing");
    expect(draft().nameAr).toBe("ترجمة جديدة");
  });

  it("moves edits during creation to the existing product and never submits a second create", async () => {
    const creation = deferred<Product>();
    mocks.create.mockReturnValueOnce(creation.promise);
    renderEditor("new");
    edit("Name *", product.name);
    edit("SKU *", product.sku);
    click("Save");
    edit("Name *", "After submit");
    await act(async () => creation.resolve(product));
    expect(draft("new")).toBeNull();
    expect(draft()).toMatchObject({ name: "After submit" });
    expect(screen.getByDisplayValue("After submit")).toBeVisible();
    click("Save");
    await waitFor(() => expect(draft()).toBeNull());
    expect(mocks.create).toHaveBeenCalledOnce();
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({
      id: product.id, patch: expect.objectContaining({ name: "After submit" }),
    }));
  });

  it("preserves a legacy tab's later content even when it copied the revision", async () => {
    const save = deferred<Product>();
    mocks.update.mockReturnValueOnce(save.promise);
    const view = renderEditor();
    edit("Name *", "Submitted");
    click("Save");
    const newer = { ...draft(), name: "Edited in an older tab" };
    view.unmount();
    localStorage.setItem("lov:product-draft:" + product.slug, JSON.stringify(newer));
    await act(async () => save.resolve(product));
    expect(draft()).toEqual(newer);
  });

  it("hands off newer edits even if the create route unmounts before confirmation", async () => {
    const creation = deferred<Product>();
    mocks.create.mockReturnValueOnce(creation.promise);
    const view = renderEditor("new");
    edit("Name *", product.name);
    edit("SKU *", product.sku);
    click("Save");
    edit("Name *", "After submit");
    view.unmount();
    await act(async () => creation.resolve(product));
    expect(draft("new")).toBeNull();
    expect(draft().name).toBe("After submit");
  });

  it.each(["Save", "Discard draft"])("upgrades and clears an unedited legacy draft on %s", async action => {
    localStorage.setItem("lov:product-draft:" + product.slug, JSON.stringify({
      ...product, name: "Before revisions", styleEdited: false,
    }));
    const view = renderEditor();
    expect(screen.getByDisplayValue("Before revisions")).toBeVisible();
    expect(draft().draftRevision).toBeTruthy();
    click(action);
    await waitFor(() => expect(draft()).toBeNull());
    expect(screen.queryByText("Draft restored")).toBeNull();
    expect(mocks.update).toHaveBeenCalledTimes(action === "Save" ? 1 : 0);
    view.unmount();
    renderEditor();
    expect(screen.queryByText("Draft restored")).toBeNull();
  });

  it("does not manufacture a draft when opening or discarding a product", async () => {
    const view = renderEditor();
    expect(draft()).toBeNull();
    edit("Name *", "Unsaved");
    view.unmount();
    renderEditor();
    click("Discard draft");
    expect(screen.getByDisplayValue(product.name)).toBeVisible();
    expect(draft()).toBeNull();
  });

  it.each([true, false])("cleans only a confirmed save across navigation (return early: %s)", async (early) => {
    const save = deferred<Product>();
    mocks.update.mockReturnValueOnce(save.promise);
    const { navigate } = renderEditor();
    edit("Name *", "Submitted");
    click("Save");
    await act(async () => navigate(otherProduct.slug));
    expect(draft().name).toBe("Submitted");
    if (early) await act(async () => navigate(product.slug));
    const updated = { ...product, name: "Submitted" };
    mocks.useProduct.mockReturnValue({ data: updated });
    await act(async () => save.resolve(updated));
    expect(draft()).toBeNull();
    if (!early) await act(async () => navigate(product.slug));
    expect(screen.queryByText("Draft restored")).toBeNull();
    expect(screen.getByDisplayValue("Submitted")).toBeVisible();
  });

  it("does not erase edits made after reopening an in-flight save", async () => {
    const save = deferred<Product>();
    mocks.update.mockReturnValueOnce(save.promise);
    const { navigate } = renderEditor();
    edit("Name *", "Submitted");
    click("Save");
    await act(async () => navigate(otherProduct.slug));
    await act(async () => navigate(product.slug));
    edit("Name *", "Later");
    await act(async () => save.resolve({ ...product, name: "Submitted" }));
    expect(draft().name).toBe("Later");
  });

  it("leaves another tab's version intact after success", async () => {
    const save = deferred<Product>();
    mocks.update.mockReturnValueOnce(save.promise);
    renderEditor();
    edit("Name *", "Submitted");
    click("Save");
    localStorage.setItem("lov:product-draft:" + product.slug, JSON.stringify({ ...product, name: "Other tab" }));
    await act(async () => save.resolve(product));
    expect(draft().name).toBe("Other tab");
  });

  it("keeps a failed save after leaving the editor", async () => {
    const save = deferred<Product>();
    mocks.update.mockReturnValueOnce(save.promise.then(() => { throw new Error("offline"); }));
    const view = renderEditor();
    edit("Name *", "Still needed");
    click("Save");
    view.unmount();
    await act(async () => save.resolve(product));
    expect(draft().name).toBe("Still needed");
  });

  it("does not recreate a saved draft on a remote style refresh", async () => {
    const { navigate } = renderEditor();
    edit("Name *", "Submitted");
    click("Save");
    await waitFor(() => expect(draft()).toBeNull());
    mocks.useProduct.mockReturnValue({ data: { ...product, landingTheme: "flexitol_aqua" } });
    await act(async () => navigate(product.slug));
    expect(draft()).toBeNull();
    edit("Name *", "Later");
    expect(draft()).toMatchObject({ name: "Later", landingTheme: "flexitol_aqua", styleEdited: false });
  });

  it("does not count a persisted auto-translation as a new local edit", async () => {
    mocks.useProduct.mockReturnValue({ data: { ...product, nameAr: "" } });
    mocks.update.mockResolvedValueOnce({ ...product, nameAr: "" });
    mocks.invoke.mockResolvedValueOnce({ data: { translation: { name_ar: "عنوان المنتج" } }, error: null });
    renderEditor();
    edit("Name *", "Submitted");
    click("Save");
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("translate-product", expect.anything()));
    expect(draft()).toBeNull();
    expect(mocks.update.mock.calls[0][0].patch).not.toHaveProperty("draftRevision");
    edit("Name *", "Later");
    expect(draft().nameAr).toBe("عنوان المنتج");
  });

  it("explains a committed update with failed sync and retains the draft for retry", async () => {
    const committedAt = "2026-12-21T08:01:00Z";
    mocks.useProduct.mockReturnValue({ data: { ...product, updatedAt: "2026-12-21T08:00:00Z" } });
    mocks.update.mockRejectedValueOnce({ code: "PRODUCT_SYNC_FAILED", committedAt, message: "internal details" });
    renderEditor();
    edit("Name *", "Submitted");
    click("Save");
    await waitFor(() => expect(mocks.errorToast).toHaveBeenCalledWith(
      "Product saved, but category or tag sync failed. Save again to retry.",
    ));
    expect(draft().name).toBe("Submitted");
    expect(screen.queryByText(/Product changed after the partial save/)).toBeNull();
    click("Save");
    await waitFor(() => expect(draft()).toBeNull());
    expect(mocks.update.mock.calls[1][0].expectedUpdatedAt).toBe(committedAt);
    expect(mocks.update.mock.calls[1][0].patch).not.toHaveProperty("retryUpdatedAt");
  });

  it("keeps the retry guard after reopening and offers the refreshed product on conflict", async () => {
    const committedAt = "2026-12-21T08:01:00Z";
    mocks.update.mockRejectedValueOnce({ code: "PRODUCT_SYNC_FAILED", committedAt });
    const view = renderEditor();
    edit("Name *", "Submitted");
    click("Save");
    await waitFor(() => expect(draft().retryUpdatedAt).toBe(committedAt));
    view.unmount();
    mocks.useProduct.mockReturnValue({ data: { ...product, name: "Newer change", updatedAt: "2026-12-21T08:02:00Z" } });
    renderEditor();
    expect(screen.getByText(/Product changed after the partial save/)).toBeVisible();
    expect(screen.getByDisplayValue("Submitted")).toBeVisible();
    click("Discard draft");
    expect(screen.getByDisplayValue("Newer change")).toBeVisible();
    expect(draft()).toBeNull();
    expect(mocks.update).toHaveBeenCalledOnce();
  });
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
    localStorage.setItem("lov:product-draft:" + otherProduct.slug, JSON.stringify(otherProduct));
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

  it.each([product.slug, "new"])("retains an unsupported draft layout instead of saving Default on %s", slug => {
    useProductFixture({ ...product, brand: "lafes" });
    localStorage.setItem(`lov:product-draft:${slug}`, JSON.stringify({
      ...product, brand: "lafes", styleEdited: true, landingTheme: "lafes_future",
    }));
    renderEditor(slug);
    click("Save");
    expect(mocks.errorToast).toHaveBeenCalledWith(expect.stringContaining("cannot save the draft layout"));
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
    expect(draft(slug)).toMatchObject({ landingTheme: "lafes_future", styleEdited: true });
  });

  it("does not reset a stored layout from a newer release on unrelated edits", async () => {
    useProductFixture({ ...product, brand: "hartington", landingTheme: "hartington_future" });
    renderEditor();
    edit("Name *", "Updated title");
    click("Save");
    await waitFor(() => expect(mocks.update).toHaveBeenCalled());
    const { patch } = mocks.update.mock.calls[0][0];
    expect(patch.name).toBe("Updated title");
    expect(patch).not.toHaveProperty("brand");
    expect(patch).not.toHaveProperty("landingTheme");
  });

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

describe("Releases & Sales (offer release) switch", () => {
  const offerSwitch = () => document.getElementById("is-offer-release") as HTMLElement;

  it.each([
    ["en", "Releases & Sales", "Adds this product to"],
    ["ar", "الجديد والعروض", "يضيف المنتج إلى"],
  ] as const)("renders labeled switch #is-offer-release beside featured with localized help and bdi path (%s)", (lang, label, helpSnippet) => {
    mocks.lang = lang;
    renderEditor();
    const sw = offerSwitch();
    expect(sw).toBeInTheDocument();
    expect(sw).toHaveAttribute("role", "switch");
    expect(screen.getByLabelText(label)).toBe(sw);
    const descId = sw.getAttribute("aria-describedby");
    expect(descId).toBeTruthy();
    const help = document.getElementById(descId!)!;
    expect(help).toHaveTextContent(helpSnippet);
    const bdi = help.querySelector('bdi[dir="ltr"]');
    expect(bdi).toHaveTextContent("/releases-sales");
  });

  it("disables #is-offer-release while !hydrated (loading)", () => {
    mocks.useProduct.mockReturnValue({ data: undefined, isLoading: true });
    renderEditor();
    const sw = document.getElementById("is-offer-release");
    if (sw) expect(sw).toBeDisabled();
    else expect(screen.queryByRole("switch", { name: "Releases & Sales" })).toBeNull();
  });

  it("creates a new product with explicit isOfferRelease off and on", async () => {
    mocks.create.mockResolvedValueOnce({ ...product, isOfferRelease: false });
    const first = renderEditor("new");
    expect(offerSwitch()).not.toBeChecked();
    edit("Name *", product.name);
    edit("SKU *", product.sku);
    click("Save");
    await waitFor(() => expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ isOfferRelease: false })));
    first.unmount();

    localStorage.clear();
    mocks.create.mockResolvedValueOnce({ ...product, isOfferRelease: true });
    renderEditor("new");
    fireEvent.click(offerSwitch());
    expect(offerSwitch()).toBeChecked();
    edit("Name *", product.name);
    edit("SKU *", product.sku);
    click("Save");
    await waitFor(() => expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ isOfferRelease: true })));
  });

  it("toggles on->off and off->on, preserves price/featured/categories/tags, and clears offerReleaseEdit on save and discard", async () => {
    mocks.useProduct.mockReturnValue({
      data: { ...product, price: 7.5, featured: true, categoryIds: ["c1"], tags: ["new"], isOfferRelease: true },
    });
    renderEditor();
    expect(offerSwitch()).toBeChecked();
    fireEvent.click(offerSwitch());
    expect(offerSwitch()).not.toBeChecked();
    expect(draft().offerReleaseEdit).toBe(false);
    click("Discard draft");
    expect(draft()).toBeNull();
    expect(offerSwitch()).toBeChecked();

    fireEvent.click(offerSwitch());
    expect(draft().offerReleaseEdit).toBe(false);
    click("Save");
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith({
      id: product.id,
      patch: expect.objectContaining({ isOfferRelease: false, price: 7.5, featured: true, categoryIds: ["c1"], tags: ["new"] }),
    }));
    await waitFor(() => expect(draft()).toBeNull());
  });

  it("does not let a legacy draft without offerReleaseEdit clobber a newer saved isOfferRelease: true", async () => {
    localStorage.setItem("lov:product-draft:" + product.slug, JSON.stringify({
      ...product, name: "Legacy edit", isOfferRelease: false,
    }));
    mocks.useProduct.mockReturnValue({ data: { ...product, isOfferRelease: true } });
    renderEditor();
    expect(offerSwitch()).toBeChecked();
    click("Save");
    await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce());
    expect(mocks.update.mock.calls[0][0].patch).not.toHaveProperty("isOfferRelease");
  });

  it("keeps intentional offerReleaseEdit across unrelated edits and preserves retryUpdatedAt on PRODUCT_SYNC_FAILED", async () => {
    const committedAt = "2026-12-23T08:01:00Z";
    mocks.update.mockRejectedValueOnce({ code: "PRODUCT_SYNC_FAILED", committedAt, message: "sync failed" });
    renderEditor();
    fireEvent.click(offerSwitch());
    edit("Name *", "Renamed with offer");
    expect(draft().offerReleaseEdit).toBe(true);
    click("Save");
    await waitFor(() => expect(draft().retryUpdatedAt).toBe(committedAt));
    expect(mocks.errorToast).toHaveBeenCalledWith(
      "Product saved, but category or tag sync failed. Save again to retry.",
    );
    expect(draft().offerReleaseEdit).toBe(true);
    click("Save");
    await waitFor(() => expect(draft()).toBeNull());
    expect(mocks.update.mock.calls[1][0].expectedUpdatedAt).toBe(committedAt);
  });

  it.each([
    ["en", { code: "42703", message: "column products.is_offer_release does not exist" }, "The collection setting is unavailable. Your changes were not saved."],
    ["ar", { code: "PGRST204", message: "Could not find the 'is_offer_release' column of 'products' in the schema cache" }, "إعداد المجموعة غير متاح. لم تُحفظ التغييرات."],
    ["en", { code: "42501", message: "SECRET_DB_DETAIL permission denied" }, "Could not save this product. Review your changes and try again."],
    ["ar", { code: "500", message: "SECRET_DB_DETAIL internal failure" }, "تعذّر حفظ المنتج. راجع التغييرات وحاول مرة أخرى."],
  ] as const)("shows safe translated error without raw DB text on %s failure (%o)", async (lang, error, expectedMessage) => {
    mocks.lang = lang;
    mocks.update.mockRejectedValueOnce(error);
    renderEditor();
    fireEvent.click(offerSwitch());
    click(lang === "ar" ? "حفظ" : "Save");
    await waitFor(() => expect(mocks.errorToast).toHaveBeenCalledWith(expectedMessage));
    const shown = mocks.errorToast.mock.calls.flat().join(" ");
    expect(shown).not.toContain("Save failed:");
    expect(shown).not.toContain("SECRET_DB_DETAIL");
    expect(draft().offerReleaseEdit).toBe(true);
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it("preserves a newer #is-offer-release toggle made while an update save is in flight", async () => {
    const save = deferred<Product>();
    mocks.update.mockReturnValueOnce(save.promise);
    renderEditor();
    expect(offerSwitch()).not.toBeChecked();

    fireEvent.click(offerSwitch());
    expect(offerSwitch()).toBeChecked();
    click("Save");

    // Toggle back off while the earlier update (isOfferRelease: true) is still in flight.
    fireEvent.click(offerSwitch());
    expect(offerSwitch()).not.toBeChecked();

    const saved = { ...product, isOfferRelease: true };
    mocks.useProduct.mockReturnValue({ data: saved, isLoading: false });
    await act(async () => save.resolve(saved));

    expect(offerSwitch()).not.toBeChecked();
    expect(draft().offerReleaseEdit).toBe(false);
  });

  it("preserves a newer #is-offer-release toggle made while a create request is in flight", async () => {
    const creation = deferred<Product>();
    mocks.create.mockReturnValueOnce(creation.promise);
    renderEditor("new");
    edit("Name *", product.name);
    edit("SKU *", product.sku);
    fireEvent.click(offerSwitch());
    expect(offerSwitch()).toBeChecked();
    click("Save");

    // Toggle back off while create (isOfferRelease: true) is in flight.
    fireEvent.click(offerSwitch());
    expect(offerSwitch()).not.toBeChecked();

    const created = { ...product, isOfferRelease: true };
    mocks.useProduct.mockReturnValue({ data: created, isLoading: false });
    await act(async () => creation.resolve(created));

    expect(offerSwitch()).not.toBeChecked();
    expect(draft()).toMatchObject({ offerReleaseEdit: false });
  });

  it("updates query cache immediately when saving an editor opened by UUID so #is-offer-release does not revert", async () => {
    mocks.useProduct.mockImplementation((key: string) =>
      useQuery({
        queryKey: ["products", key],
        queryFn: () => new Promise<Product>(() => {}),
        initialData: key === product.id ? product : undefined,
        staleTime: Infinity,
      }),
    );
    const saved = { ...product, isOfferRelease: true };
    mocks.update.mockResolvedValueOnce(saved);

    const { client } = renderEditor(product.id);
    expect(offerSwitch()).not.toBeChecked();

    fireEvent.click(offerSwitch());
    expect(offerSwitch()).toBeChecked();
    click("Save");

    await waitFor(() => expect(client.getQueryData(["products", product.id])).toEqual(saved));
    await waitFor(() => expect(offerSwitch()).toBeChecked());
  });
});
