import { beforeEach, describe, expect, it, vi } from "vitest";
import { higgsfield, type Action } from "./higgsfieldLanding";
import { downloadProductImage, productImages } from "./productImages";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/clientRuntime", () => ({ supabase: { functions: { invoke } } }));

const providers = [
  { provider: "higgsfield", edge: "curemed-higgsfield", mime: "image/webp", extension: "webp" },
  { provider: "atlascloud", edge: "product-atlas", mime: "image/jpeg", extension: "jpg" },
] as const;

const quote: Action = {
  action: "quote",
  model: "image-model",
  prompt: "Show the product beside its packaging",
  settings: { output_count: 2 },
  productId: "product-id",
  role: "image",
  references: ["https://images.example.test/packaging.png", "https://images.example.test/front.png"],
};

function binaryResult(data: unknown, type?: string) {
  const headers = new Headers({ "Content-Type": "application/octet-stream" });
  if (type) headers.set("X-Image-Type", type);
  return { data, error: null, response: new Response(null, { headers }) };
}

beforeEach(() => { invoke.mockReset(); });

describe.each(providers)("$provider product images SDK boundary", ({ provider, edge, mime, extension }) => {
  it("routes a quote with ordered product references and returns the Edge result", async () => {
    const data = { id: "quote-id", credits: provider === "higgsfield" ? 2 : null, adjusted: [] };
    invoke.mockResolvedValue({ data, error: null });

    expect(await productImages(provider, quote)).toBe(data);
    expect(invoke.mock.calls).toEqual([[edge, { body: quote }]]);
  });

  it("passes cancellation through for quotes only and preserves the paid envelope", async () => {
    const controller = new AbortController();
    const { signal } = controller;
    const batch: Action = {
      action: "generate_batch", items: [{ id: "quote-1", credits: provider === "higgsfield" ? 0 : null }],
    };
    invoke.mockResolvedValue({ data: {}, error: null });
    await productImages(provider, quote, signal);
    controller.abort();
    await productImages(provider, batch, signal);
    expect(invoke.mock.calls).toEqual([[edge, { body: quote, signal }], [edge, { body: batch }]]);
  });

  it("rejects nested non-finite settings before invoking the SDK", async () => {
    await expect(productImages(provider, { ...quote, settings: { sizes: [Infinity] } })).rejects.toThrow("invalid_settings");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("uses the selected output index and takes the File format from the Edge header", async () => {
    const blob = new Blob(["image bytes"], { type: "application/octet-stream" });
    invoke.mockResolvedValue(binaryResult(blob, mime));

    const file = await downloadProductImage(provider, "job-id", 2);
    expect(file).toBeInstanceOf(File);
    expect(file.name).toBe(`${provider}-job-id-3.${extension}`);
    expect(file.type).toBe(mime);
    expect(file.size).toBe(blob.size);
    expect(invoke.mock.calls).toEqual([[edge, { body: { action: "download", id: "job-id", index: 2 } }]]);
  });

  it("preserves structured HTTP errors from both quote and download calls", async () => {
    invoke
      .mockResolvedValueOnce({
        data: null, error: new Error("HTTP error"), response: Response.json({ error: "invalid_reference" }, { status: 400 }),
      })
      .mockResolvedValueOnce({
        data: null, error: new Error("HTTP error"), response: Response.json({ error: "job_not_found" }, { status: 404 }),
      });

    await expect(productImages(provider, quote)).rejects.toThrow("invalid_reference");
    await expect(downloadProductImage(provider, "job-id", 0)).rejects.toThrow("job_not_found");
    expect(invoke.mock.calls.map(([name]) => name)).toEqual([edge, edge]);
  });

  it.each([
    ["non-JSON error", () => ({ data: null, error: new Error("HTTP error"), response: new Response("bad gateway", { status: 502 }) })],
    ["transport error", () => ({ data: null, error: new Error("network error") })],
    ["missing data", () => ({ data: null, error: null })],
  ])("maps %s to provider_unavailable", async (_label, result) => {
    invoke.mockResolvedValue(result());
    await expect(productImages(provider, quote)).rejects.toThrow("provider_unavailable");
    await expect(downloadProductImage(provider, "job-id", 0)).rejects.toThrow("provider_unavailable");
  });

  it.each([
    ["missing image type", () => binaryResult(new Blob(["image bytes"]))],
    ["unsupported image type", () => binaryResult(new Blob(["image bytes"]), "image/tiff")],
    ["non-binary output", () => binaryResult({ blob: true }, "image/png")],
    ["empty output", () => binaryResult(new Blob(), "image/png")],
    ["oversized output", () => {
      const blob = new Blob(["image bytes"]);
      Object.defineProperty(blob, "size", { value: 50 * 1024 * 1024 + 1 });
      return binaryResult(blob, "image/png");
    }],
  ])("rejects %s", async (_label, result) => {
    invoke.mockResolvedValue(result());
    await expect(downloadProductImage(provider, "job-id", 0)).rejects.toThrow("invalid_output");
  });
});

it("rejects a Higgsfield-only download format from Atlas Cloud", async () => {
  invoke.mockResolvedValue(binaryResult(new Blob(["image bytes"]), "image/webp"));
  await expect(downloadProductImage("atlascloud", "job-id", 0)).rejects.toThrow("invalid_output");
});

it("preserves the single-reference quote for the Higgsfield landing editor", async () => {
  const bannerQuote: Action = {
    action: "quote", model: "image-model", prompt: "Add a backdrop", settings: {},
    productId: "product-id", role: "image", reference: "https://images.example.test/front.png",
  };
  const data = { id: "banner-quote", credits: 1, adjusted: [] };
  invoke.mockResolvedValue({ data, error: null });

  expect(await higgsfield(bannerQuote)).toBe(data);
  expect(invoke.mock.calls).toEqual([["curemed-higgsfield", { body: bannerQuote }]]);
});
