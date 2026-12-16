import { BRAND_LIST } from "./brands";
import type { BrandKey } from "./db";

export interface PriceVisibility {
  global: boolean;
  brands: Record<BrandKey, boolean>;
}

/** The global setting must explicitly allow prices. Older rows omit newer brands. */
export function resolvePriceVisibility(setting: unknown): PriceVisibility {
  const raw = setting as Partial<PriceVisibility> | null | undefined;
  const brands = {} as PriceVisibility["brands"];
  for (const { key } of BRAND_LIST) {
    const flag = raw?.brands?.[key];
    brands[key] = flag !== undefined && flag !== false;
  }
  return { global: raw?.global !== false, brands };
}
