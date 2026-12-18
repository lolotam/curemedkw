import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { AuthProvider } from "@/lib/auth";
import { higgsfield, type Action, type Model } from "@/lib/higgsfieldLanding";
import { higgsfieldJobStorageKey } from "@/hooks/useHiggsfieldJob";
import { HiggsfieldBanner } from "./HiggsfieldBanner";
import { HiggsfieldConnection } from "./HiggsfieldConnection";

const sdk = vi.hoisted(() => ({
  invoke: vi.fn(), upload: vi.fn(), getSession: vi.fn(), onAuthStateChange: vi.fn(),
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    functions: { invoke: sdk.invoke },
    storage: { from: () => ({ upload: sdk.upload }) },
    auth: { getSession: sdk.getSession, onAuthStateChange: sdk.onAuthStateChange },
  }),
}));

const model: Model = {
  id: "second", name: "Second model",
  fields: [{ name: "quality", type: "number", min: 1, max: 5, default: 2 }],
  referenceRoles: [
    { role: "image", required: true, min: 1, max: 1 },
    { role: "end_image", required: true, min: 1, max: 1 },
  ],
};
const reference = "https://catalog.example/product.png";
const output = "https://cdn.example/banner.png";
const ok = (data: unknown, response?: Response) => ({ data, error: null, response });
const refused = (error: string) => ({ data: null, error: new Error("Edge function failed"), response: Response.json({ error }) });
const job = (status: string, outputs: string[] = []) => ok({ id: "quote-1", status, outputs });
const quote = (expiresAt = new Date(Date.now() + 60_000).toISOString()) => ok({ id: "quote-1", credits: 3, expiresAt, adjusted: [] });
const calls = (action: Action["action"]) => sdk.invoke.mock.calls.map(([, { body }]) => body).filter((body) => body.action === action);

function mockActions(overrides: Partial<Record<Action["action"], (request: Action) => unknown>> = {}) {
  sdk.invoke.mockImplementation(async (name: string, { body }: { body: Action }) => {
    expect(name).toBe("curemed-higgsfield");
    if (overrides[body.action]) return overrides[body.action](body);
    switch (body.action) {
      case "connection": return ok({ connected: true, connectionId: "test-connection" });
      case "models": return ok(body.after
        ? { items: [{ id: "second", name: "Second model" }], next: null }
        : { items: [{ id: "first", name: "First model" }], next: "page-2" });
      case "model": return ok(model);
      case "quote": return quote();
      case "generate": return job("running");
      case "job": return job("succeeded", [output]);
      case "download": return ok(new Blob(["mock image"], { type: "application/octet-stream" }),
        new Response(null, { headers: { "X-Image-Type": "image/png" } }));
      default: throw new Error("Unexpected action " + body.action);
    }
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  sdk.getSession.mockResolvedValue({ data: { session: { user: { id: "admin-one" } } } });
  sdk.onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } });
  sdk.upload.mockResolvedValue({ error: null });
});

function renderAdmin(children: React.ReactNode, url = "/") {
  const cache = new QueryClient();
  return render(<MemoryRouter initialEntries={[url]}><QueryClientProvider client={cache}>
    <AuthProvider>{children}</AuthProvider>
  </QueryClientProvider></MemoryRouter>);
}

async function openBanner() {
  fireEvent.click(await screen.findByRole("button", { name: "Generate with Higgsfield" }));
}

async function enterPrompt() {
  await openBanner();
  await screen.findByRole("option", { name: "First model" });
  fireEvent.click(screen.getByRole("button", { name: "Load more models" }));
  await screen.findByRole("option", { name: "Second model" });
  fireEvent.change(screen.getByLabelText("Image model"), { target: { value: "second" } });
  fireEvent.change(await screen.findByLabelText("Prompt"), { target: { value: "Product photo" } });
}

const estimate = () => fireEvent.click(screen.getByRole("button", { name: "Estimate cost" }));
const confirm = async () => fireEvent.click(await screen.findByRole("button", { name: "Confirm and generate" }));

it("loads more models, quotes either required reference role, generates once, and imports through Supabase Storage", async () => {
  mockActions();
  const onSelect = vi.fn();
  renderAdmin(<HiggsfieldBanner productId="product" referenceUrl={reference} onSelect={onSelect} />);
  await enterPrompt();
  fireEvent.change(screen.getByLabelText("Product image reference"), { target: { value: "end_image" } });
  fireEvent.change(screen.getByLabelText("quality"), { target: { value: "4" } });
  estimate();
  await screen.findByText("Estimated cost: 3 credits.");
  expect(calls("quote")).toEqual([{
    action: "quote", model: "second", prompt: "Product photo", settings: { quality: 4 },
    productId: "product", role: "end_image", reference,
  }]);
  expect(calls("generate")).toEqual([]);
  await confirm();
  const importButton = await screen.findByRole("button", { name: "Use in draft" });
  expect(calls("generate")).toEqual([{ action: "generate", id: "quote-1", credits: 3 }]);
  expect(sdk.upload).not.toHaveBeenCalled();
  fireEvent.click(importButton);
  await waitFor(() => expect(onSelect).toHaveBeenCalledWith(expect.stringMatching(/^asset:/)));
  expect(calls("download")).toEqual([{ action: "download", id: "quote-1", index: 0 }]);
  expect(sdk.upload).toHaveBeenCalledWith(expect.any(String), expect.any(File),
    { upsert: false, cacheControl: "0", contentType: "image/png" });
  expect(sdk.upload.mock.calls[0][1].name).toBe("higgsfield-quote-1-1.png");
});

it("shows unsupported required media before any estimate", async () => {
  mockActions({ model: () => ok({ ...model, referenceRoles: [], unsupportedReference: true }) });
  renderAdmin(<HiggsfieldBanner onSelect={vi.fn()} />);
  await enterPrompt();
  expect(screen.getByRole("alert")).toHaveTextContent("This model requires media the editor cannot provide.");
  expect(screen.getByRole("button", { name: "Estimate cost" })).toBeDisabled();
  expect(calls("quote")).toEqual([]);
});

it("explains unsupported model settings and prevents an estimate", async () => {
  mockActions({ model: () => refused("invalid_model") });
  renderAdmin(<HiggsfieldBanner onSelect={vi.fn()} />);
  await openBanner();
  await screen.findByRole("option", { name: "First model" });
  fireEvent.change(screen.getByLabelText("Image model"), { target: { value: "first" } });
  expect(await screen.findByRole("alert")).toHaveTextContent("This model uses settings the editor cannot validate.");
  expect(screen.getByRole("button", { name: "Estimate cost" })).toBeDisabled();
  expect(calls("quote")).toEqual([]);
});

it("enforces native required and range checks, restores cleared defaults and submits a nullable setting", async () => {
  mockActions({ model: () => ok({ ...model, referenceRoles: [], fields: [
    ...model.fields,
    { name: "label", type: "string", required: "required" },
    { name: "seed", type: "number", nullable: true, default: null },
  ] }) });
  renderAdmin(<HiggsfieldBanner onSelect={vi.fn()} />);
  await enterPrompt();
  estimate();
  expect(calls("quote")).toEqual([]);
  fireEvent.change(screen.getByLabelText("label"), { target: { value: "Banner" } });
  const quality = screen.getByLabelText("quality");
  fireEvent.change(quality, { target: { value: "6" } });
  estimate();
  expect(calls("quote")).toEqual([]);
  fireEvent.change(quality, { target: { value: "" } });
  expect(quality).toHaveValue(2);
  const seed = screen.getByLabelText("seed");
  expect(seed).toHaveValue(null);
  fireEvent.change(seed, { target: { value: "123" } });
  fireEvent.change(seed, { target: { value: "" } });
  estimate();
  await screen.findByText("Estimated cost: 3 credits.");
  expect(calls("quote")).toEqual([expect.objectContaining({ settings: { label: "Banner", seed: null } })]);
});

it("rejects non-finite settings before SDK serialization", async () => {
  await expect(higgsfield({ action: "quote", model: "second", prompt: "Photo", settings: { seed: NaN } }))
    .rejects.toThrow("invalid_settings");
  expect(sdk.invoke).not.toHaveBeenCalled();
});

it("hides auto and quotes dedicated folder and validated Soul style inputs", async () => {
  mockActions({
    models: (request) => ok(request.action === "models" && request.after
      ? { items: [{ id: "second", name: "Second model" }], next: null }
      : { items: [{ id: "auto", name: "Automatic" }, { id: "first", name: "First model" }], next: "page-2" }),
    model: () => ok({
      ...model, referenceRoles: [],
      folderField: { name: "folder_id", type: "string", nullable: true, required: "optional", min: 1, max: 160 },
      fields: [{ name: "style_id", type: "string", format: "soul_style_id" }, { name: "bounding_boxes", type: "object_array" }],
    }),
  });
  renderAdmin(<HiggsfieldBanner onSelect={vi.fn()} />);
  await enterPrompt();
  expect(screen.queryByRole("option", { name: "Automatic" })).not.toBeInTheDocument();
  const folder = screen.getByLabelText("folder_id");
  const style = screen.getByLabelText("style_id");
  fireEvent.change(folder, { target: { value: "folder-01" } });
  fireEvent.change(style, { target: { value: "invalid" } });
  estimate();
  expect(calls("quote")).toEqual([]);
  const styleId = "01234567-89AB-7def-8ABC-0123456789ab";
  fireEvent.change(style, { target: { value: styleId } });
  fireEvent.change(screen.getByLabelText("bounding_boxes"), { target: { value: '[{"x":0,"y":0,"width":50,"height":30}]' } });
  estimate();
  await screen.findByText("Estimated cost: 3 credits.");
  expect(calls("quote")).toEqual([expect.objectContaining({
    folderId: "folder-01", settings: { style_id: styleId, bounding_boxes: [{ x: 0, y: 0, width: 50, height: 30 }] },
  })]);
  fireEvent.change(folder, { target: { value: "" } });
  estimate();
  await waitFor(() => expect(calls("quote")).toHaveLength(2));
  expect(calls("quote")[1].folderId).toBeNull();
});

it("omits a cleared non-nullable folder from the quote request", async () => {
  mockActions({
    model: () => ok({
      ...model, referenceRoles: [],
      folderField: { name: "folder_id", type: "string", nullable: false, required: "optional", min: 1, max: 160 },
    }),
  });
  renderAdmin(<HiggsfieldBanner onSelect={vi.fn()} />);
  await enterPrompt();
  const folder = screen.getByLabelText("folder_id");
  fireEvent.change(folder, { target: { value: "folder-01" } });
  estimate();
  await screen.findByText("Estimated cost: 3 credits.");
  expect(calls("quote")[0].folderId).toBe("folder-01");
  fireEvent.change(folder, { target: { value: "" } });
  estimate();
  await waitFor(() => expect(calls("quote")).toHaveLength(2));
  expect(calls("quote")[1]).not.toHaveProperty("folderId");
});

it.each(["png", "svg"])("blocks a PNG reference with SVG output when the catalog default is %s", async (defaultFormat) => {
  const modelId = "gpt_image_2_6";
  mockActions({
    models: () => ok({ items: [{ id: modelId, name: "GPT Image" }], next: null }),
    model: () => ok({
      id: modelId, name: "GPT Image",
      fields: [{ name: "output_format", type: "string", options: ["png", "svg"], default: defaultFormat }],
      referenceRoles: [{ role: "image", required: false, min: 0, max: 1 }],
    }),
  });
  renderAdmin(<HiggsfieldBanner productId="product" referenceUrl={reference} onSelect={vi.fn()} />);
  await openBanner();
  await screen.findByRole("option", { name: "GPT Image" });
  fireEvent.change(screen.getByLabelText("Image model"), { target: { value: modelId } });
  fireEvent.change(await screen.findByLabelText("Prompt"), { target: { value: "Product photo" } });
  const format = screen.getByLabelText("output_format");
  const selectFormat = (name: string) => {
    const option = screen.getByRole<HTMLOptionElement>("option", { name });
    fireEvent.change(format, { target: { value: option.value } });
  };
  const referenceSelect = screen.getByLabelText("Product image reference");
  const estimateButton = screen.getByRole("button", { name: "Estimate cost" });
  expect(format).toHaveDisplayValue(defaultFormat);
  if (defaultFormat === "png") selectFormat("svg");
  fireEvent.change(referenceSelect, { target: { value: "image" } });
  expect(screen.getByRole("alert")).toHaveTextContent("SVG output does not support reference images.");
  expect(estimateButton).toBeDisabled();
  fireEvent.submit(estimateButton.closest("form")!);
  expect(calls("quote")).toEqual([]);

  fireEvent.change(referenceSelect, { target: { value: "" } });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  estimate();
  await screen.findByText("Estimated cost: 3 credits.");

  selectFormat("png");
  fireEvent.change(referenceSelect, { target: { value: "image" } });
  estimate();
  await screen.findByText("Estimated cost: 3 credits.");
  expect(calls("quote")).toEqual([
    { action: "quote", model: modelId, prompt: "Product photo", settings: defaultFormat === "svg" ? {} : { output_format: "svg" } },
    { action: "quote", model: modelId, prompt: "Product photo", settings: { output_format: "png" }, productId: "product", reference, role: "image" },
  ]);
});

it("discards an expired quote without sending a paid request", async () => {
  mockActions({ quote: () => quote(new Date(Date.now() - 1000).toISOString()) });
  renderAdmin(<HiggsfieldBanner productId="product" referenceUrl={reference} onSelect={vi.fn()} />);
  await enterPrompt();
  estimate();
  await confirm();
  expect(screen.getByRole("alert")).toHaveTextContent("request a fresh estimate");
  expect(calls("generate")).toEqual([]);
});

it("recovers a lost submission response through status-only refresh retry", async () => {
  let resume!: (response: unknown) => void;
  const submission = new Promise((resolve) => { resume = resolve; });
  let poll = 0;
  mockActions({
    generate: () => submission,
    job: () => ++poll === 1 ? refused("refresh_in_progress") : job("running"),
  });
  renderAdmin(<HiggsfieldBanner productId="product" referenceUrl={reference} onSelect={vi.fn()} />);
  await enterPrompt();
  estimate();
  await confirm();
  await waitFor(() => expect(calls("generate")).toHaveLength(1));
  expect(calls("job")).toEqual([]);
  await act(async () => { resume(refused("provider_unavailable")); });
  await screen.findByText(/Submission unconfirmed/);
  await waitFor(() => expect(calls("job")).toHaveLength(2), { timeout: 2500 });
  await screen.findByText("Generation in progress…");
  expect(screen.queryByText(/Submission unconfirmed/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Start a new request" })).toBeNull();
  expect(calls("generate")).toHaveLength(1);
  expect(calls("quote")).toHaveLength(1);
});

it("stops retrying a refresh conflict after five status retries", async () => {
  mockActions({ job: () => refused("refresh_in_progress") });
  sessionStorage.setItem(higgsfieldJobStorageKey("admin-one", "product"), "quote-1");
  renderAdmin(<HiggsfieldBanner productId="product" onSelect={vi.fn()} />);
  const button = await screen.findByRole("button", { name: "Generate with Higgsfield" });
  vi.useFakeTimers();
  try {
    fireEvent.click(button);
    await act(async () => { await vi.advanceTimersByTimeAsync(32_000); });
    expect(calls("job")).toHaveLength(6);
    expect(screen.getByRole("alert")).toHaveTextContent("The connection is refreshing.");
    expect(screen.getByRole("button", { name: "Check generation status" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Start a new request" })).toBeNull();
    expect(calls("generate")).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

it("restores a stored job only for its user and product", async () => {
  mockActions();
  sessionStorage.setItem(higgsfieldJobStorageKey("admin-one", "product"), "quote-1");
  const onSelect = vi.fn();
  const view = renderAdmin(<HiggsfieldBanner productId="product" onSelect={onSelect} />);
  await openBanner();
  await screen.findByRole("button", { name: "Use in draft" });
  const changeSession = sdk.onAuthStateChange.mock.calls[0][0];
  act(() => changeSession("USER_UPDATED", { user: { id: "admin-two" } }));
  await openBanner();
  await screen.findByRole("option", { name: "First model" });
  expect(screen.queryByRole("button", { name: "Use in draft" })).toBeNull();
  expect(calls("job")).toHaveLength(1);
  view.unmount();
  renderAdmin(<HiggsfieldBanner productId="different-product" onSelect={onSelect} />);
  await openBanner();
  await screen.findByRole("option", { name: "First model" });
  expect(calls("job")).toHaveLength(1);
});

function CurrentSearch() {
  return <output aria-label="Current search">{useLocation().search}</output>;
}

it("finishes a connection callback once, strips callback parameters, and disconnects", async () => {
  let binding: { connected: boolean; connectionId?: string; generation: string } = {
    connected: false, generation: "initial-generation",
  };
  mockActions({
    connection: () => ok(binding),
    finish: () => {
      binding = { connected: true, connectionId: "new-connection", generation: "connected-generation" };
      return ok(binding);
    },
    disconnect: () => {
      binding = { connected: false, generation: "disconnected-generation" };
      return ok(binding);
    },
  });
  renderAdmin(<><HiggsfieldConnection /><CurrentSearch /></>, "/admin/models?tab=image&code=test-code&state=test-state");
  await screen.findByText("CureMed account connected.");
  expect(screen.getByLabelText("Current search")).toHaveTextContent(/^\?tab=image$/);
  expect(calls("finish")).toEqual([{ action: "finish", code: "test-code", state: "test-state" }]);
  fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
  await screen.findByText("Connect an account to generate landing page images.");
  expect(calls("disconnect")).toEqual([{
    action: "disconnect", expectedConnectionId: "new-connection", expectedGeneration: "connected-generation",
  }]);
  fireEvent.click(screen.getByRole("button", { name: "Cancel pending connections" }));
  await waitFor(() => expect(calls("disconnect")).toHaveLength(2));
  expect(calls("disconnect")[1]).toEqual({
    action: "disconnect", expectedConnectionId: null, expectedGeneration: "disconnected-generation",
  });
});

it("sends the displayed binding on reconnect", async () => {
  mockActions({
    connection: () => ok({ connected: true, connectionId: "seen-binding", generation: "seen-generation" }),
    connect: () => refused("connection_changed"),
  });
  renderAdmin(<HiggsfieldConnection />);
  await screen.findByText("CureMed account connected.");
  fireEvent.click(screen.getByRole("button", { name: "Reconnect" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("The connection changed since this page was loaded");
  expect(calls("connect")).toEqual([{
    action: "connect", expectedConnectionId: "seen-binding", expectedGeneration: "seen-generation",
  }]);
});

it("explains how to recover a pending job when the OAuth callback cannot replace its account", async () => {
  mockActions({
    connection: () => ok({ connected: true, connectionId: "seen-binding", generation: "seen-generation" }),
    finish: () => refused("jobs_require_connection"),
  });
  renderAdmin(<HiggsfieldConnection />, "/admin/models?code=test-code&state=test-state");
  expect(await screen.findByRole("alert")).toHaveTextContent("Reconnect using the original Higgsfield account");
  expect(calls("finish")).toEqual([{ action: "finish", code: "test-code", state: "test-state" }]);
});

it("retries the same confirmed estimate after MCP setup fails", async () => {
  let attempt = 0;
  mockActions({
    generate: () => ++attempt === 1 ? refused("generation_setup_failed") : job("running"),
  });
  renderAdmin(<HiggsfieldBanner productId="product" referenceUrl={reference} onSelect={vi.fn()} />);
  await enterPrompt();
  estimate();
  await confirm();
  expect(await screen.findByRole("alert")).toHaveTextContent("Retry the same confirmation");
  expect(screen.getByText("Estimated cost: 3 credits.")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Retry confirmation" }));
  await screen.findByRole("button", { name: "Use in draft" });
  expect(calls("quote")).toHaveLength(1);
  expect(calls("generate")).toEqual([
    { action: "generate", id: "quote-1", credits: 3 },
    { action: "generate", id: "quote-1", credits: 3 },
  ]);
});

it("removes an incomplete callback without exchanging it", async () => {
  mockActions();
  renderAdmin(<><HiggsfieldConnection /><CurrentSearch /></>, "/admin/models?tab=image&state=test-state");
  expect(await screen.findByRole("alert")).toHaveTextContent("The connection could not be updated.");
  expect(screen.getByLabelText("Current search")).toHaveTextContent(/^\?tab=image$/);
  expect(calls("finish")).toEqual([]);
});
