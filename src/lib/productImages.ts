import { type Action, downloadHiggsfieldImage, downloadImageOutput, higgsfield, invokeImageFunction } from "./higgsfieldLanding";

type Provider = "higgsfield" | "atlascloud";

export async function productImages<T>(provider: Provider, body: Action, signal?: AbortSignal): Promise<T> {
  if (provider === "higgsfield") return higgsfield<T>(body, signal);
  if (provider !== "atlascloud") throw new Error("invalid_provider");
  return (await invokeImageFunction<T>("product-atlas", body, signal)).data;
}

export async function downloadProductImage(provider: Provider, id: string, index: number): Promise<File> {
  if (provider === "higgsfield") return downloadHiggsfieldImage(id, index);
  if (provider !== "atlascloud") throw new Error("invalid_provider");
  const { data, type } = await downloadImageOutput("product-atlas", id, index, ["image/png", "image/jpeg"]);
  const extension = type === "image/png" ? "png" : "jpg";
  return new File([data], `atlascloud-${id}-${index + 1}.${extension}`, { type });
}
