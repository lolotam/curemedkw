import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { SiteFooter } from "@/components/site/SiteFooter";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteLayout } from "@/components/site/SiteLayout";
import { Seo } from "@/components/site/Seo";
import { ProductCard } from "@/components/site/ProductCard";
import { useOfferReleaseProducts, type BrandKey } from "@/lib/db";
import { useI18n } from "@/lib/i18n";
import { BRAND_LIST } from "@/lib/brands";
import {
  RELEASES_SALES_IMAGE,
  RELEASES_SALES_PATH,
  releasesSalesDescription,
  releasesSalesTitle,
} from "@/lib/siteSeo";
import { cn } from "@/lib/utils";

function PageHeadings() {
  const { t } = useI18n();
  return <>
    <h1 className="text-3xl md:text-4xl font-bold tracking-tight">{t("nav.releasesSales")}</h1>
    <p className="max-w-2xl text-muted-foreground">{t("releases.intro")}</p>
  </>;
}

function FilterBar({ represented, active, onSelect }: {
  represented: typeof BRAND_LIST;
  active: BrandKey | null;
  onSelect: (brand: BrandKey | null) => void;
}) {
  const { t } = useI18n();
  const pill = (pressed: boolean) =>
    cn(
      "inline-flex items-center rounded-full border px-3.5 py-1.5 text-sm font-semibold transition-colors",
      pressed
        ? "border-brand bg-brand text-white"
        : "border-border bg-background text-muted-foreground hover:border-brand/40 hover:text-brand",
    );
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t("filter.title")}>
      <button type="button" className={pill(active === null)} aria-pressed={active === null}
        onClick={() => onSelect(null)}>
        {t("releases.filter.all")}
      </button>
      {represented.map((brand) => (
        <button key={brand.key} type="button" className={pill(active === brand.key)}
          aria-pressed={active === brand.key}
          onClick={() => onSelect(brand.key)}>
          {t(`brand.${brand.key}`)}
        </button>
      ))}
    </div>
  );
}

/** Decorative loading skeleton — information stays in the status line. */
function LoadingSkeleton() {
  return (
    <div aria-hidden="true" className="grid grid-cols-1 min-[360px]:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4">
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className="animate-pulse rounded-2xl border border-border bg-muted/40 aspect-square" />
      ))}
    </div>
  );
}

export default function ReleasesSales() {
  const { t, lang } = useI18n();
  const {
    data: products,
    isPending,
    isError,
    isLoadingError,
    isSuccess,
    refetch,
  } = useOfferReleaseProducts();
  const [selectedBrand, setSelectedBrand] = useState<BrandKey | null>(null);
  // `isLoadingError` alone can arrive without the aggregate `isError` flag set,
  // so both signal a failed read.
  const failed = isError || isLoadingError;

  const represented = useMemo(
    () => BRAND_LIST.filter((brand) => products?.some((p) => p.brand === brand.key)),
    [products],
  );
  // A chosen brand that disappeared on refresh returns the filter to All.
  const activeBrand = selectedBrand && represented.some((b) => b.key === selectedBrand)
    ? selectedBrand
    : null;
  const visible = activeBrand
    ? (products ?? []).filter((p) => p.brand === activeBrand)
    : products ?? [];

  const seo = (
    <Seo
      title={releasesSalesTitle(lang)}
      description={releasesSalesDescription(lang)}
      path={RELEASES_SALES_PATH}
      image={RELEASES_SALES_IMAGE}
    />
  );

  // While the first response is pending the server preview stays in charge:
  // keep the useful initial content (headings + status) without flipping any
  // outcome into an empty state.
  if (isPending) {
    return (
      <div data-brand="curemed" className="min-h-screen flex flex-col bg-background text-foreground">
        {seo}
        <SiteHeader />
        <main className="flex-1 container py-10 md:py-14 space-y-6">
          <PageHeadings />
          <p role="status" className="text-sm text-muted-foreground">{t("releases.loading")}</p>
          <LoadingSkeleton />
        </main>
        <SiteFooter brand="curemed" />
      </div>
    );
  }

  let outcome: ReactNode;
  if (failed && !visible.length) {
    // A failed read is a temporary outage, never an empty collection.
    outcome = (
      <div role="alert" className="flex flex-col items-start gap-3 rounded-xl border border-destructive/40 bg-destructive/5 p-5">
        <p className="font-medium">{t("releases.error")}</p>
        <button type="button" onClick={() => refetch?.()}
          className="inline-flex items-center rounded-full bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand/90">
          {t("releases.retry")}
        </button>
      </div>
    );
  } else if (isSuccess && products?.length === 0) {
    outcome = (
      <div className="rounded-xl border border-border bg-muted/30 p-8 text-center space-y-3">
        <p className="text-muted-foreground">{t("releases.empty")}</p>
        <Link to="/curemed" className="inline-flex items-center rounded-full bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand/90">
          {t("releases.emptyCta")}
        </Link>
      </div>
    );
  } else {
    outcome = (
      <>
        {failed && (
          <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/5 p-4">
            <p className="text-sm">{t("releases.error")}</p>
            <button type="button" onClick={() => refetch?.()}
              className="inline-flex items-center rounded-full bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand/90">
              {t("releases.retry")}
            </button>
          </div>
        )}
        {visible.length > 0 ? (
          <div className="grid grid-cols-1 min-[360px]:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4">
            {visible.map((product) => <ProductCard key={product.id} product={product} />)}
          </div>
        ) : (
          <p className="text-muted-foreground">{t("releases.empty")}</p>
        )}
      </>
    );
  }

  return (
    <SiteLayout brand="curemed" contentReady={!isPending}>
      {seo}
      <main className="container py-10 md:py-14 space-y-6">
        <PageHeadings />
        <FilterBar represented={represented} active={activeBrand} onSelect={setSelectedBrand} />
        {outcome}
      </main>
    </SiteLayout>
  );
}
