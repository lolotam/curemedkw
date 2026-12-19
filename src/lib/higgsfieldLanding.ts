import { supabase } from "@/integrations/supabase/clientRuntime";
import type { Field, Model, ReferenceRole } from "../../supabase/functions/curemed-higgsfield/schema";

export type { Field, Model, ReferenceRole };
export { isQuotableModelId, settingDefault, soulStyleId, svgRejectsReferences, validatedFolderId } from "../../supabase/functions/curemed-higgsfield/schema";
export type Quote = { id: string; credits: number | null; adjusted: string[]; expiresAt: string };
export type Job = { id: string; status: "submitting" | "running" | "failed" | "succeeded" | "unknown"; outputs: string[] };
export type ModelPage = { items: { id: string; name: string }[]; next: string | null };
export type QuoteInput = {
  model: string; prompt: string; settings: Record<string, unknown>;
  folderId?: string | null;
  reference?: string;
  references?: string[];
  productId?: string;
  role?: ReferenceRole["role"];
};
export type BatchItem = { id: string; credits: number | null };
export type BatchResult =
  | { id: string; outcome: "job"; job: Job }
  | { id: string; outcome: "refused"; code: string }
  | { id: string; outcome: "uncertain" };
export type BatchReply = { results: BatchResult[] };
export type Action =
  | { action: "connection" }
  | { action: "connect" | "disconnect"; expectedConnectionId: string | null; expectedGeneration: string }
  | { action: "finish"; code: string; state: string }
  | { action: "models"; after?: string }
  | { action: "model"; model: string }
  | ({ action: "quote" } & QuoteInput)
  | { action: "generate"; id: string; credits: number | null }
  | { action: "generate_batch"; items: BatchItem[] }
  | { action: "job"; id: string }
  | { action: "download"; id: string; index: number };

type ImageFunctionName = "curemed-higgsfield" | "product-atlas";

/** @internal Shared browser transport for the image Edge functions. */
export async function invokeImageFunction<T>(name: ImageFunctionName, body: Action, signal?: AbortSignal) {
  if (body.action === "quote") {
    // JSON.stringify would silently turn a non-finite number into null.
    JSON.stringify(body.settings, (_key, value) => {
      if (typeof value === "number" && !Number.isFinite(value)) throw new Error("invalid_settings");
      return value;
    });
  }
  const result = await supabase.functions.invoke<T>(name, { body, ...(body.action === "quote" && signal ? { signal } : {}) });
  if (result.error) {
    const detail = result.response && await result.response.json().catch(() => null);
    throw new Error(typeof detail?.error === "string" ? detail.error : "provider_unavailable");
  }
  if (!result.data) throw new Error("provider_unavailable");
  return { data: result.data, response: result.response };
}

export async function higgsfield<T>(body: Action, signal?: AbortSignal): Promise<T> {
  return (await invokeImageFunction<T>("curemed-higgsfield", body, signal)).data;
}

const extensions: Record<string, string> = {
  "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/avif": "avif", "image/gif": "gif",
};
const higgsfieldImageTypes = [...Object.keys(extensions), "image/svg+xml"];

/** @internal Downloads and validates the SDK's binary response for either image provider. */
export async function downloadImageOutput(
  name: ImageFunctionName, id: string, index: number, allowedTypes: readonly string[],
) {
  const { data, response } = await invokeImageFunction<Blob>(name, { action: "download", id, index });
  const type = response?.headers.get("X-Image-Type") ?? "";
  if (!allowedTypes.includes(type) || !(data instanceof Blob) || !data.size || data.size > 50 * 1024 * 1024) {
    throw new Error("invalid_output");
  }
  return { data, type };
}

async function rasterizeSvg(blob: Blob) {
  const url = URL.createObjectURL(new Blob([blob], { type: "image/svg+xml" }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 4096 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("invalid_output");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((png) => png ? resolve(png) : reject(new Error("invalid_output")), "image/png");
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function downloadHiggsfieldImage(id: string, index: number) {
  const { data, type } = await downloadImageOutput("curemed-higgsfield", id, index, higgsfieldImageTypes);
  if (type === "image/svg+xml") return new File([await rasterizeSvg(data)], "higgsfield-" + id + "-" + (index + 1) + ".png", { type: "image/png" });
  return new File([data], `higgsfield-${id}-${index + 1}.${extensions[type]}`, { type });
}

export type HiggsfieldConnectionState = { connected: boolean; connectionId?: string; generation: string };
export const connectionKey = ["curemed-higgsfield", "connection"] as const;
export const getHiggsfieldConnection = () => higgsfield<HiggsfieldConnectionState>({ action: "connection" });
