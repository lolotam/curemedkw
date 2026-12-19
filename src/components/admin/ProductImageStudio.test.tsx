import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { higgsfieldJobStorageKey } from "@/hooks/useHiggsfieldJob";
import { productImageRunStorageKey } from "@/hooks/useProductImageBatch";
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
let quoteSequence = 0;

const runKey = (provider: "higgsfield" | "atlascloud") => productImageRunStorageKey(mocks.user!, product.id, provider);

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
  // Quote calls carry a third AbortSignal argument; assertions compare provider and body only.
  return mocks.api.mock.calls
    .filter(([, body]) => body.action === action)
    .map(([provider, body]) => [provider, body]);
}

function row(name: string) {
  return within(screen.getByRole("region", { name }));
}

async function fillReferences() {
  await screen.findByLabelText("Prompt");
  edit("Prompt", "A clean product photo");
  edit("Reference role", "image");
  fireEvent.click(screen.getByLabelText("Saved image 2"));
  fireEvent.click(screen.getByLabelText("Saved image 1"));
}

// The new draft flow prices live: consent gates the quote, and the total rides on Generate itself.
async function generateResults() {
  await fillReferences();
  fireEvent.click(screen.getByLabelText(/I agree to this transfer/));
  await screen.findByRole("button", { name: "Generate · 3 credits" });
  click("Generate · 3 credits");
  await screen.findByRole("img", { name: "Generated image 1" });
}

beforeEach(() => {
  sessionStorage.clear();
  vi.resetAllMocks();
  quoteSequence = 0;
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
      case "quote": return {
        id: `quote-${++quoteSequence}`, credits: provider === "atlascloud" ? null : 3, adjusted: [],
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      };
      case "generate": return job;
      case "generate_batch": {
        const items = (body as { items: { id: string; credits: number | null }[] }).items;
        return { results: items.map((item) => ({ id: item.id, outcome: "job", job: { ...job, id: item.id } })) };
      }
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
    expect(actions("connection")).toEqual([["atlascloud", { action: "connection" }]]);
    click("Retry checking connection");
    expect(await screen.findByLabelText("Prompt")).toBeVisible();
    expect(actions("connection")).toHaveLength(2);
  });

  it("prices live on the generate control and sends only ordered saved references with permission", async () => {
    const parentSave = vi.fn((event) => event.preventDefault());
    renderStudio(<form onSubmit={parentSave}><ProductImageStudio product={product} upload={upload} onImport={onImport} /></form>);
    await open();
    await fillReferences();
    expect(screen.getByLabelText("Image model")).toHaveValue("model-a");
    expect(screen.queryByLabelText("Saved image 3")).toBeNull();
    expect(screen.getByRole("button", { name: "Allow image transfer" })).toBeDisabled();
    expect(actions("quote")).toHaveLength(0);
    fireEvent.click(screen.getByLabelText(/I agree to this transfer/));
    expect(await screen.findByRole("button", { name: "Generate · 3 credits" })).toBeEnabled();
    expect(actions("quote")).toEqual([["higgsfield", {
      action: "quote", model: "model-a", prompt: "A clean product photo", settings: { aspect_ratio: "1:1" },
      productId: product.id, role: "image", references: [mainImage, galleryImage],
    }]]);
    expect(parentSave).not.toHaveBeenCalled();
    click("Generate · 3 credits");
    expect(await screen.findByRole("img", { name: "Generated image 1" })).toHaveAttribute("src", resultImage);
    expect(actions("generate_batch")).toEqual([["higgsfield", {
      action: "generate_batch", items: [{ id: "quote-1", credits: 3 }],
    }]]);
    expect(screen.getByLabelText("Provider")).toBeDisabled();
  });

  it("revokes transfer approval and stale pricing when the saved image order changes", async () => {
    const { rerender } = renderStudio();
    await open();
    await fillReferences();
    fireEvent.click(screen.getByLabelText(/I agree to this transfer/));
    await screen.findByRole("button", { name: "Generate · 3 credits" });
    const reordered = { ...product, mainImage: galleryImage, gallery: [mainImage] };
    rerender(<ProductImageStudio product={reordered} upload={upload} onImport={onImport} />);
    expect(screen.getByRole("button", { name: "Allow image transfer" })).toBeDisabled();
    rerender(<ProductImageStudio product={product} upload={upload} onImport={onImport} />);
    expect(screen.getByLabelText(/I agree to this transfer/)).not.toBeChecked();
    expect(actions("quote")).toHaveLength(1);
    expect(actions("generate_batch")).toHaveLength(0);
  });

  it.each(["download", "upload"])("finishes a batch import after closing during %s", async (stage) => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    if (stage === "download") mocks.download.mockImplementationOnce(async () => {
      await pending;
      return new File(["data"], "demo.png");
    });
    else upload.mockImplementationOnce(async () => { await pending; return newImage; });
    renderStudio();
    await open();
    await generateResults();
    expect(actions("job")).toHaveLength(0);
    click("Add image 1 to gallery");
    await waitFor(() => expect(stage === "download" ? mocks.download : upload).toHaveBeenCalledOnce());
    expect(screen.getByText("1 of 1 complete")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Start a new request" })).toBeNull();
    click("Close");
    await act(async () => { release(); });
    await waitFor(() => expect(onImport).toHaveBeenCalledWith(newImage));
    await open();
    expect(await screen.findByText("Added to gallery")).toBeVisible();
    expect(onImport).toHaveBeenCalledOnce();
    expect(upload).toHaveBeenCalledOnce();
  });

  it.each([3, 50.01])("rechecks the clock before activating a %s credit offer", async (credits) => {
    const original = mocks.api.getMockImplementation();
    const now = Date.now();
    mocks.api.mockImplementation(async (provider, body: Action) => body.action === "quote"
      ? { id: `q-${++quoteSequence}`, credits, adjusted: [], expiresAt: new Date(Date.now() + 60000).toISOString() }
      : original(provider, body));
    renderStudio();
    await open();
    await fillReferences();
    fireEvent.click(screen.getByLabelText(/I agree to this transfer/));
    const button = await screen.findByRole("button", { name: `Generate · ${credits} credits` });
    const clock = vi.spyOn(Date, "now").mockReturnValue(now + 59000);
    try {
      fireEvent.click(button);
      expect(screen.queryByRole("dialog", { name: "Confirm generation" })).toBeNull();
      await waitFor(() => expect(actions("quote")).toHaveLength(2));
      expect(actions("generate_batch")).toHaveLength(0);
    } finally {
      clock.mockRestore();
    }
  });

  it("invalidates a 50.01 credit confirmation when transfer consent changes", async () => {
    const original = mocks.api.getMockImplementation();
    mocks.api.mockImplementation(async (provider, body: Action) => body.action === "quote"
      ? { id: `q-${++quoteSequence}`, credits: 50.01, adjusted: [], expiresAt: new Date(Date.now() + 60000).toISOString() }
      : original(provider, body));
    const { rerender } = renderStudio();
    await open();
    await fillReferences();
    fireEvent.click(screen.getByLabelText(/I agree to this transfer/));
    fireEvent.click(await screen.findByRole("button", { name: "Generate · 50.01 credits" }));
    expect(screen.getByRole("dialog", { name: "Confirm generation" })).toBeVisible();
    const reordered = { ...product, mainImage: galleryImage, gallery: [mainImage] };
    rerender(<ProductImageStudio product={reordered} upload={upload} onImport={onImport} />);
    expect(screen.queryByRole("dialog", { name: "Confirm generation" })).toBeNull();
    expect(screen.getByLabelText(/I agree to this transfer/)).not.toBeChecked();
    fireEvent.click(screen.getByLabelText(/I agree to this transfer/));
    fireEvent.click(await screen.findByRole("button", { name: "Generate · 50.01 credits" }));
    expect(screen.getByRole("dialog", { name: "Confirm generation" })).toBeVisible();
    expect(actions("generate_batch")).toHaveLength(0);
  });

  it("refreshes stale Atlas prices and clears the RTL confirmation when the studio closes", async () => {
    mocks.lang = "ar";
    mocks.defaultModel = "atlascloud:atlas-model";
    renderStudio();
    await open("استوديو صور المنتج");
    await screen.findByLabelText("وصف الصورة");
    edit("وصف الصورة", "صورة المنتج");
    click("إضافة وصف");
    edit("الوصف 2", "منتج آخر");
    const main = screen.getByRole("dialog", { name: "استوديو صور المنتج" });
    const close = within(main).getByRole("button", { name: "إغلاق" });
    const generate = await screen.findByRole("button", { name: "توليد · السعر غير معروف" });
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 57000);
    try {
      fireEvent.click(generate);
      expect(screen.queryByRole("dialog", { name: "تأكيد التوليد" })).toBeNull();
      await waitFor(() => expect(actions("quote")).toHaveLength(4));
      fireEvent.click(await screen.findByRole("button", { name: "توليد · السعر غير معروف" }));
      expect(screen.getByRole("dialog", { name: "تأكيد التوليد" })).toHaveAttribute("dir", "rtl");
      fireEvent.click(close);
    } finally {
      clock.mockRestore();
    }
    await open("استوديو صور المنتج");
    expect(screen.queryByRole("dialog", { name: "تأكيد التوليد" })).toBeNull();
    expect(actions("generate_batch")).toHaveLength(0);
  });

  it("submits eight identical prompts with eight distinct IDs and no manual estimate controls", async () => {
    renderStudio();
    await open();
    await fillReferences();
    for (let i = 2; i <= 8; i++) {
      click("Add prompt");
      edit(`Prompt ${i}`, "A clean product photo");
    }
    expect(screen.queryByRole("button", { name: /Estimate cost/ })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: /approve|spend/i })).toBeNull();
    fireEvent.click(screen.getByLabelText(/I agree to this transfer/));
    fireEvent.click(await screen.findByRole("button", { name: "Generate · 24 credits" }));
    await screen.findByText("8 of 8 complete");
    expect(actions("generate_batch")).toEqual([["higgsfield", {
      action: "generate_batch", items: Array.from({ length: 8 }, (_, i) => ({ id: `quote-${i + 1}`, credits: 3 })),
    }]]);
    expect(actions("job")).toHaveLength(0);
  });

  it.each(["null", "duplicate"])("blocks a %s Higgsfield price response", async (kind) => {
    const original = mocks.api.getMockImplementation();
    mocks.api.mockImplementation(async (provider, body: Action) => body.action === "quote"
      ? { id: "same", credits: kind === "null" ? null : 3, adjusted: [], expiresAt: new Date(Date.now() + 60000).toISOString() }
      : original(provider, body));
    renderStudio();
    await open();
    await fillReferences();
    if (kind === "duplicate") {
      click("Add prompt");
      edit("Prompt 2", "another");
    }
    fireEvent.click(screen.getByLabelText(/I agree to this transfer/));
    expect(await screen.findByRole("button", { name: "Price unavailable" })).toBeDisabled();
    expect(actions("generate_batch")).toHaveLength(0);
  });

  it("warns on failed manifest storage and keeps results in memory", async () => {
    renderStudio();
    await open();
    const storage = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await generateResults();
      expect(screen.getByText(/Keep this page open/)).toBeVisible();
      expect(actions("generate_batch")).toHaveLength(1);
    } finally {
      storage.mockRestore();
      warning.mockRestore();
    }
  });

  it("keeps a confirmed running job active on a transient status error", async () => {
    const original = mocks.api.getMockImplementation();
    let attempts = 0;
    mocks.api.mockImplementation(async (provider, body: Action) => {
      if (body.action === "generate_batch") return { results: [{
        id: "quote-1", outcome: "job", job: { ...job, status: "running", outputs: [] },
      }] };
      if (body.action === "job" && !attempts++) throw new Error("provider_unavailable");
      return original(provider, body);
    });
    renderStudio();
    await open();
    await fillReferences();
    fireEvent.click(screen.getByLabelText(/I agree to this transfer/));
    fireEvent.click(await screen.findByRole("button", { name: "Generate · 3 credits" }));
    expect(await screen.findByText("Could not check this job.")).toBeVisible();
    expect(screen.getByText("Generating your images…")).toBeVisible();
    expect(screen.queryByText(/Submission could not be verified/)).toBeNull();
    expect(screen.queryByText("Dismiss results and start over")).toBeNull();
    click("Check job status");
    expect(await screen.findByText("1 of 1 complete")).toBeVisible();
    expect(actions("generate_batch")).toHaveLength(1);
  });

  it("checks an early missing job again and advances a submitting poll to a final receipt", async () => {
    const original = mocks.api.getMockImplementation();
    let finish!: (value: unknown) => void;
    let reads = 0;
    mocks.api.mockImplementation(async (provider, body: Action) => {
      if (body.action === "generate_batch") return new Promise((resolve) => { finish = resolve; });
      if (body.action === "job") {
        if (!reads++) throw new Error("job_not_found");
        return { id: "quote-1", status: "submitting", outputs: [] };
      }
      return original(provider, body);
    });
    renderStudio();
    await open();
    await fillReferences();
    fireEvent.click(screen.getByLabelText(/I agree to this transfer/));
    const button = await screen.findByRole("button", { name: "Generate · 3 credits" });
    vi.useFakeTimers({ now: Date.now() });
    try {
      fireEvent.click(button);
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      click("Close");
      await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
      click("Product image studio");
      await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
      expect(reads).toBe(1);
      expect(screen.queryByText(/Submission could not be verified/)).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(5100); });
      expect(reads).toBe(2);
      await act(async () => { finish({ results: [{ id: job.id, outcome: "job", job }] }); });
      await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
      expect(screen.getByText("1 of 1 complete")).toBeVisible();
      expect(reads).toBe(2);
      expect(actions("generate_batch")).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops an open confirmation when a refresh replaces the quote", async () => {
    const original = mocks.api.getMockImplementation();
    mocks.api.mockImplementation(async (provider, body: Action) => body.action === "quote"
      ? { id: `q-${++quoteSequence}`, credits: 50 + quoteSequence, adjusted: [], expiresAt: new Date(Date.now() + 60000).toISOString() }
      : original(provider, body));
    renderStudio();
    await open();
    await fillReferences();
    fireEvent.click(screen.getByLabelText(/I agree to this transfer/));
    fireEvent.click(await screen.findByRole("button", { name: "Generate · 51 credits" }));
    expect(screen.getByRole("dialog", { name: "Confirm generation" })).toBeVisible();
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 56000);
    try {
      fireEvent(document, new Event("visibilitychange"));
      expect(await screen.findByRole("button", { name: "Generate · 52 credits" })).toBeEnabled();
      expect(screen.queryByRole("dialog", { name: "Confirm generation" })).toBeNull();
      expect(actions("generate_batch")).toHaveLength(0);
    } finally {
      clock.mockRestore();
    }
  });

  it("prices each prompt after idle and reprices only the edited row", async () => {
    renderStudio();
    await open();
    await fillReferences();
    fireEvent.click(screen.getByLabelText(/I agree to this transfer/));
    click("Add prompt");
    edit("Prompt 2", "second");
    await waitFor(() => expect(actions("quote")).toHaveLength(2));
    expect(actions("quote").map(([, body]) => (body as { prompt: string }).prompt).sort()).toEqual(["A clean product photo", "second"]);
    const quoteCalls = actions("quote").length;
    edit("Prompt 1", "first!");
    await waitFor(() => expect(actions("quote")).toHaveLength(quoteCalls + 1));
    expect((actions("quote").at(-1)![1] as { prompt: string }).prompt).toBe("first!");
    // Every priced row received its own quote ID: no duplicate or dropped rows.
    const replies = await Promise.all(mocks.api.mock.calls.flatMap(([, body], index) =>
      body.action === "quote" ? [mocks.api.mock.results[index].value] : []));
    expect(replies).toHaveLength(3);
    expect(new Set(replies.map(({ id }) => id)).size).toBe(3);
    expect(actions("generate_batch")).toHaveLength(0);
  });

  it("does not substitute a missing model and reprices when shared selections change", async () => {
    mocks.defaultModel = "missing";
    renderStudio();
    await open();
    await screen.findByText("The configured model is unavailable. Choose a model.");
    expect(screen.getByLabelText("Image model")).toHaveValue("");
    edit("Image model", "model-a");
    await fillReferences();
    fireEvent.click(screen.getByLabelText(/I agree to this transfer/));
    await screen.findByRole("button", { name: "Generate · 3 credits" });
    expect(actions("quote")).toHaveLength(1);
    edit("aspect_ratio", "1");
    await waitFor(() => expect(actions("quote")).toHaveLength(2));
    expect((actions("quote")[1][1] as { settings: Record<string, string> }).settings).toEqual({ aspect_ratio: "4:3" });
    edit("Image model", "model-b");
    expect(await screen.findByLabelText("Prompt")).toHaveValue("");
    expect(screen.queryByLabelText("aspect_ratio")).toBeNull();
    expect(actions("generate_batch")).toHaveLength(0);
    expect(actions("quote")).toHaveLength(2);
  });

  it("shows an Atlas unknown-price warning and dispatches a single prompt without confirmation", async () => {
    renderStudio();
    await open();
    await screen.findByLabelText("Prompt");
    edit("Provider", "atlascloud");
    await screen.findByRole("option", { name: "Atlas model" });
    expect(screen.getByLabelText("Image model")).toHaveValue("");
    edit("Image model", "atlas-model");
    await screen.findByLabelText("Prompt");
    edit("Prompt", "Generate an image");
    expect(await screen.findByRole("button", { name: "Generate · price unknown" })).toBeEnabled();
    expect(screen.getByText("Atlas may charge for each prompt. The total is unknown.")).toBeVisible();
    expect(screen.queryByRole("dialog", { name: "Confirm generation" })).toBeNull();
    click("Generate · price unknown");
    expect(await screen.findByRole("img", { name: "Generated image 1" })).toBeVisible();
    expect(actions("generate_batch")).toEqual([["atlascloud", {
      action: "generate_batch", items: [{ id: "quote-1", credits: null }],
    }]]);
    // Batch runs write the run manifest, never the legacy single-job storage.
    expect(sessionStorage.getItem(higgsfieldJobStorageKey(mocks.user!, product.id, "curemed-product-image-job-atlascloud"))).toBeNull();
    const stored = JSON.parse(sessionStorage.getItem(runKey("atlascloud"))!);
    expect(stored.rows[0]).toMatchObject({ quoteId: "quote-1", state: "job" });
    expect(JSON.stringify(stored)).not.toContain("Generate an image");
  });

  it("uses Atlas Edit's image role and requires between one and ten saved references", async () => {
    mocks.defaultModel = "atlascloud:atlas-edit";
    const gallery = Array.from({ length: 11 }, (_, index) => `https://images.example.test/gallery-${index}.png`);
    renderStudio(<ProductImageStudio product={{ ...product, gallery }} upload={upload} onImport={onImport} />);
    await open();
    await screen.findByLabelText("Prompt");
    edit("Prompt", "Edit my product photo");
    edit("Reference role", "image");
    expect(screen.getByRole("button", { name: "Complete prompts" })).toBeDisabled();
    expect(screen.getByText("Selected 0. Choose 1–10 saved images.")).toBeVisible();
    for (let index = 10; index >= 1; index--) fireEvent.click(screen.getByLabelText(`Saved image ${index}`));
    expect(screen.getByLabelText("Saved image 11")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Allow image transfer" })).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/I agree to this transfer/));
    await waitFor(() => expect(actions("quote")).toHaveLength(1));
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
      expect(screen.getByRole("button", { name: "Complete prompts" })).toBeDisabled();
      expect(actions("quote")).toHaveLength(0);
      edit("output_format", "1");
    }
    expect(await screen.findByRole("button", { name: "Generate · 3 credits" })).toBeEnabled();
    expect((actions("quote")[0][1] as { settings: { output_format: string } }).settings.output_format)
      .toBe(rejectsSvg ? "png" : "svg");
  });

  it("validates Vectorize reference and batch counts before pricing", async () => {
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
    expect(screen.getByRole("button", { name: "Complete prompts" })).toBeDisabled();
    expect(actions("quote")).toHaveLength(0);

    fireEvent.click(screen.getByLabelText("Saved image 2"));
    fireEvent.click(screen.getByLabelText(/I agree to this transfer/));
    edit("batch_size", "1");
    expect(await screen.findByRole("button", { name: "Generate · 3 credits" })).toBeEnabled();
    expect(actions("quote")[0][1]).toMatchObject({
      references: [mainImage], settings: { operation: "vectorize", batch_size: 1 },
    });
    expect(actions("generate_batch")).toHaveLength(0);
  });

  it("localizes quote errors in Arabic and clears them on edits", async () => {
    mocks.lang = "ar";
    mocks.defaultModel = "atlascloud:atlas-model";
    renderStudio();
    await open("استوديو صور المنتج");
    await screen.findByLabelText("وصف الصورة");
    expect(screen.getByText("يولّد هذا النموذج الصور من نص الوصف فقط، ولا يقبل صور المنتج المحفوظة.")).toBeVisible();
    edit("وصف الصورة", "صورة المنتج");
    mocks.api.mockRejectedValueOnce(new Error("invalid_reference"));
    await waitFor(() => expect(actions("quote")).toHaveLength(1));
    expect(await screen.findByRole("alert")).toHaveTextContent("الصور المحددة غير مؤهلة الآن. راجع صور المنتج المحفوظة.");
    edit("وصف الصورة", "صورة واضحة للمنتج");
    await waitFor(() => expect(actions("quote")).toHaveLength(2));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(actions("generate_batch")).toHaveLength(0);
  });

  it("recovers the right provider and imports only selected outputs into current gallery state", async () => {
    sessionStorage.setItem(higgsfieldJobStorageKey(mocks.user!, product.id), "banner-job");
    sessionStorage.setItem(higgsfieldJobStorageKey(mocks.user!, "other-product", "curemed-product-image-job-higgsfield"), "other-job");
    sessionStorage.setItem(higgsfieldJobStorageKey(mocks.user!, product.id, "curemed-product-image-job-atlascloud"), "atlas-job");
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
    expect(actions("generate_batch")).toHaveLength(0);
  });

  it("discards a pending download when the editor moves to another product", async () => {
    sessionStorage.setItem(higgsfieldJobStorageKey(mocks.user!, product.id, "curemed-product-image-job-higgsfield"), "old-job");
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
        case "generate_batch": throw new Error("provider_unavailable");
        case "job": return { id: "uncertain", status: "unknown", outputs: [] };
      }
    });
    mocks.defaultModel = "atlascloud:atlas-model";
    renderStudio();
    await open();
    await screen.findByLabelText("Prompt");
    edit("Prompt", "Generate an image");
    await screen.findByRole("button", { name: "Generate · price unknown" });
    click("Generate · price unknown");
    await screen.findByText(/Submission could not be verified/);
    click("Close");
    await open();
    click("Check job status");
    expect(actions("generate_batch")).toHaveLength(1);
    expect(screen.getByLabelText("Provider")).toBeDisabled();
    expect(JSON.parse(sessionStorage.getItem(runKey("atlascloud"))!).rows[0].state).toBe("uncertain");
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
    expect(actions("generate_batch")).toHaveLength(1);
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
    expect(actions("generate_batch")).toHaveLength(1);
  });

  it("resets to a clean form after rejecting the last output of a finished run", async () => {
    const original = mocks.api.getMockImplementation();
    mocks.api.mockImplementation(async (provider, body: Action) =>
      body.action === "generate_batch"
        ? { results: (body as { items: { id: string }[] }).items.map((item) => ({
            id: item.id, outcome: "job", job: { id: item.id, status: "succeeded", outputs: [resultImage] },
          })) }
        : body.action === "job" ? { id: "quote-1", status: "succeeded", outputs: [resultImage] }
          : original(provider, body));
    renderStudio();
    await open();
    await generateResults();
    click("Reject image 1");
    expect(screen.getByText("All images from this prompt were rejected.")).toBeVisible();
    click("Start a new request");
    const prompt = await screen.findByLabelText("Prompt");
    expect(prompt).toHaveValue("");
    await waitFor(() => expect(prompt).toHaveFocus());
    expect(screen.getByLabelText("Image model")).toHaveValue("model-a");
    expect(screen.getByLabelText("Provider")).toHaveValue("higgsfield");
    expect(screen.getByLabelText("Provider")).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Generate · 3 credits" })).toBeNull();
    expect(screen.queryByLabelText(/I agree to this transfer/)).toBeNull();
    expect(sessionStorage.getItem(higgsfieldJobStorageKey(mocks.user!, product.id, "curemed-product-image-job-higgsfield"))).toBeNull();
    expect(sessionStorage.getItem(runKey("higgsfield"))).toBeNull();
    expect(screen.getByRole("dialog", { name: "Product image studio" })).toBeVisible();
    expect(actions("generate_batch")).toHaveLength(1);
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
    expect(actions("generate_batch")).toHaveLength(1);
  });

  it("keeps an imported tile visible without an X while a rejected sibling leaves the indices intact", async () => {
    const original = mocks.api.getMockImplementation();
    const tripleJob = { id: "quote-1", status: "succeeded" as const, outputs: [resultImage, mainImage, galleryImage] };
    mocks.api.mockImplementation(async (provider, body: Action) => {
      if (body.action === "job") return tripleJob;
      if (body.action === "generate_batch") {
        return { results: (body as { items: { id: string }[] }).items.map((item) => ({ id: item.id, outcome: "job", job: tripleJob })) };
      }
      return original(provider, body);
    });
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
    expect(actions("generate_batch")).toHaveLength(1);
  });

  it("re-focuses the middle tile when a second rejection resolves to the same target", async () => {
    const original = mocks.api.getMockImplementation();
    const tripleJob = { id: "quote-1", status: "succeeded" as const, outputs: [resultImage, mainImage, galleryImage] };
    mocks.api.mockImplementation(async (provider, body: Action) => {
      if (body.action === "job") return tripleJob;
      if (body.action === "generate_batch") {
        return { results: (body as { items: { id: string }[] }).items.map((item) => ({ id: item.id, outcome: "job", job: tripleJob })) };
      }
      return original(provider, body);
    });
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
    expect(actions("generate_batch")).toHaveLength(1);
  });

  it("keeps the user's focus when the clean form arrives after they moved on", async () => {
    sessionStorage.setItem(higgsfieldJobStorageKey(mocks.user!, product.id, "curemed-product-image-job-higgsfield"), "recovered-job");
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
    expect(actions("generate_batch")).toHaveLength(0);
  });

  it("resets after the last unimported tile is rejected and leaves the imported draft untouched", async () => {
    renderStudio();
    await open();
    await generateResults();
    click("Add image 1 to gallery");
    await waitFor(() => expect(onImport).toHaveBeenCalledWith(newImage));
    expect(screen.getByText("Added to gallery")).toBeVisible();
    click("Reject image 2");
    click("Start a new request");
    const prompt = await screen.findByLabelText("Prompt");
    await waitFor(() => expect(prompt).toHaveFocus());
    expect(onImport).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem(higgsfieldJobStorageKey(mocks.user!, product.id, "curemed-product-image-job-higgsfield"))).toBeNull();
    expect(actions("generate_batch")).toHaveLength(1);
    // The clean form still works: a fresh quote needs the same consent flow again.
    await fillReferences();
    fireEvent.click(screen.getByLabelText(/I agree to this transfer/));
    await screen.findByRole("button", { name: "Generate · 3 credits" });
    expect(actions("quote")).toHaveLength(2);
  });

  it("focuses the prompt after rejecting the last output of a recovered job once the model loads", async () => {
    sessionStorage.setItem(higgsfieldJobStorageKey(mocks.user!, product.id, "curemed-product-image-job-higgsfield"), "recovered-job");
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
    expect(sessionStorage.getItem(higgsfieldJobStorageKey(mocks.user!, product.id, "curemed-product-image-job-higgsfield"))).toBeNull();
    expect(actions("generate_batch")).toHaveLength(0);
  });

  it("shows the progress bar again when an unconfirmed job turns out to be running", async () => {
    const original = mocks.api.getMockImplementation();
    mocks.api.mockImplementation(async (provider, body: Action) => {
      if (body.action === "generate_batch") {
        return { results: (body as { items: { id: string }[] }).items.map((item) => ({
          id: item.id, outcome: "job", job: { id: item.id, status: "running", outputs: [] },
        })) };
      }
      if (body.action === "job") return { id: "quote-1", status: "running", outputs: [] };
      return original(provider, body);
    });
    mocks.defaultModel = "atlascloud:atlas-model";
    renderStudio();
    await open();
    await screen.findByLabelText("Prompt");
    edit("Prompt", "Generate an image");
    await screen.findByRole("button", { name: "Generate · price unknown" });
    click("Generate · price unknown");
    expect(await screen.findByText("Generating your images…")).toBeVisible();
    expect(screen.getByRole("progressbar")).toBeVisible();
    expect(screen.getByText(/Elapsed:/)).toBeVisible();
    expect(actions("generate_batch")).toHaveLength(1);
  });

  it("shows an indeterminate progress bar with elapsed seconds and cleans up when the job finishes", async () => {
    const original = mocks.api.getMockImplementation();
    let jobCalls = 0;
    let releaseEnvelope: (value: unknown) => void = () => {};
    mocks.api.mockImplementation(async (provider, body: Action) => {
      if (body.action === "generate_batch") return new Promise((resolve) => { releaseEnvelope = resolve; });
      if (body.action === "job") {
        return ++jobCalls <= 2 ? { id: "quote-1", status: "running", outputs: [] } : original(provider, body);
      }
      return original(provider, body);
    });
    renderStudio();
    await open();
    await fillReferences();
    fireEvent.click(screen.getByLabelText(/I agree to this transfer/));
    await screen.findByRole("button", { name: "Generate · 3 credits" });
    click("Generate · 3 credits");
    expect(await screen.findByText("Submitting your request…")).toBeVisible();
    expect(screen.getByRole("progressbar")).toBeVisible();
    expect(screen.getByRole("progressbar")).not.toHaveAttribute("aria-valuenow");
    expect(screen.getByText(/Elapsed: \d+s\./)).toBeVisible();
    await act(async () => releaseEnvelope({
      results: [{ id: "quote-1", outcome: "job", job: { id: "quote-1", status: "running", outputs: [] } }],
    }));
    expect(await screen.findByText("Generating your images…")).toBeVisible();
    click("Close");
    vi.useFakeTimers({ now: Date.now() });
    try {
      fireEvent.click(screen.getByRole("button", { name: "Product image studio" }));
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(screen.getByText(/Elapsed: \d+s\./)).toBeVisible();
      // The job poll interval is scheduled while the status is running.
      const timersWhilePolling = vi.getTimerCount();
      act(() => { vi.advanceTimersByTime(2100); });
      expect(screen.getByText(/Elapsed: \d+s\./)).toBeVisible();
      await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
      // The extra tick flushes react-query's setTimeout(0) notification for the final poll.
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(screen.queryByRole("progressbar")).toBeNull();
      expect(screen.queryByText(/Elapsed:/)).toBeNull();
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
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(actions("generate_batch")).toHaveLength(1);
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
    expect(actions("generate_batch")).toHaveLength(0);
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
    expect(actions("generate_batch")).toHaveLength(0);
  });

  it("caps prompts at eight and keeps earlier rows stable when removing", async () => {
    renderStudio();
    await open();
    await screen.findByLabelText("Prompt");
    edit("Prompt", "one");
    for (let index = 2; index <= 8; index++) {
      click("Add prompt");
      edit(`Prompt ${index}`, `text-${index}`);
    }
    expect(screen.getByRole("button", { name: "Add prompt" })).toBeDisabled();
    expect(screen.getAllByLabelText(/^Prompt/)).toHaveLength(8);
    // Even a forged extra activation cannot exceed the cap: the updater enforces it.
    fireEvent.click(screen.getByRole("button", { name: "Add prompt" }));
    expect(screen.getAllByLabelText(/^Prompt/)).toHaveLength(8);
    click("Remove prompt 4");
    expect(screen.getAllByLabelText(/^Prompt/)).toHaveLength(7);
    expect(screen.getByLabelText("Prompt 1")).toHaveValue("one");
    expect(screen.getByLabelText("Prompt 2")).toHaveValue("text-2");
    expect(screen.getByLabelText("Prompt 3")).toHaveValue("text-3");
    expect(screen.getByRole("button", { name: "Add prompt" })).toBeEnabled();
    click("Add prompt");
    expect(screen.getAllByLabelText(/^Prompt/)).toHaveLength(8);
    expect(actions("generate_batch")).toHaveLength(0);
  });

  it("confirms batches above 50 credits and dispatches exactly the frozen offer once", async () => {
    const original = mocks.api.getMockImplementation();
    mocks.api.mockImplementation(async (provider, body: Action) => body.action === "quote"
      ? {
          id: `quote-${(body as { prompt: string }).prompt}`, credits: 40, adjusted: [],
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        }
      : original(provider, body));
    renderStudio();
    await open();
    await fillReferences();
    fireEvent.click(screen.getByLabelText(/I agree to this transfer/));
    click("Add prompt");
    edit("Prompt 2", "A second angle");
    expect(await screen.findByRole("button", { name: "Generate · 80 credits" })).toBeEnabled();
    click("Generate · 80 credits");
    const dialog = await screen.findByRole("dialog", { name: "Confirm generation" });
    expect(within(dialog).getByText("2 prompts")).toBeVisible();
    expect(within(dialog).getByText("Total: 80 credits.")).toBeVisible();
    // Cancel sends nothing.
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog", { name: "Confirm generation" })).toBeNull();
    expect(actions("generate_batch")).toHaveLength(0);
    // Confirming dispatches once with exactly the frozen quote IDs and credits; a synchronous second
    // activation of the same control cannot enqueue another envelope.
    click("Generate · 80 credits");
    const confirmDialog = await screen.findByRole("dialog", { name: "Confirm generation" });
    const confirmButton = within(confirmDialog).getByRole("button", { name: "Confirm and generate" });
    fireEvent.click(confirmButton);
    fireEvent.click(confirmButton);
    expect(await screen.findByRole("img", { name: "Generated image 1" })).toBeVisible();
    expect(actions("generate_batch")).toHaveLength(1);
    const envelope = actions("generate_batch")[0][1] as { items: { id: string; credits: number }[] };
    expect(envelope.items.map((item) => item.credits)).toEqual([40, 40]);
    expect(envelope.items.map((item) => item.id).sort()).toEqual(["quote-A clean product photo", "quote-A second angle"]);
  });

  it("dispatches a 50-credit batch directly without confirmation", async () => {
    const original = mocks.api.getMockImplementation();
    mocks.api.mockImplementation(async (provider, body: Action) => body.action === "quote"
      ? {
          id: `quote-${++quoteSequence}`, credits: 50, adjusted: [],
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        }
      : original(provider, body));
    renderStudio();
    await open();
    await fillReferences();
    fireEvent.click(screen.getByLabelText(/I agree to this transfer/));
    await screen.findByRole("button", { name: "Generate · 50 credits" });
    const generate = screen.getByRole("button", { name: "Generate · 50 credits" });
    fireEvent.click(generate);
    fireEvent.click(generate);
    expect(await screen.findByRole("img", { name: "Generated image 1" })).toBeVisible();
    expect(screen.queryByRole("dialog", { name: "Confirm generation" })).toBeNull();
    expect(actions("generate_batch")).toHaveLength(1);
    expect((actions("generate_batch")[0][1] as { items: { credits: number }[] }).items[0].credits).toBe(50);
  });

  it("confirms two unknown-price Atlas prompts while one only warns", async () => {
    renderStudio();
    await open();
    await screen.findByLabelText("Prompt");
    edit("Provider", "atlascloud");
    await screen.findByRole("option", { name: "Atlas model" });
    edit("Image model", "atlas-model");
    await screen.findByLabelText("Prompt");
    edit("Prompt", "First concept");
    click("Add prompt");
    edit("Prompt 2", "Second concept");
    expect(await screen.findByRole("button", { name: "Generate · price unknown" })).toBeEnabled();
    click("Generate · price unknown");
    const dialog = await screen.findByRole("dialog", { name: "Confirm generation" });
    expect(within(dialog).getByText(/Atlas may charge for each prompt/)).toBeVisible();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(actions("generate_batch")).toHaveLength(0);
    // Removing one prompt leaves a single unknown price: warning only, no confirmation.
    click("Remove prompt 2");
    expect(await screen.findByText("Atlas may charge for each prompt. The total is unknown.")).toBeVisible();
    expect(screen.queryByRole("dialog", { name: "Confirm generation" })).toBeNull();
    click("Generate · price unknown");
    expect(await screen.findByRole("img", { name: "Generated image 1" })).toBeVisible();
    expect(actions("generate_batch")).toHaveLength(1);
    expect((actions("generate_batch")[0][1] as { items: { credits: number | null }[] }).items[0].credits).toBeNull();
  });

  it("renders mixed batch outcomes independently and never polls a refused row", async () => {
    const original = mocks.api.getMockImplementation();
    mocks.api.mockImplementation(async (provider, body: Action) => {
      if (body.action === "generate_batch") {
        return { results: (body as { items: { id: string }[] }).items.map((item, index) => {
          if (index === 0) return { id: item.id, outcome: "job", job: { id: item.id, status: "succeeded", outputs: [resultImage] } };
          if (index === 1) return { id: item.id, outcome: "refused", code: "quote_expired" };
          return { id: item.id, outcome: "uncertain" };
        }) };
      }
      if (body.action === "job") {
        // Only known reserved jobs answer; job_not_found stays an unresolved uncertain row.
        return (body as { id: string }).id === "quote-1"
          ? { id: "quote-1", status: "succeeded", outputs: [resultImage] }
          : Promise.reject(new Error("job_not_found"));
      }
      return original(provider, body);
    });
    renderStudio();
    await open();
    await fillReferences();
    fireEvent.click(screen.getByLabelText(/I agree to this transfer/));
    click("Add prompt");
    edit("Prompt 2", "second");
    click("Add prompt");
    edit("Prompt 3", "third");
    await screen.findByRole("button", { name: "Generate · 9 credits" });
    click("Generate · 9 credits");
    const firstRow = await row("Prompt 1 result").findByRole("img", { name: "Generated image 1" });
    expect(firstRow).toHaveAttribute("src", resultImage);
    // The refused row maps to the localized refusal text with no status polling.
    expect(row("Prompt 2 result").getByText("The estimate expired. Request a new estimate.")).toBeVisible();
    expect(actions("job").every(([, body]) => (body as { id: string }).id !== "quote-2")).toBe(true);
    // The uncertain row stays unresolved until checked manually through its stored quote ID.
    expect(row("Prompt 3 result").getByText(/Submission could not be verified/)).toBeVisible();
    row("Prompt 3 result").getByRole("button", { name: "Check job status" });
    // Refused rows count as resolved for the completion tally.
    await waitFor(() => expect(screen.getByText("2 of 3 complete")).toBeVisible());
    expect(actions("generate_batch")).toHaveLength(1);
  });

  it("restores an interrupted run from the manifest without regenerating", async () => {
    sessionStorage.setItem(runKey("higgsfield"), JSON.stringify({
      version: 1,
      rows: [{ rowId: "row-1", quoteId: "kept-job", startedAt: Date.now() - 30_000, state: "job", jobId: "kept-job" }],
    }));
    const original = mocks.api.getMockImplementation();
    mocks.api.mockImplementation(async (provider, body: Action) => {
      if (body.action === "job") return { id: "kept-job", status: "running", outputs: [] };
      return original(provider, body);
    });
    renderStudio();
    await open();
    expect(await screen.findByText("Generating your images…")).toBeVisible();
    expect(screen.getByRole("progressbar")).toBeVisible();
    // Elapsed continues from the persisted start time rather than the resume.
    const elapsed = screen.getAllByText((content, element) =>
      element?.tagName === "P" && /^Elapsed: (?:2[5-9]|[3-9]\d)s\.$/.test(element.textContent ?? ""));
    expect(elapsed.length).toBeGreaterThan(0);
    expect(screen.getByText("0 of 1 complete")).toBeVisible();
    expect(actions("generate_batch")).toHaveLength(0);
    expect(actions("job")).toEqual([["higgsfield", { action: "job", id: "kept-job" }]]);
    expect(sessionStorage.getItem(runKey("higgsfield"))).not.toBeNull();
  });

  it("restores the provider from a stored run manifest before the saved default", async () => {
    sessionStorage.setItem(runKey("atlascloud"), JSON.stringify({
      version: 1,
      rows: [{ rowId: "row-1", quoteId: "atlas-kept", startedAt: Date.now() - 5_000, state: "uncertain" }],
    }));
    const original = mocks.api.getMockImplementation();
    mocks.api.mockImplementation(async (provider, body: Action) => {
      if (body.action === "job") throw new Error("job_not_found");
      return original(provider, body);
    });
    renderStudio();
    await open();
    expect(await screen.findByText(/Submission could not be verified/)).toBeVisible();
    expect(screen.getByLabelText("Provider")).toHaveValue("atlascloud");
    expect(actions("job")).toEqual([["atlascloud", { action: "job", id: "atlas-kept" }]]);
    expect(actions("generate_batch")).toHaveLength(0);
  });

  it("dismisses unresolved uncertain rows only through the possible-charge warning", async () => {
    const original = mocks.api.getMockImplementation();
    mocks.api.mockImplementation(async (provider, body: Action) => {
      if (body.action === "generate_batch") {
        return { results: (body as { items: { id: string }[] }).items.map((item, index) =>
          index === 0
            ? { id: item.id, outcome: "job", job: { id: item.id, status: "succeeded", outputs: [resultImage] } }
            : { id: item.id, outcome: "uncertain" }) };
      }
      if (body.action === "job") {
        return (body as { id: string }).id === "quote-1"
          ? { id: "quote-1", status: "succeeded", outputs: [resultImage] }
          : Promise.reject(new Error("job_not_found"));
      }
      return original(provider, body);
    });
    renderStudio();
    await open();
    await fillReferences();
    fireEvent.click(screen.getByLabelText(/I agree to this transfer/));
    click("Add prompt");
    edit("Prompt 2", "second");
    await screen.findByRole("button", { name: "Generate · 6 credits" });
    click("Generate · 6 credits");
    expect(await row("Prompt 1 result").findByRole("img", { name: "Generated image 1" })).toBeVisible();
    expect(row("Prompt 2 result").getByText(/Submission could not be verified/)).toBeVisible();
    expect(await screen.findByText("1 of 2 complete")).toBeVisible();
    // While a row is unresolved only the warned dismissal is offered.
    expect(await screen.findByRole("button", { name: "Dismiss results and start over" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "New draft with failed prompts" })).toBeNull();
    click("Dismiss results and start over");
    const dialog = await screen.findByRole("dialog", { name: "Dismiss unresolved requests?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog", { name: "Dismiss unresolved requests?" })).toBeNull();
    expect(sessionStorage.getItem(runKey("higgsfield"))).not.toBeNull();
    click("Dismiss results and start over");
    await screen.findByRole("dialog", { name: "Dismiss unresolved requests?" });
    click("Dismiss and start over");
    const prompt = await screen.findByLabelText("Prompt");
    expect(prompt).toHaveValue("");
    expect(sessionStorage.getItem(runKey("higgsfield"))).toBeNull();
    expect(actions("generate_batch")).toHaveLength(1);
  });

  it("offers a fresh draft copying only failed prompts and requires fresh quotes", async () => {
    const original = mocks.api.getMockImplementation();
    mocks.api.mockImplementation(async (provider, body: Action) => {
      if (body.action === "generate_batch") {
        return { results: (body as { items: { id: string }[] }).items.map((item, index) =>
          index === 0
            ? { id: item.id, outcome: "refused", code: "quote_expired" }
            : { id: item.id, outcome: "job", job: { id: item.id, status: "succeeded", outputs: [resultImage] } }) };
      }
      return original(provider, body);
    });
    renderStudio();
    await open();
    await fillReferences();
    fireEvent.click(screen.getByLabelText(/I agree to this transfer/));
    click("Add prompt");
    edit("Prompt 2", "good prompt");
    await screen.findByRole("button", { name: "Generate · 6 credits" });
    click("Generate · 6 credits");
    await waitFor(() => expect(actions("generate_batch")).toHaveLength(1));
    await waitFor(() => expect(row("Prompt 1 result").queryByText(/Submitting your request/)).toBeNull());
    expect(row("Prompt 1 result").getByText("The estimate expired. Request a new estimate.")).toBeVisible();
    await waitFor(() => expect(screen.getByText("2 of 2 complete")).toBeVisible());
    click("New draft with failed prompts");
    const prompt = await screen.findByLabelText("Prompt");
    expect(prompt).toHaveValue("A clean product photo");
    // Fresh quotes are required: a new price request fires for the copied row.
    await waitFor(() => expect(actions("quote")).toHaveLength(3));
    expect(actions("generate_batch")).toHaveLength(1);
    expect(screen.queryByRole("img", { name: "Generated image 1" })).toBeNull();
    expect(screen.getByRole("button", { name: "Generate · 3 credits" })).toBeEnabled();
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
    await screen.findByRole("button", { name: "توليد · 3 رصيد" });
    click("توليد · 3 رصيد");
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
