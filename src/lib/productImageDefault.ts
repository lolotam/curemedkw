export const productImageDefaultKey = "product_image_higgsfield_model";

export type ProductImageProvider = "higgsfield" | "atlascloud";
export type ProductImageDefault = { provider: ProductImageProvider; id: string };

const atlasPrefix = "atlascloud:";

export function parseProductImageDefault(value: unknown): ProductImageDefault | null {
  if (typeof value !== "string" || !value) return null;
  return value.startsWith(atlasPrefix)
    ? { provider: "atlascloud", id: value.slice(atlasPrefix.length) }
    : { provider: "higgsfield", id: value };
}

export function encodeProductImageDefault({ provider, id }: ProductImageDefault) {
  return provider === "atlascloud" ? atlasPrefix + id : id;
}
