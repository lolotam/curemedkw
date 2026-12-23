import { useI18n } from "@/lib/i18n";

/**
 * Static, presentational red pill for "Releases & Sales" membership
 * (002-releases-and-sales). Collection membership only — it never claims a
 * price change. Callers render it solely for `product.isOfferRelease === true`
 * and pass the translated label (admin copy via `useAdminText`, storefront
 * copy via `useI18n`). Never `aria-hidden`: the localized text is the point.
 */
export function OfferBadge({ label }: { label: string }) {
  return (
    <span className="inline-flex w-fit shrink-0 items-center whitespace-nowrap rounded-full bg-red-700 px-2 py-1 text-xs font-bold leading-4 text-white">
      {label}
    </span>
  );
}

/** Storefront convenience wrapper passing the localized "Offer" label. */
export function LocalizedOfferBadge() {
  const { t } = useI18n();
  return <OfferBadge label={t("product.offer")} />;
}
