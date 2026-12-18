import { supabase } from "@/integrations/supabase/clientRuntime";
import { type Action, downloadHiggsfieldImage, higgsfield } from "./higgsfieldLanding";

type Provider = "higgsfield" | "atlascloud";

async function invokeAtlas<T>(body: Action) {
  const result = await supabase.functions.invoke<T>("product-atlas", { body });
  if (result.error) {
    const detail = result.response && await result.response.json().catch(() => null);
    throw new Error(typeof detail?.error === "string" ? detail.error : "provider_unavailable");
  }
  if (!result.data) throw new Error("provider_unavailable");
  return { data: result.data, response: result.response };
}

export async function productImages<T>(provider: Provider, body: Action): Promise<T> {
  if (provider === "higgsfield") return higgsfield<T>(body);
  if (provider !== "atlascloud") throw new Error("invalid_provider");
  if (body.action === "quote") {
    JSON.stringify(body.settings, (_key, value) => {
      if (typeof value === "number" && !Number.isFinite(value)) throw new Error("invalid_settings");
      return value;
    });
  }
  return (await invokeAtlas<T>(body)).data;
}

export async function downloadProductImage(provider: Provider, id: string, index: number): Promise<File> {
  if (provider === "higgsfield") return downloadHiggsfieldImage(id, index);
  if (provider !== "atlascloud") throw new Error("invalid_provider");
  const { data, response } = await invokeAtlas<Blob>({ action: "download", id, index });
  const type = response?.headers.get("X-Image-Type");
  if ((type !== "image/png" && type !== "image/jpeg") || !(data instanceof Blob) ||
    !data.size || data.size > 50 * 1024 * 1024) {
    throw new Error("invalid_output");
  }
  const extension = type === "image/png" ? "png" : "jpg";
  return new File([data], `atlascloud-${id}-${index + 1}.${extension}`, { type });
}
