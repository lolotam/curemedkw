import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { higgsfieldJobStorageKey } from "@/hooks/useHiggsfieldJob";
import { qk, useSiteSetting } from "@/lib/db";
import type { Action, Model } from "@/lib/higgsfieldLanding";
import { productImageDefaultKey } from "@/lib/productImageDefault";
import { ProductImageStudio } from "./ProductImageStudio";

const mocks = vi.hoisted(() => ({
  api: vi.fn(),
  download: vi.fn(),
  user: "test-user" as string | null,
  lang: "en",
  defaultModel: "",
  readDefault: vi.fn(),
}));
vi.mock("@/lib/productImages", () => ({ productImages: mocks.api, downloadProductImage: mocks.download }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: mocks.user && { id: mocks.user } }) }));
vi.mock("@/lib/i18n", () => ({ useI18n: () => ({ lang: mocks.lang }) }));
vi.mock("@/integrations/supabase/clientRuntime", () => ({
  supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mocks.readDefault }) }) }) },
}));
vi.mock("@/lib/higgsfieldLanding", async () => ({
  ...await import("../../../supabase/functions/curemed-higgsfield/schema"),
  higgsfield: vi.fn(),
  downloadHiggsfieldImage: vi.fn(),
}));
vi.mock("@/lib/landingStore", () => ({ uploadLandingMedia: vi.fn() }));

const mainImage = "https://images.example.test/main.png";
const galleryImage = "https://images.example.test/gallery.png";
const newImage = "https://images.example.test/new.png";
const resultImage = "https://images.example.test/result.png";
const product = { id: "product-1", mainImage, gallery: [mainImage, galleryImage, "data:image/png,placeholder", "http://example.test/unsafe"] };
const model: Model = {
  id: "model-a", name: "Model A",
  fields: [{ name: "aspect_ratio", required: "optional", nullable: false, type: "string", options: ["1:1", "4:3"], default: "1:1" }],
  referenceRoles: [{ role: "image", min: 2, max: 2, required: true }],
};
const job = { id: "quote-1", status: "succeeded", outputs: [resultImage, mainImage] };
const upload = vi.fn();
const onImport = vi.fn();

function renderStudio(children = <ProductImageStudio product={product} upload={upload} onImport={onImport} />) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(children, { wrapper: ({ children }) => <QueryClientProvider client={client}>
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>{children}</MemoryRouter>
  </QueryClientProvider> });
  return { ...view, client };
}

async function open(name = "Product image studio") {
  const trigger = screen.getByRole("button", { name });
  await waitFor(() => expect(trigger).toBeEnabled());
  fireEvent.click(trigger);
}

function edit(name: string, value: string) {
  fireEvent.change(screen.getByLabelText(name), { target: { value } });
}

function click(name: string) {
  fireEvent.click(screen.getByRole("button", { name }));
}

function actions(action: Action["action"]) {
  return mocks.api.mock.calls.filter(([, body]) => body.action === action);
}

async function fillReferences() {
  await screen.findByLabelText("Prompt");
  edit("Prompt", "A clean product photo");
  edit("Reference role", "image");
  fireEvent.click(screen.getByLabelText("Saved image 2"));
  fireEvent.click(screen.getByLabelText("Saved image 1"));
}

async function generateResults() {
  await fillReferences();
  fireEvent.click(screen.getByLabelText(/I agree to this transfer/));
  click("Estimate cost");
  await screen.findByText("Estimated cost: 3 credits.");
  fireEvent.click(screen.getByLabelText("I authorize spending 3 credits."));
  click("Confirm and generate");
  await screen.findByRole("img", { name: "Generated image 1" });
}

beforeEach(() => {
  sessionStorage.clear();
  vi.resetAllMocks();
  mocks.user = "test-user";
  mocks.lang = "en";
  mocks.defaultModel = "model-a";
  mocks.readDefault.mockImplementation(async () => ({ data: { value: mocks.defaultModel }, error: null }));
  mocks.api.mockImplementation(async (provider, body: Action) => {
    switch (body.action) {
      case "connection": return { connected: true, connectionId: "connection" };
      case "models": return provider === "atlascloud"
        ? { items: [{ id: "atlas-model", name: "Atlas model" }, { id: "atlas-edit", name: "Atlas Edit" }], next: null }
        : body.after
          ? { items: [{ id: "model-a", name: "Model A" }], next: null }
          : { items: [{ id: "model-b", name: "Model B" }], next: "next" };
      case "model": {
        if (body.model === "model-a") return model;
        if (body.model === "atlas-edit") return {
          id: body.model, name: "Atlas Edit", fields: [], referenceRoles: [{ role: "image", required: true, min: 1, max: 10 }],
        };
        return { id: body.model, name: body.model === "atlas-model" ? "Atlas model" : "Model B", fields: [], referenceRoles: [] };
      }
      case "quote": return { id: "quote-1", credits: provider === "atlascloud" ? null : 3, adjusted: [], expiresAt: new Date(Date.now() + 60_000).toISOString() };
      case "generate": return job;
      case "job": return job;
    }
  });
  mocks.download.mockResolvedValue(new File(["image"], "result.png", { type: "image/png" }));
  upload.mockResolvedValue(newImage);
});

afterEach(cleanup);

describe("Product image studio", () => {
  it("requires a signed-in user and saved product before showing the trigger", () => {
    mocks.user = null;
    const view = renderStudio();
    expect(screen.queryByRole("button")).toBeNull();
    mocks.user = "test-user";
    view.rerender(<ProductImageStudio product={{ ...product, id: "" }} upload={upload} onImport={onImport} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(mocks.api).not.toHaveBeenCalled();
  });

  it("waits for the deferred default and keeps the active draft when the cached default changes", async () => {
    let resolveDefault: (value: { data: { value: string }; error: null }) => void;
    mocks.readDefault.mockImplementationOnce(() => new Promise((resolve) => { resolveDefault = resolve; }));
    function DefaultObserver() {
      const setting = useSiteSetting(productImageDefaultKey, "");
      return <output data-testid="current-default">{setting.data}</output>;
    }
    const { client } = renderStudio(<>
      <DefaultObserver />
      <ProductImageStudio product={product} upload={upload} onImport={onImport} />
    </>);
    await waitFor(() => expect(mocks.readDefault).toHaveBeenCalledOnce());
    const trigger = screen.getByRole("button", { name: "Product image studio" });
    expect(trigger).toBeDisabled();
    fireEvent.click(trigger);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.api).not.toHaveBeenCalled();

    await act(async () => resolveDefault({ data: { value: "atlascloud:atlas-model" }, error: null }));
    await open();
    const prompt = await screen.findByLabelText("Prompt");
    edit("Prompt", "Keep this draft");
    act(() => { client.setQueryData(qk.siteSetting(productImageDefaultKey), "model-a"); });
    await waitFor(() => expect(screen.getByTestId("current-default")).toHaveTextContent("model-a"));
    expect(screen.getByLabelText("Provider")).toHaveValue("atlascloud");
    expect(screen.getByLabelText("Image model")).toHaveValue("atlas-model");
    expect(screen.getByLabelText("Prompt")).toBe(prompt);
    expect(prompt).toHaveValue("Keep this draft");
    expect(mocks.api.mock.calls.every(([provider]) => provider === "atlascloud")).toBe(true);

    click("Close");
    await open();
    await screen.findByLabelText("Prompt");
    expect(screen.getByLabelText("Provider")).toHaveValue("higgsfield");
    expect(screen.getByLabelText("Image model")).toHaveValue("model-a");
  });

  it("shows a settings read error and allows a manual model choice", async () => {
    mocks.readDefault.mockResolvedValueOnce({ data: null, error: new Error("read denied") });
    renderStudio();
    await open();
    expect(screen.getByRole("alert")).toHaveTextContent("The saved default could not be loaded. Choose a model.");
    await screen.findByRole("option", { name: "Model B" });
    expect(screen.getByLabelText("Image model")).toHaveValue("");
    edit("Image model", "model-b");
    expect(await screen.findByLabelText("Prompt")).toBeVisible();
  });

  it("checks Atlas connectivity before requesting the catalog and allows retry", async () => {
    mocks.defaultModel = "atlascloud:atlas-model";
    mocks.api.mockResolvedValueOnce({ connected: false });
    renderStudio();
    await open();
    expect(await screen.findByRole("alert")).toHaveTextContent("Atlas Cloud is not connected");
    expect(mocks.api.mock.calls).toEqual([["atlascloud", { action: "connection" }]]);
    click("Retry checking connection");
    expect(await screen.findByLabelText("Prompt")).toBeVisible();
    expect(actions("connection")).toHaveLength(2);
  });

  it("validates the paged default, sends only ordered saved references with permission, and separately confirms cost", async () => {
    const parentSave = vi.fn((event) => event.preventDefault());
    renderStudio(<form onSubmit={parentSave}><ProductImageStudio product={product} upload={upload} onImport={onImport} /></form>);
    await open();
    await fillReferences();
    expect(screen.getByLabelText("Image model")).toHaveValue("model-a");
    expect(screen.queryByLabelText("Saved image 3")).toBeNull();
    expect(screen.getByRole("button", { name: "Estimate cost" })).toBeDisabled();
    expect(actions("quote")).toHaveLength(0);
    fireEvent.click(screen.getByLabelText(/I agree to this transfer/));
    click("Estimate cost");
    expect(await screen.findByText("Estimated cost: 3 credits.")).toBeVisible();
    expect(within(screen.getByRole("dialog")).getByText(mainImage)).toBeVisible();
    expect(actions("quote")).toEqual([["higgsfield", {
      action: "quote", model: "model-a", prompt: "A clean product photo", settings: { aspect_ratio: "1:1" },
      productId: product.id, role: "image", references: [mainImage, galleryImage],
    }]]);
    expect(parentSave).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Confirm and generate" })).toBeDisabled();
    expect(actions("generate")).toHaveLength(0);
    fireEvent.click(screen.getByLabelText("I authorize spending 3 credits."));
    click("Confirm and generate");
    expect(await screen.findByRole("img", { name: "Generated image 1" })).toHaveAttribute("src", resultImage);
    expect(actions("generate")).toEqual([["higgsfield", { action: "generate", id: "quote-1", credits: 3 }]]);
    expect(screen.getByLabelText("Provider")).toBeDisabled();
  });

  it("does not substitute a missing model and clears estimates and model settings on selection changes", async () => {
    mocks.defaultModel = "missing";
    renderStudio();
    await open();
    await screen.findByText("The configured model is unavailable. Choose a model.");
    expect(screen.getByLabelText("Image model")).toHaveValue("");
    edit("Image model", "model-a");
    await fillReferences();
    fireEvent.click(screen.getByLabelText(/I agree to this transfer/));
    click("Estimate cost");
    await screen.findByText("Estimated cost: 3 credits.");
    edit("aspect_ratio", "1");
    expect(screen.queryByText("Estimated cost: 3 credits.")).toBeNull();
    edit("Image model", "model-b");
    expect(await screen.findByLabelText("Prompt")).toHaveValue("");
    expect(screen.queryByLabelText("aspect_ratio")).toBeNull();
    expect(actions("generate")).toHaveLength(0);
  });

  it("requires Atlas unknown-charge confirmation and never calls the previous provider after the switch", async () => {
    renderStudio();
    await open();
    await screen.findByLabelText("Prompt");
    edit("Provider", "atlascloud");
    await screen.findByRole("option", { name: "Atlas model" });
    expect(screen.getByLabelText("Image model")).toHaveValue("");
    edit("Image model", "atlas-model");
    await screen.findByLabelText("Prompt");
    edit("Prompt", "Generate an image");
    click("Estimate cost");
    expect(await screen.findByText("Atlas Cloud · Atlas model")).toBeVisible();
    expect(screen.getByRole("button", { name: "Confirm and generate" })).toBeDisabled();
    fireEvent.click(screen.getByLabelText("I authorize generation with an unknown charge."));
    click("Confirm and generate");
    expect(await screen.findByRole("img", { name: "Generated image 1" })).toBeVisible();
    expect(actions("generate")).toEqual([["atlascloud", { action: "generate", id: "quote-1", credits: null }]]);
    expect(sessionStorage.getItem(higgsfieldJobStorageKey(mocks.user, product.id, "curemed-product-image-job-atlascloud"))).toBe("quote-1");
    expect(sessionStorage.getItem(higgsfieldJobStorageKey(mocks.user, product.id))).toBeNull();
  });

  it("uses Atlas Edit's image role and requires between one and ten saved references", async () => {
    mocks.defaultModel = "atlascloud:atlas-edit";
    const gallery = Array.from({ length: 11 }, (_, index) => `https://images.example.test/gallery-${index}.png`);
    renderStudio(<ProductImageStudio product={{ ...product, gallery }} upload={upload} onImport={onImport} />);
    await open();
    await screen.findByLabelText("Prompt");
    edit("Prompt", "Edit my product photo");
    edit("Reference role", "image");
    expect(screen.getByRole("button", { name: "Estimate cost" })).toBeDisabled();
    expect(screen.getByText("Selected 0. Choose 1–10 saved images.")).toBeVisible();
    for (let index = 10; index >= 1; index--) fireEvent.click(screen.getByLabelText(`Saved image ${index}`));
    expect(screen.getByLabelText("Saved image 11")).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/I agree to this transfer/));
    click("Estimate cost");
    await screen.findByText(/Atlas Cloud .* Atlas Edit/);
    expect(actions("quote")).toEqual([["atlascloud", {
      action: "quote", model: "atlas-edit", prompt: "Edit my product photo", settings: {}, productId: product.id,
      role: "image", references: [mainImage, ...gallery.slice(0, 9)],
    }]]);
  });

  it.each([false, true])("allows SVG references according to the model capability (rejects: %s)", async (rejectsSvg) => {
    const original = mocks.api.getMockImplementation();
    mocks.api.mockImplementation((provider, body: Action) => body.action === "model" ? {
      ...model,
      fields: [{ name: "output_format", type: "string", default: "svg", options: ["svg", "png"],
        description: rejectsSvg ? "SVG does not accept reference images" : undefined }],
    } : original(provider, body));
    renderStudio();
    await open();
    await fillReferences();
    fireEvent.click(screen.getByLabelText(/I agree to this transfer/));
    if (rejectsSvg) {
      expect(screen.getByRole("alert")).toHaveTextContent("SVG output is unavailable with reference images.");
      expect(screen.getByRole("button", { name: "Estimate cost" })).toBeDisabled();
      expect(actions("quote")).toHaveLength(0);
      edit("output_format", "1");
    }
    click("Estimate cost");
    await screen.findByText("Estimated cost: 3 credits.");
    expect(actions("quote")[0][1]).toMatchObject({ settings: { output_format: rejectsSvg ? "png" : "svg" } });
  });

  it("validates Vectorize reference and batch counts before estimating", async () => {
    mocks.defaultModel = "ideogram_vector";
    const original = mocks.api.getMockImplementation();
    mocks.api.mockImplementation((provider, body: Action) => {
      if (body.action === "models") return { items: [{ id: "ideogram_vector", name: "Ideogram Vector" }], next: null };
      if (body.action === "model") return {
        id: "ideogram_vector", name: "Ideogram Vector",
        fields: [
          { name: "operation", type: "string", default: "vectorize" },
          { name: "batch_size", type: "number", default: 2 },
        ],
        referenceRoles: [{ role: "image", min: 0, max: 2, required: false }],
      };
      return original(provider, body);
    });
    renderStudio();
    await open();
    await fillReferences();
    fireEvent.click(screen.getByLabelText(/I agree to this transfer/));
    expect(screen.getByText("Vectorizing requires exactly one reference image.")).toBeVisible();
    expect(screen.getByText("For vectorizing, set the batch size to 1.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Estimate cost" })).toBeDisabled();
    expect(actions("quote")).toHaveLength(0);

    fireEvent.click(screen.getByLabelText("Saved image 2"));
    fireEvent.click(screen.getByLabelText(/I agree to this transfer/));
    edit("batch_size", "1");
    click("Estimate cost");
    await screen.findByText("Estimated cost: 3 credits.");
    expect(actions("quote")[0][1]).toMatchObject({
      references: [mainImage], settings: { operation: "vectorize", batch_size: 1 },
    });
  });

  it("localizes quote and generation errors in Arabic and clears them on edits", async () => {
    mocks.lang = "ar";
    mocks.defaultModel = "atlascloud:atlas-model";
    renderStudio();
    await open("استوديو صور المنتج");
    await screen.findByLabelText("وصف الصورة");
    expect(screen.getByText("يولّد هذا النموذج الصور من نص الوصف فقط، ولا يقبل صور المنتج المحفوظة.")).toBeVisible();
    edit("وصف الصورة", "صورة المنتج");
    mocks.api.mockRejectedValueOnce(new Error("invalid_reference"));
    click("قدّر التكلفة");
    expect(await screen.findByRole("alert")).toHaveTextContent("الصور المحددة غير مؤهلة الآن. راجع صور المنتج المحفوظة.");
    edit("وصف الصورة", "صورة واضحة للمنتج");
    expect(screen.queryByRole("alert")).toBeNull();

    click("قدّر التكلفة");
    fireEvent.click(await screen.findByLabelText("أوافق على التوليد بتكلفة غير معروفة."));
    mocks.api.mockRejectedValueOnce(new Error("quote_expired"));
    click("أكّد وولّد الصور");
    expect(await screen.findByRole("alert")).toHaveTextContent("انتهت صلاحية التقدير. اطلب تقديرًا جديدًا.");
    await waitFor(() => expect(screen.getByLabelText("وصف الصورة")).toBeEnabled());
    edit("وصف الصورة", "صورة بخلفية بيضاء");
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("recovers the right provider and imports only selected outputs into current gallery state", async () => {
    sessionStorage.setItem(higgsfieldJobStorageKey(mocks.user, product.id), "banner-job");
    sessionStorage.setItem(higgsfieldJobStorageKey(mocks.user, "other-product", "curemed-product-image-job-higgsfield"), "other-job");
    sessionStorage.setItem(higgsfieldJobStorageKey(mocks.user, product.id, "curemed-product-image-job-atlascloud"), "atlas-job");
    let finishUpload: (url: string) => void;
    upload.mockImplementation(() => new Promise<string>((resolve) => { finishUpload = resolve; }));

    function Draft() {
      const [gallery, setGallery] = useState([galleryImage]);
      return <>
        <button type="button" onClick={() => setGallery((current) => [...current, "concurrent edit"])}>Edit gallery</button>
        <output data-testid="gallery">{gallery.join(",")}</output>
        <output data-testid="main">{mainImage}</output>
        <ProductImageStudio product={product} upload={upload}
          onImport={(image) => setGallery((current) => [...current, image])} />
      </>;
    }

    renderStudio(<Draft />);
    await open();
    await screen.findByRole("img", { name: "Generated image 2" });
    expect(actions("job")).toEqual([["atlascloud", { action: "job", id: "atlas-job" }]]);
    click("Add image 2 to gallery");
    await waitFor(() => expect(upload).toHaveBeenCalledOnce());
    expect(mocks.download).toHaveBeenCalledWith("atlascloud", "atlas-job", 1);
    click("Close");
    click("Edit gallery");
    await act(async () => finishUpload(newImage));
    expect(screen.getByTestId("gallery")).toHaveTextContent([galleryImage, "concurrent edit", newImage].join(","));
    expect(screen.getByTestId("main")).toHaveTextContent(mainImage);
    expect(actions("generate")).toHaveLength(0);
  });

  it("discards a pending download when the editor moves to another product", async () => {
    sessionStorage.setItem(higgsfieldJobStorageKey(mocks.user, product.id, "curemed-product-image-job-higgsfield"), "old-job");
    let finishDownload: (file: File) => void;
    mocks.download.mockImplementation(() => new Promise<File>((resolve) => { finishDownload = resolve; }));
    const view = renderStudio();
    await open();
    await screen.findByRole("img", { name: "Generated image 1" });
    click("Add image 1 to gallery");
    await waitFor(() => expect(mocks.download).toHaveBeenCalledOnce());
    view.rerender(<ProductImageStudio product={{ ...product, id: "product-2" }} upload={upload} onImport={onImport} />);
    await act(async () => finishDownload(new File(["image"], "result.png")));
    expect(upload).not.toHaveBeenCalled();
    expect(onImport).not.toHaveBeenCalled();
  });

  it("recovers an unconfirmed paid submission without automatically generating again", async () => {
    mocks.api.mockImplementation(async (_provider, body: Action) => {
      switch (body.action) {
        case "connection": return { connected: true };
        case "models": return { items: [{ id: "atlas-model", name: "Atlas model" }], next: null };
        case "model": return { id: "atlas-model", name: "Atlas model", fields: [], referenceRoles: [] };
        case "quote": return { id: "uncertain", credits: null, adjusted: [], expiresAt: new Date(Date.now() + 60_000).toISOString() };
        case "generate": throw new Error("provider_unavailable");
        case "job": return { id: "uncertain", status: "unknown", outputs: [] };
      }
    });
    mocks.defaultModel = "atlascloud:atlas-model";
    renderStudio();
    await open();
    await screen.findByLabelText("Prompt");
    edit("Prompt", "Generate an image");
    click("Estimate cost");
    await screen.findByText("Price unavailable. Generation may incur a charge.");
    fireEvent.click(screen.getByLabelText("I authorize generation with an unknown charge."));
    click("Confirm and generate");
    await screen.findByText(/Submission could not be verified/);
    click("Close");
    await open();
    click("Check job status");
    expect(actions("generate")).toHaveLength(1);
    expect(screen.getByLabelText("Provider")).toBeDisabled();
  });

  it("shows an accessible Arabic dialog with focus restored on close", async () => {
    mocks.lang = "ar";
    const view = renderStudio();
    const trigger = screen.getByRole("button", { name: "استوديو صور المنتج" });
    await open("استوديو صور المنتج");
    const dialog = await screen.findByRole("dialog", { name: "استوديو صور المنتج" });
    expect(dialog).toHaveAttribute("dir", "rtl");
    expect(dialog).toHaveAccessibleDescription();
    fireEvent.keyDown(view.baseElement, { key: "Escape" });
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("previews a generated image in a nested dialog and returns focus to its eye button", async () => {
    renderStudio();
    await open();
    await generateResults();
    const eye = screen.getByRole("button", { name: "Preview image 1" });
    fireEvent.click(eye);
    const preview = screen.getByRole("dialog", { name: "Generated image 1" });
    const image = within(preview).getByRole("img", { name: "Generated image 1" });
    expect(image).toHaveAttribute("src", resultImage);
    expect(image).toHaveAttribute("referrerpolicy", "no-referrer");
    expect(within(preview).getByRole("button", { name: "Close preview" })).toHaveFocus();
    fireEvent.error(image);
    expect(within(preview).getByRole("alert")).toHaveTextContent("The image could not be loaded.");
    expect(within(preview).queryByRole("img", { name: "Generated image 1" })).toBeNull();
    // Closing through the button (not onOpenChange) must still clear the failure state.
    fireEvent.click(within(preview).getByRole("button", { name: "Close preview" }));
    expect(screen.queryByRole("dialog", { name: "Generated image 1" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Product image studio" })).toBeVisible();
    await waitFor(() => expect(eye).toHaveFocus());
    fireEvent.click(eye);
    const reopened = screen.getByRole("dialog", { name: "Generated image 1" });
    expect(within(reopened).getByRole("img", { name: "Generated image 1" })).toBeVisible();
    expect(within(reopened).queryByRole("alert")).toBeNull();
    fireEvent.keyDown(reopened, { key: "Escape" });
    await waitFor(() => expect(eye).toHaveFocus());
    expect(onImport).not.toHaveBeenCalled();
    expect(mocks.download).not.toHaveBeenCalled();
    expect(actions("generate")).toHaveLength(1);
  });

  it("rejects one output, keeps sibling download indices, and moves focus to the next result", async () => {
    renderStudio();
    await open();
    await generateResults();
    click("Reject image 1");
    expect(screen.queryByRole("img", { name: "Generated image 1" })).toBeNull();
    expect(screen.getByRole("img", { name: "Generated image 2" })).toBeVisible();
    await waitFor(() => expect(screen.getByRole("button", { name: "Preview image 2" })).toHaveFocus());
    click("Add image 2 to gallery");
    await waitFor(() => expect(mocks.download).toHaveBeenCalledWith("higgsfield", "quote-1", 1));
    await waitFor(() => expect(onImport).toHaveBeenCalledWith(newImage));
    expect(screen.queryByLabelText("Prompt")).toBeNull();
    expect(actions("generate")).toHaveLength(1);
  });

  it("resets to a clean form in the same dialog and clears stored state after rejecting the last output", async () => {
    const original = mocks.api.getMockImplementation();
    mocks.api.mockImplementation(async (provider, body: Action) =>
      body.action === "generate" || body.action === "job"
        ? { id: "quote-1", status: "succeeded", outputs: [resultImage] }
        : original(provider, body));
    renderStudio();
    await open();
    await generateResults();
    click("Reject image 1");
    const prompt = await screen.findByLabelText("Prompt");
    expect(prompt).toHaveValue("");
    await waitFor(() => expect(prompt).toHaveFocus());
    expect(screen.getByLabelText("Image model")).toHaveValue("model-a");
    expect(screen.getByLabelText("Provider")).toHaveValue("higgsfield");
    expect(screen.getByLabelText("Provider")).toBeEnabled();
    expect(screen.queryByText("Estimated cost: 3 credits.")).toBeNull();
    expect(screen.queryByLabelText(/I authorize spending/)).toBeNull();
    expect(sessionStorage.getItem(higgsfieldJobStorageKey(mocks.user, product.id, "curemed-product-image-job-higgsfield"))).toBeNull();
    expect(screen.getByRole("dialog", { name: "Product image studio" })).toBeVisible();
    expect(actions("generate")).toHaveLength(1);
  });

  it("blocks imports and rejections while an import is pending", async () => {
    let finishDownload: (file: File) => void;
    mocks.download.mockImplementation(() => new Promise<File>((resolve) => { finishDownload = resolve; }));
    renderStudio();
    await open();
    await generateResults();
    click("Add image 1 to gallery");
    await waitFor(() => expect(mocks.download).toHaveBeenCalledOnce());
    expect(screen.getByRole("button", { name: "Add image 1 to gallery" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reject image 1" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Reject image 2" })).toBeDisabled();
    click("Add image 1 to gallery");
    expect(mocks.download).toHaveBeenCalledOnce();
    await act(async () => finishDownload(new File(["image"], "result.png", { type: "image/png" })));
    expect(await screen.findByText("Image added to the gallery draft. Save the product to publish the change.")).toBeVisible();
    expect(onImport).toHaveBeenCalledTimes(1);
    expect(onImport).toHaveBeenCalledWith(newImage);
    expect(actions("generate")).toHaveLength(1);
  });

  it("keeps an imported tile visible without an X while a rejected sibling leaves the indices intact", async () => {
    const original = mocks.api.getMockImplementation();
    const tripleJob = { id: "quote-1", status: "succeeded" as const, outputs: [resultImage, mainImage, galleryImage] };
    mocks.api.mockImplementation(async (provider, body: Action) =>
      body.action === "generate" || body.action === "job" ? tripleJob : original(provider, body));
    renderStudio();
    await open();
    await generateResults();
    click("Add image 1 to gallery");
    await waitFor(() => expect(onImport).toHaveBeenCalledWith(newImage));
    expect(screen.getByText("Added to gallery")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Reject image 1" })).toBeNull();
    click("Reject image 2");
    expect(screen.queryByRole("img", { name: "Generated image 2" })).toBeNull();
    expect(screen.getByRole("img", { name: "Generated image 1" })).toBeVisible();
    expect(screen.getByText("Added to gallery")).toBeVisible();
    expect(screen.getByRole("img", { name: "Generated image 3" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Add image 3 to gallery" })).toBeVisible();
    await waitFor(() => expect(screen.getByRole("button", { name: "Preview image 3" })).toHaveFocus());
    expect(mocks.download).toHaveBeenCalledWith("higgsfield", "quote-1", 0);
    expect(screen.queryByLabelText("Prompt")).toBeNull();
    expect(actions("generate")).toHaveLength(1);
  });

  it("re-focuses the middle tile when a second rejection resolves to the same target", async () => {
    const original = mocks.api.getMockImplementation();
    const tripleJob = { id: "quote-1", status: "succeeded" as const, outputs: [resultImage, mainImage, galleryImage] };
    mocks.api.mockImplementation(async (provider, body: Action) =>
      body.action === "generate" || body.action === "job" ? tripleJob : original(provider, body));
    renderStudio();
    await open();
    await generateResults();
    click("Reject image 1");
    await waitFor(() => expect(screen.getByRole("button", { name: "Preview image 2" })).toHaveFocus());
    const rejectThird = screen.getByRole("button", { name: "Reject image 3" });
    act(() => rejectThird.focus());
    expect(rejectThird).toHaveFocus();
    fireEvent.click(rejectThird);
    expect(screen.queryByRole("img", { name: "Generated image 3" })).toBeNull();
    await waitFor(() => expect(screen.getByRole("button", { name: "Preview image 2" })).toHaveFocus());
    expect(screen.getByRole("img", { name: "Generated image 2" })).toBeVisible();
    expect(screen.queryByLabelText("Prompt")).toBeNull();
    expect(actions("generate")).toHaveLength(1);
  });

  it("keeps the user's focus when the clean form arrives after they moved on", async () => {
    sessionStorage.setItem(higgsfieldJobStorageKey(mocks.user, product.id, "curemed-product-image-job-higgsfield"), "recovered-job");
    let modelRequested = false;
    let releaseModel: (value: Model) => void = () => {};
    const original = mocks.api.getMockImplementation();
    mocks.api.mockImplementation(async (provider, body: Action) => {
      if (body.action === "job") return { id: "recovered-job", status: "succeeded", outputs: [resultImage] };
      if (body.action === "model") {
        modelRequested = true;
        return new Promise<Model>((resolve) => { releaseModel = resolve; });
      }
      return original(provider, body);
    });
    renderStudio();
    await open();
    await screen.findByRole("button", { name: "Reject image 1" });
    click("Reject image 1");
    await waitFor(() => expect(modelRequested).toBe(true));
    const provider = screen.getByLabelText("Provider");
    act(() => provider.focus());
    await act(async () => releaseModel(model));
    const prompt = await screen.findByLabelText("Prompt");
    expect(prompt).toBeEnabled();
    await waitFor(() => expect(provider).toHaveFocus());
    expect(prompt).not.toHaveFocus();
    expect(actions("generate")).toHaveLength(0);
  });

  it("resets after the last unimported tile is rejected and leaves the imported draft untouched", async () => {
    const original = mocks.api.getMockImplementation();
    const doubleJob = { id: "quote-1", status: "succeeded" as const, outputs: [resultImage, mainImage] };
    mocks.api.mockImplementation(async (provider, body: Action) =>
      body.action === "generate" || body.action === "job" ? doubleJob : original(provider, body));
    renderStudio();
    await open();
    await generateResults();
    click("Add image 1 to gallery");
    await waitFor(() => expect(onImport).toHaveBeenCalledWith(newImage));
    expect(screen.getByText("Added to gallery")).toBeVisible();
    click("Reject image 2");
    const prompt = await screen.findByLabelText("Prompt");
    await waitFor(() => expect(prompt).toHaveFocus());
    expect(onImport).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(higgsfieldJobStorageKey(mocks.user, product.id, "curemed-product-image-job-higgsfield"))).toBeNull();
    expect(actions("generate")).toHaveLength(1);
    // The clean form still works: a fresh estimate needs the same consent flow again.
    await fillReferences();
    fireEvent.click(screen.getByLabelText(/I agree to this transfer/));
    click("Estimate cost");
    await screen.findByText("Estimated cost: 3 credits.");
    expect(actions("quote")).toHaveLength(2);
  });

  it("focuses the prompt after rejecting the last output of a recovered job once the model loads", async () => {
    sessionStorage.setItem(higgsfieldJobStorageKey(mocks.user, product.id, "curemed-product-image-job-higgsfield"), "recovered-job");
    let modelRequested = false;
    let releaseModel: (value: Model) => void = () => {};
    const original = mocks.api.getMockImplementation();
    mocks.api.mockImplementation(async (provider, body: Action) => {
      if (body.action === "job") return { id: "recovered-job", status: "succeeded", outputs: [resultImage] };
      if (body.action === "model") {
        modelRequested = true;
        return new Promise<Model>((resolve) => { releaseModel = resolve; });
      }
      return original(provider, body);
    });
    renderStudio();
    await open();
    await screen.findByRole("button", { name: "Reject image 1" });
    click("Reject image 1");
    await waitFor(() => expect(modelRequested).toBe(true));
    expect(screen.queryByLabelText("Prompt")).toBeNull();
    await act(async () => releaseModel(model));
    const prompt = await screen.findByLabelText("Prompt");
    expect(prompt).toBeEnabled();
    await waitFor(() => expect(prompt).toHaveFocus());
    expect(screen.getByLabelText("Image model")).toHaveValue("model-a");
    expect(sessionStorage.getItem(higgsfieldJobStorageKey(mocks.user, product.id, "curemed-product-image-job-higgsfield"))).toBeNull();
    expect(actions("generate")).toHaveLength(0);
  });

  it("shows the progress bar again when an unconfirmed job turns out to be running", async () => {
    const original = mocks.api.getMockImplementation();
    mocks.api.mockImplementation(async (provider, body: Action) => {
      if (body.action === "generate") throw new Error("provider_unavailable");
      if (body.action === "job") return { id: "quote-1", status: "running", outputs: [] };
      return original(provider, body);
    });
    mocks.defaultModel = "atlascloud:atlas-model";
    renderStudio();
    await open();
    await screen.findByLabelText("Prompt");
    edit("Prompt", "Generate an image");
    click("Estimate cost");
    await screen.findByText("Price unavailable. Generation may incur a charge.");
    fireEvent.click(screen.getByLabelText("I authorize generation with an unknown charge."));
    click("Confirm and generate");
    expect(await screen.findByText("Generating your images…")).toBeVisible();
    expect(screen.getByRole("progressbar")).toBeVisible();
    expect(screen.getByText(/Elapsed:/)).toBeVisible();
    expect(actions("generate")).toHaveLength(1);
  });

  it("derives reference support from the model descriptor and explains text-only models on switch", async () => {
    const original = mocks.api.getMockImplementation();
    mocks.api.mockImplementation(async (provider, body: Action) => {
      if (body.action === "models") return {
        items: [{ id: "soul_cast", name: "Soul Cast" }, { id: "soul_location", name: "Soul Location" }], next: null,
      };
      if (body.action === "model") {
        if (body.model === "soul_cast") return {
          id: "soul_cast", name: "Soul Cast", fields: [],
          referenceRoles: [{ role: "image", required: true, min: 1, max: 3 }],
        };
        return { id: "soul_location", name: "Soul Location", fields: [], referenceRoles: [] };
      }
      return original(provider, body);
    });
    mocks.defaultModel = "soul_cast";
    renderStudio();
    await open();
    await screen.findByLabelText("Prompt");
    expect(screen.getByText(
      "Generated images may not preserve reference details exactly. Review results before use.",
    )).toBeVisible();
    edit("Prompt", "Soul scene");
    edit("Reference role", "image");
    fireEvent.click(screen.getByLabelText("Saved image 1"));
    edit("Image model", "soul_location");
    expect(await screen.findByText(
      "This model generates images from the prompt text only. It does not accept saved product images.",
    )).toBeVisible();
    expect(screen.queryByLabelText("Reference role")).toBeNull();
    expect(screen.queryByLabelText(/Saved image/)).toBeNull();
    expect(screen.queryByLabelText(/I agree to this transfer/)).toBeNull();
    expect(actions("generate")).toHaveLength(0);
  });

  it.each([
    { id: "needs-unsupported-media", roles: [], unsupported: true as const },
    { id: "unusable-required", roles: [{ role: "image", required: true, min: 1.5, max: 3 }], unsupported: undefined },
  ])("blocks $id with a localized model-change alert", async ({ id, roles, unsupported }) => {
    const original = mocks.api.getMockImplementation();
    mocks.api.mockImplementation(async (provider, body: Action) => {
      if (body.action === "models") return { items: [{ id, name: id }], next: null };
      if (body.action === "model") {
        return { id, name: id, fields: [], referenceRoles: roles, ...(unsupported ? { unsupportedReference: unsupported } : {}) };
      }
      return original(provider, body);
    });
    mocks.defaultModel = id;
    renderStudio();
    await open();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This model requires unsupported reference media. Choose another model.");
    expect(screen.queryByLabelText("Prompt")).toBeNull();
    expect(screen.queryByLabelText("Reference role")).toBeNull();
    expect(actions("generate")).toHaveLength(0);
  });

  it("shows an indeterminate progress bar with elapsed seconds and cleans up when the job finishes", async () => {
    const original = mocks.api.getMockImplementation();
    let jobCalls = 0;
    let releaseGenerate: (value: { id: string; status: "running"; outputs: string[] }) => void = () => {};
    mocks.api.mockImplementation(async (provider, body: Action) => {
      if (body.action === "generate") return new Promise((resolve) => { releaseGenerate = resolve; });
      if (body.action === "job") {
        return ++jobCalls <= 2 ? { id: "quote-1", status: "running", outputs: [] } : original(provider, body);
      }
      return original(provider, body);
    });
    renderStudio();
    await open();
    await fillReferences();
    fireEvent.click(screen.getByLabelText(/I agree to this transfer/));
    click("Estimate cost");
    await screen.findByText("Estimated cost: 3 credits.");
    fireEvent.click(screen.getByLabelText("I authorize spending 3 credits."));
    click("Confirm and generate");
    expect(await screen.findByText("Submitting your request…")).toBeVisible();
    expect(screen.getByRole("progressbar")).toBeVisible();
    expect(screen.getByRole("progressbar")).not.toHaveAttribute("aria-valuenow");
    expect(screen.getByText("Elapsed: 0s.")).toBeVisible();
    await act(async () => releaseGenerate({ id: "quote-1", status: "running", outputs: [] }));
    expect(await screen.findByText("Generating your images…")).toBeVisible();
    click("Close");
    vi.useFakeTimers({ now: Date.now() });
    try {
      fireEvent.click(screen.getByRole("button", { name: "Product image studio" }));
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(screen.getByText("Time since resuming: 0s.")).toBeVisible();
      // The job poll interval is scheduled while the status is running.
      const timersWhilePolling = vi.getTimerCount();
      act(() => { vi.advanceTimersByTime(2100); });
      expect(screen.getByText("Time since resuming: 2s.")).toBeVisible();
      await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
      // The extra tick flushes react-query's setTimeout(0) notification for the final poll.
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(screen.queryByRole("progressbar")).toBeNull();
      expect(screen.queryByText(/Time since resuming/)).toBeNull();
      // Both the elapsed ticker and the original job poll interval were cleared on the terminal status.
      expect(vi.getTimerCount()).toBeLessThanOrEqual(timersWhilePolling - 2);
      // One in-flight poll may still land after the terminal status; time passing must not poll again.
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      expect(actions("job")).toHaveLength(3);
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      expect(actions("job")).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
    expect(await screen.findByRole("img", { name: "Generated image 1" })).toBeVisible();
    expect(screen.queryByText(/Elapsed:/)).toBeNull();
    expect(screen.queryByText(/Time since resuming/)).toBeNull();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(actions("generate")).toHaveLength(1);
  });

  it("labels preview and rejection in Arabic inside an RTL preview dialog", async () => {
    mocks.lang = "ar";
    renderStudio();
    await open("استوديو صور المنتج");
    await screen.findByLabelText("وصف الصورة");
    edit("وصف الصورة", "صورة المنتج");
    edit("دور الصور المرجعية", "image");
    fireEvent.click(screen.getByLabelText("الصورة المحفوظة 2"));
    fireEvent.click(screen.getByLabelText("الصورة المحفوظة 1"));
    fireEvent.click(screen.getByLabelText(/أوافق على النقل/));
    click("قدّر التكلفة");
    await screen.findByText("التكلفة المقدّرة: 3 رصيد.");
    fireEvent.click(screen.getByLabelText("أوافق على خصم 3 رصيد."));
    click("أكّد وولّد الصور");
    const eye = await screen.findByRole("button", { name: "معاينة الصورة 1" });
    expect(screen.getByRole("button", { name: "رفض الصورة 1" })).toBeVisible();
    fireEvent.click(eye);
    const preview = screen.getByRole("dialog", { name: "الصورة المولّدة 1" });
    expect(preview).toHaveAttribute("dir", "rtl");
    fireEvent.keyDown(preview, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "الصورة المولّدة 1" })).toBeNull();
    await waitFor(() => expect(eye).toHaveFocus());
    expect(onImport).not.toHaveBeenCalled();
  });
});
