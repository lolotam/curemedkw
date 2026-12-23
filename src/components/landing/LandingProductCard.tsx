import { useEffect, useRef, useState, type MouseEvent } from "react";
import { ArrowUpRight, ShoppingBag } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { AddToCartButton } from "@/components/site/AddToCartButton";
import { type Product, useEcommerceGates, usePriceVisibility } from "@/lib/db";
import { useI18n } from "@/lib/i18n";
import { BRANDS } from "@/lib/brands";
import { landingProductPath, localized, type LandingItem } from "@/lib/landingBuilder";
import { LandingAnchor } from "./LandingAnchor";
import { LocalizedOfferBadge } from "../site/OfferBadge";
import { useLandingMedia } from "./useLandingMedia";
import { useLandingPreview } from "./LandingPreviewContext";
import { useLandingReducedMotion } from "./useLandingReducedMotion";

function TypedDescription({ text }: { text: string }) {
  const reduced = useLandingReducedMotion();
  const [visible, setVisible] = useState(0);
  useEffect(() => {
    if (reduced || !text) return;
    const increment = Math.max(1, Math.ceil(text.length / 70));
    let written = 0;
    const timer = window.setInterval(() => {
      written += increment;
      setVisible(written);
      if (written >= text.length) window.clearInterval(timer);
    }, 18);
    return () => window.clearInterval(timer);
  }, [text, reduced]);
  return <p className="lb-typed"><span className="sr-only">{text}</span><span aria-hidden="true">{reduced ? text : text.slice(0, visible)}</span></p>;
}

export function LandingProductCard({ product, item }: { product: Product; item?: LandingItem }) {
  const { lang, t } = useI18n();
  const ar = lang === "ar";
  const preview = useLandingPreview();
  const { canAddToCart } = useEcommerceGates();
  const { data: visibility } = usePriceVisibility();
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement | null>(null);
  const rememberOpener = (event: MouseEvent<HTMLButtonElement>) => {
    opener.current = event.currentTarget;
  };
  const image = useLandingMedia(item?.image) || product.mainImage;
  const name = localized(item?.title, lang) || (ar && product.nameAr) || product.name;
  const description = localized(item?.description, lang) || (ar && product.shortDescriptionAr) || product.shortDescription;
  const destination = item?.href || landingProductPath(product);
  const outOfStock = product.stockStatus === "out_of_stock";
  const showPrice = visibility && !visibility.global && !visibility.brands[product.brand] && product.price > 0;
  const canBuy = showPrice && !outOfStock && canAddToCart;
  const discounted = showPrice && product.originalPrice > product.price;
  return (
    <article className="lb-product">
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <button type="button" className="lb-product-media" onClick={rememberOpener} aria-label={`${ar ? "التفاصيل" : "Details"}: ${name}`}>
            {image && <img src={image} alt="" loading="lazy" />}
            {outOfStock && <span className="lb-stock">{t("common.outOfStock")}</span>}
          </button>
        </DialogTrigger>
        <div className="lb-product-copy">
          {product.isOfferRelease === true && <span className="lb-offer"><LocalizedOfferBadge /></span>}
          <small>{BRANDS[product.brand].name}</small>
          <h3>{name}</h3>
          {showPrice && <p className="lb-price" dir="ltr">
            {discounted && <del>KD {product.originalPrice.toFixed(3)}</del>} KD {product.price.toFixed(3)}
          </p>}
          <div className="lb-product-actions">
            <DialogTrigger asChild>
              <button type="button" onClick={rememberOpener}>{ar ? "التفاصيل" : "Details"}</button>
            </DialogTrigger>
            {canBuy && !preview
              ? <AddToCartButton product={product} iconOnly className="lb-bag" />
              : <DialogTrigger asChild>
                  <button type="button" className="lb-bag" onClick={rememberOpener} aria-label={`${ar ? "التفاصيل" : "Details"}: ${name}`}><ShoppingBag size={16} /></button>
                </DialogTrigger>}
          </div>
        </div>
        <DialogContent className="lb-quick-view" dir={ar ? "rtl" : "ltr"} closeLabel={ar ? "إغلاق" : undefined}
          onCloseAutoFocus={(event) => {
            if (!opener.current?.isConnected) return;
            event.preventDefault();
            opener.current.focus({ preventScroll: true });
          }}>
          <div className="lb-quick-grid">
            {image && <img src={image} alt={name} />}
            <div>
              <small>{BRANDS[product.brand].name}</small>
              <DialogTitle>{name}</DialogTitle>
              <DialogDescription className="sr-only">{ar ? "معاينة المنتج" : "Product preview"}</DialogDescription>
              {description && <TypedDescription key={description} text={description} />}
              {outOfStock && <p className="lb-quick-stock">{t("common.outOfStock")}</p>}
              <div className="lb-quick-actions">
                {preview
                  ? <button className="lb-blue" type="button" disabled>{ar ? "صفحة المنتج" : "Product page"} <ArrowUpRight size={14} /></button>
                  : <LandingAnchor className="lb-blue" href={destination}>{ar ? "صفحة المنتج" : "Product page"} <ArrowUpRight size={14} /></LandingAnchor>}
                {canBuy && !preview && <AddToCartButton product={product} size="sm" className="lb-teal" />}
                {canBuy && preview && <button className="lb-teal" type="button" disabled>{t("cart.addToCart")}</button>}
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </article>
  );
}
