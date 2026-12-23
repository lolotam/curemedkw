import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Droplets, Leaf, MessageCircle, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AddToCartButton } from "@/components/site/AddToCartButton";
import { ProductCard } from "@/components/site/ProductCard";
import { ProductDescription } from "@/components/site/ProductDescription";
import { ProductReviews } from "@/components/site/ProductReviews";
import { LocalizedOfferBadge } from "@/components/site/OfferBadge";
import { BenefitGraphic, Bubbles } from "@/components/site/FlexitolDecor";
import {
  FlexitolGallery,
  type FlexitolGalleryMode,
} from "@/components/site/FlexitolGallery";
import {
  landingSize,
  splitLead,
  usageSteps,
  type FlexitolVariant,
} from "@/components/site/FlexitolLandingContent";
import { useI18n } from "@/lib/i18n";
import type { Product } from "@/lib/db";
import type { BrandMeta } from "@/lib/brands";
import type { LandingAssets } from "@/lib/landingThemes";
import { botanicalCampaign } from "@/lib/abcCampaigns";
import { campaignDetails, campaignIngredients, productCampaign } from "@/lib/productCampaigns";
import "./FlexitolProductLanding.css";
import "./BotanicalLanding.css";
import "./ProductCampaign.css";
import { KapivaPeaks } from "./KapivaPeaks";

interface Props {
  campaignLayout?: boolean;
  autoplay?: boolean;
  variant: FlexitolVariant | "botanical" | "peaks";
  salesOpen?: boolean;
  product: Product;
  meta: BrandMeta;
  images: string[];
  priceHidden: boolean;
  related: Product[];
  /** Section images uploaded for this product, already resolved and capped. */
  assets: LandingAssets;
}

/** What the buy surfaces need, whichever style is rendering. */
interface View {
  product: Product;
  meta: BrandMeta;
  price: number;
  originalPrice: number | null;
  priceHidden: boolean;
  soldOut: boolean;
  stockKey: string;
  stockCls: string;
  hasDiscount: boolean;
  discountPct: number;
  quantity?: number;
}

interface Card {
  image: string;
  lead: string;
  body: string;
}

const STOCK: Record<Product["stockStatus"], { key: string; cls: string }> = {
  in_stock: { key: "common.inStock", cls: "fx-stock--in" },
  low_stock: { key: "common.lowStock", cls: "fx-stock--low" },
  out_of_stock: { key: "common.outOfStock", cls: "fx-stock--out" },
};

const GALLERY_MODE: Record<FlexitolVariant, FlexitolGalleryMode> = {
  aqua: "pack",
  routine: "photo",
  quick: "card",
};

const STRIP_ICONS = [Droplets, Leaf, Sun];

const pad = (n: number) => String(n).padStart(2, "0");

function StockTag({ view }: { view: View }) {
  const { t } = useI18n();
  return <span className={`fx-stock ${view.stockCls}`}>{t(view.stockKey)}</span>;
}

/**
 * Price, buy action and availability.
 *
 * Hidden prices and sold-out stock never reach a cart button: the first
 * offers an enquiry, the second an inquiry link. While ordering is on hold
 * the shared cart button turns itself into an enquiry.
 */
function BuyBlock({ view, full, setQuantity }: {
  view: View;
  full?: boolean;
  setQuantity?: (quantity: number) => void;
}) {
  const { t, lang } = useI18n();
  const { product, meta, priceHidden, soldOut, quantity = 1 } = view;
  if (priceHidden) {
    return (
      <div className="fx-buy">
        <Button asChild size="lg" className="fx-cta">
          <Link to="/contact">
            <MessageCircle className="h-4 w-4" /> {t("price.contactForPrice")}
          </Link>
        </Button>
        <StockTag view={view} />
      </div>
    );
  }
  return (
    <div className="fx-buy">
      <p className="fx-cost">
        <span>KD {view.price.toFixed(2)}</span>
        {view.hasDiscount && view.originalPrice !== null && (
          <del>KD {view.originalPrice.toFixed(2)}</del>
        )}
        {/* A percentage renders only for a real saving — never "-0%". */}
        {view.hasDiscount && view.discountPct > 0 && (
          <bdi className="fx-cost-badge">
            -{view.discountPct}% {t("discount.off")}
          </bdi>
        )}
      </p>
      {!soldOut && setQuantity && (
        <div className="abc-quantity" dir="ltr">
          <button type="button" disabled={quantity === 1}
            aria-label={lang === "ar" ? "تقليل الكمية" : "Decrease quantity"}
            onClick={() => setQuantity(quantity - 1)}>−</button>
          <output>{quantity}</output>
          <button type="button" aria-label={lang === "ar" ? "زيادة الكمية" : "Increase quantity"}
            onClick={() => setQuantity(quantity + 1)}>+</button>
        </div>
      )}
      {soldOut ? (
        <Button asChild size="lg" className="fx-cta fx-cta--outline">
          <a href={`/${meta.slug}#contact`}>{t("product.inquire")}</a>
        </Button>
      ) : (
        <AddToCartButton
          product={product}
          qty={view.quantity}
          size="lg"
          className="fx-cta"
          fullWidth={full}
        />
      )}
      <StockTag view={view} />
    </div>
  );
}

function Facts({ size, sku }: { size: string; sku: string }) {
  const { t } = useI18n();
  if (!size && !sku) return null;
  return (
    <p className="fx-facts">
      {size && (
        <span>
          <b>{t("product.size")}</b> <bdi>{size}</bdi>
        </span>
      )}
      {sku && (
        <span>
          <b>{t("product.sku")}</b> <bdi>{sku}</bdi>
        </span>
      )}
    </p>
  );
}

/** Sticky section links for the Aqua style. */
function SectionNav({ items }: { items: { id: string; label: string }[] }) {
  const { lang } = useI18n();
  const navRef = useRef<HTMLElement>(null);

  // The site header is sticky too and slides back in on the way up. Resting
  // this bar on the header's lower edge keeps both readable; once the header
  // is away the bar owns the top of the screen.
  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const header = document.querySelector("header");
      const bottom = header ? header.getBoundingClientRect().bottom : 0;
      nav.style.setProperty("--fx-sticky-top", `${Math.max(0, Math.round(bottom))}px`);
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  if (!items.length) return null;
  return (
    <nav
      ref={navRef}
      className="fx-nav"
      aria-label={lang === "ar" ? "أقسام المنتج" : "Product sections"}
    >
      <div className="fx-inner fx-nav-inner">
        {items.map((item) => (
          <a key={item.id} href={`#${item.id}`}>
            {item.label}
          </a>
        ))}
      </div>
    </nav>
  );
}

/** The blue strip under the Aqua hero: the product's first key points. */
function FeatureStrip({ items }: { items: string[] }) {
  if (!items.length) return null;
  return (
    <div className="fx-band">
      {items.map((item, i) => {
        const Icon = STRIP_ICONS[i % STRIP_ICONS.length];
        return (
          <p className="fx-band-item" key={`${i}-${item}`}>
            <Icon aria-hidden />
            <span className="fx-band-text">{item}</span>
          </p>
        );
      })}
    </div>
  );
}

function Heading({
  kicker,
  title,
  center = false,
}: {
  kicker: string;
  title: string;
  center?: boolean;
}) {
  return (
    <div className={center ? "fx-center" : undefined}>
      <p className="fx-kicker">{kicker}</p>
      <h2>{title}</h2>
    </div>
  );
}

function Highlights({
  variant,
  banner,
}: {
  variant: FlexitolVariant;
  banner: string;
}) {
  const { t } = useI18n();
  const alt = t("landing.highlights.title");
  // Care routine runs the banner edge to edge, like a magazine spread.
  if (variant === "routine") {
    return (
      <section className="fx-highlight fx-highlight--bleed">
        <img src={banner} alt={alt} loading="lazy" />
      </section>
    );
  }
  return (
    <section className="fx-block fx-highlight">
      <div className="fx-inner">
        <Heading
          center={variant === "aqua"}
          kicker={t("landing.highlights.eyebrow")}
          title={alt}
        />
        <div className="fx-banner">
          <img src={banner} alt={alt} loading="lazy" />
        </div>
      </div>
    </section>
  );
}

function Benefits({ variant, cards }: { variant: Props["variant"]; cards: Card[] }) {
  const { t } = useI18n();
  const numbered = variant === "aqua" || variant === "botanical";
  const title =
    variant === "quick" || variant === "botanical" ? t("product.benefits") : t("landing.benefits.title");
  return (
    <section id="benefits" className="fx-block fx-benefits">
      <div className="fx-inner">
        <Heading
          center={numbered}
          kicker={
            variant === "quick"
              ? t("landing.nav.overview")
              : t("landing.benefits.eyebrow")
          }
          title={title}
        />
        {/* On phones the cards scroll sideways, so the strip is reachable
            from the keyboard as well as by touch. */}
        <div
          className="fx-cards"
          role="group"
          aria-label={title}
          tabIndex={variant === "routine" ? undefined : 0}
        >
          {cards.map((card, i) => (
            <article className="fx-tile" key={`${i}-${card.lead}`}>
              <div className="fx-frame">
                {card.image ? (
                  <img src={card.image} alt="" loading="lazy" />
                ) : (
                  <BenefitGraphic index={i} />
                )}
                {numbered && <span className="fx-num">{pad(i + 1)}</span>}
              </div>
              <div className="fx-tile-text">
                {variant === "routine" && (
                  <span className="fx-chapter">{pad(i + 1)}</span>
                )}
                {card.lead && <h3>{card.lead}</h3>}
                {card.body && <p>{card.body}</p>}
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

function DescriptionBlock({
  variant,
  text,
}: {
  variant: FlexitolVariant;
  text: string;
}) {
  const { t } = useI18n();
  return (
    <section id="description" className="fx-block">
      <div className="fx-inner">
        <Heading
          center={variant === "aqua"}
          kicker={t("landing.nav.overview")}
          title={t("product.description")}
        />
        <div className="fx-prose">
          <ProductDescription text={text} />
        </div>
      </div>
    </section>
  );
}

/** Ingredient artwork: the uploaded banner, or the first ingredient as a word. */
function FormulaVisual({
  banner,
  word,
  alt,
}: {
  banner: string;
  word: string;
  alt: string;
}) {
  if (banner) {
    return (
      <div className="fx-chem fx-chem--image">
        <img src={banner} alt={alt} loading="lazy" />
      </div>
    );
  }
  const length = word.length > 40 ? " fx-chem-word--xlong" : word.length > 14 ? " fx-chem-word--long" : "";
  return (
    <div className="fx-chem">
      <Bubbles />
      {word && <bdi className={`fx-chem-word${length}`}>{word}</bdi>}
    </div>
  );
}

function IngredientChips({ ingredients }: { ingredients: string[] }) {
  return (
    <div className="fx-chips">
      {ingredients.map((item, i) => (
        <span className="fx-chip" key={`${i}-${item}`}>
          {item}
        </span>
      ))}
    </div>
  );
}

function IngredientsBlock({
  banner,
  ingredients,
}: {
  banner: string;
  ingredients: string[];
}) {
  const { t } = useI18n();
  return (
    <section id="ingredients" className="fx-block fx-formula">
      <div className="fx-inner fx-split">
        <div>
          <Heading
            kicker={t("landing.ingredients.eyebrow")}
            title={t("product.ingredients")}
          />
          <IngredientChips ingredients={ingredients} />
        </div>
        <FormulaVisual
          banner={banner}
          word={ingredients[0] ?? ""}
          alt={t("product.ingredients")}
        />
      </div>
    </section>
  );
}

function Steps({ steps }: { steps: string[] }) {
  // One line of instructions is a sentence, not a one-step list.
  if (!steps.length) return null;
  if (steps.length === 1) return <p className="fx-step-text">{steps[0]}</p>;
  return (
    <ol className="fx-steps">
      {steps.map((step, i) => (
        <li key={`${i}-${step}`}>
          <span className="fx-step-num">{i + 1}</span>
          <span>{step}</span>
        </li>
      ))}
    </ol>
  );
}

function StepMedia({ images }: { images: string[] }) {
  return (
    <div className="fx-media">
      {images.map((src, i) => (
        <figure key={`${src}-${i}`}>
          <img src={src} alt="" loading="lazy" />
          {images.length > 1 && <span className="fx-num">{i + 1}</span>}
        </figure>
      ))}
    </div>
  );
}

function UsageBlock({ steps, images }: { steps: string[]; images: string[] }) {
  const { t } = useI18n();
  return (
    <section id="usage" className="fx-block fx-routine">
      <div
        className={`fx-inner fx-split fx-split--wide${
          images.length ? "" : " fx-split--single"
        }`}
      >
        <div>
          <Heading kicker={t("landing.howto.eyebrow")} title={t("product.usage")} />
          <Steps steps={steps} />
        </div>
        {images.length > 0 && <StepMedia images={images} />}
      </div>
    </section>
  );
}

/** A detail the shopper opens when they want it (Quick shop). */
function Fold({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <details className="fx-fold" id={id}>
      <summary>{title}</summary>
      <div className="fx-fold-body">{children}</div>
    </details>
  );
}

function ReviewsBlock({
  productId,
  images,
}: {
  productId: string;
  images: string[];
}) {
  return (
    <section id="reviews" className="fx-reviews">
      {images.length > 0 && (
        <div className="fx-inner">
          <div className="fx-strip">
            {images.map((src) => (
              <figure key={src}>
                <img src={src} alt="" loading="lazy" />
              </figure>
            ))}
          </div>
        </div>
      )}
      {/* Brings its own heading, rating summary and review form. */}
      <ProductReviews productId={productId} />
    </section>
  );
}

function ClosingBand({ view, banner, campaignName }: { view: View; banner?: string; campaignName?: string }) {
  const { t } = useI18n();
  const { product, meta, priceHidden, soldOut } = view;
  return (
    <section className={banner ? campaignName ? "fx-end campaign-closing" : "fx-end abc-closing" : "fx-end"}>
      {banner && <img className={banner.startsWith("/landing/abc-botanical/") ? "abc-campaign" : undefined}
        src={banner} alt="" loading="lazy" />}
      <div className="fx-inner fx-end-grid">
        <div className="fx-end-copy">
          <h2>{campaignName || t("landing.cta.title")}</h2>
          {!campaignName && <p>{t("landing.cta.subtitle")}</p>}
        </div>
        {priceHidden ? (
          <Button asChild size="lg" className="fx-cta fx-cta--light">
            <Link to="/contact">
              <MessageCircle className="h-4 w-4" /> {t("price.contactForPrice")}
            </Link>
          </Button>
        ) : soldOut ? (
          <Button asChild size="lg" className="fx-cta fx-cta--light">
            <a href={`/${meta.slug}#contact`}>{t("product.inquire")}</a>
          </Button>
        ) : (
          <div className="fx-end-buy">
            <span className="fx-end-price">KD {view.price.toFixed(2)}</span>
            <AddToCartButton product={product} qty={view.quantity} size="lg" className="fx-cta fx-cta--light" />
          </div>
        )}
      </div>
    </section>
  );
}

function Related({ meta, related }: { meta: BrandMeta; related: Product[] }) {
  const { t } = useI18n();
  return (
    <section className="fx-related">
      <div className="fx-inner">
        <div className="fx-related-head">
          <h2>{t("common.relatedProducts")}</h2>
          <Link className="fx-link" to={`/${meta.slug}`}>
            {t("common.shopAll")} <ArrowRight className="h-4 w-4 rtl:rotate-180" />
          </Link>
        </div>
        <div className="fx-related-grid">
          {related.map((p) => (
            <ProductCard key={p.id} product={p} compact />
          ))}
        </div>
      </div>
    </section>
  );
}

/** Phone buy bar: the same protections as the hero, always within reach. */
function MobileBar({ view }: { view: View }) {
  const { t } = useI18n();
  const { product, priceHidden, soldOut } = view;
  if (soldOut) return null;
  return (
    <div className="fx-mobile-bar">
      {priceHidden ? (
        <Button asChild className="fx-cta fx-mobile-cta">
          <Link to="/contact">
            <MessageCircle className="h-4 w-4" /> {t("price.contactForPrice")}
          </Link>
        </Button>
      ) : (
        <>
          <div className="fx-mobile-price">
            {view.hasDiscount && view.originalPrice !== null && (
              <del>KD {view.originalPrice.toFixed(2)}</del>
            )}
            <span>KD {view.price.toFixed(2)}</span>
          </div>
          <div className="fx-mobile-cta">
            <AddToCartButton product={product} qty={view.quantity} className="fx-cta" fullWidth />
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Flexitol product landing in one of three styles.
 *
 * Aqua: water hero, feature strip, sticky section links, benefit cards.
 * Care routine: warm editorial hero, usage first, alternating chapters.
 * Quick shop: dense buy panel with details folded away.
 *
 * Every word and image comes from the product record or its uploaded
 * section images; sections without data are left out rather than filled in.
 */
export function FlexitolProductLanding({
  campaignLayout = false,
  autoplay,
  variant: style,
  salesOpen,
  product,
  meta,
  images,
  priceHidden,
  related,
  assets,
}: Props) {
  const { t, lang } = useI18n();
  const [quantity, setQuantity] = useState(1);
  const botanical = style === "botanical";
  const campaign = botanical ? botanicalCampaign(product.slug) : null;
  const variant: FlexitolVariant = style === "botanical" || style === "peaks" ? "aqua" : style;
  const kapiva = product.brand === "kapiva";
  const allowQuantity = (campaignLayout || botanical || kapiva) && salesOpen;
  const isAr = lang === "ar";
  const edition = campaignLayout ? productCampaign(product.brand, product.slug) : undefined;
  const details = campaignLayout ? campaignDetails(product.brand, product.slug, isAr) : undefined;
  const isAqua = variant === "aqua";
  const isQuick = variant === "quick";
  const pick = (en: unknown, ar: unknown) =>
    isAr && typeof ar === "string" && ar ? ar : typeof en === "string" ? en : "";

  const name = pick(product.name, product.nameAr);
  const category = pick(product.category, product.categoryAr);
  const shortDesc = pick(product.shortDescription, product.shortDescriptionAr);
  const longDesc = pick(product.longDescription, product.longDescriptionAr);
  const usage = pick(product.usage, product.usageAr);
  const savedBenefits = (
    isAr && product.benefitsAr?.length ? product.benefitsAr : product.benefits ?? []
  ).filter(Boolean);
  const savedIngredients = (
    isAr && product.ingredientsAr?.length ? product.ingredientsAr : product.ingredients ?? []
  ).filter(Boolean);
  const brandName = isAr ? meta.nameAr : meta.name;
  const benefits = campaignLayout
    ? (savedBenefits.length ? savedBenefits : details?.benefits ?? [])
      .flatMap(item => item.split(/\s+\|\s+/)).filter(Boolean)
    : savedBenefits;
  const normalizedIngredients = campaignLayout ? campaignIngredients(savedIngredients, isAr) : savedIngredients;
  const ingredients = !normalizedIngredients.length && details?.ingredients
    ? campaignIngredients(details.ingredients, isAr)
    : normalizedIngredients;
  // Several ABC pack sizes are part of the name only. Never infer a size for a kit.
  const labelledSize = botanical && !/\b(set|kit|pack)\b|\+/i.test(product.name)
    ? product.name.match(/\b\d+(?:[.,]\d+)?\s?(?:ml|g)\b/gi) : null;
  const size = landingSize(product.size || (labelledSize?.length === 1 ? labelledSize[0] : ""), lang);

  const highlightBanner = assets?.highlights?.[0] ?? "";
  const benefitImages = assets?.benefits ?? [];
  const ingredientBanner = assets?.ingredients?.[0] ?? "";
  const stepImages = assets?.howToUse ?? [];
  const reviewImages = assets?.reviews ?? [];

  const savedSteps = usageSteps(usage);
  if (campaignLayout && /^(how to use|كيفية الاستخدام|كيف تستعمل|طريقة الاستخدام)[:：]?$/i.test(savedSteps[0])) {
    savedSteps.shift();
  }
  const steps = !savedSteps.length && details?.usage ? usageSteps(details.usage) : savedSteps;
  // Kapiva packs can have more photos than benefits. Keep extra photos in
  // the gallery instead of creating numbered chapters without captions.
  const cards: Card[] = Array.from(
    { length: kapiva ? benefits.length : Math.max(benefits.length, benefitImages.length) },
    (_, i) => ({ image: benefitImages[i] ?? "", ...splitLead(benefits[i] ?? "") }),
  );
  const hasBenefits = cards.length > 0;
  const hasIngredients = ingredientBanner !== "" || ingredients.length > 0;
  // The gallery already shows the routine photo. Avoid an empty instructions
  // column when that language has no directions for this product.
  const hasUsage = steps.length > 0 || (!botanical && stepImages.length > 0);
  const hasDescription = longDesc.trim() !== "";

  const price = typeof product.price === "number" ? product.price : 0;
  const originalPrice =
    typeof product.originalPrice === "number" ? product.originalPrice : null;
  // Unified savings guard, shared by the hero price and the phone bar:
  // finite, positive prices only, original strictly above current.
  const hasDiscount =
    !priceHidden && Number.isFinite(price) && price > 0 &&
    originalPrice !== null && Number.isFinite(originalPrice) && originalPrice > price;
  const stock = STOCK[product.stockStatus] ?? STOCK.in_stock;
  const view: View = {
    product,
    quantity: allowQuantity ? quantity : undefined,
    meta,
    price,
    originalPrice,
    priceHidden,
    soldOut: product.stockStatus === "out_of_stock",
    stockKey: stock.key,
    stockCls: stock.cls,
    hasDiscount,
    discountPct:
      hasDiscount && originalPrice !== null
        ? Math.round((1 - price / originalPrice) * 100)
        : 0,
  };

  // The shared buy slot. Every campaign family that renders this fragment —
  // Flexitol aqua/routine/quick, Kapiva routine/quick, Kapiva Peaks (.kp-copy),
  // ABC botanical and the campaignLayout brands (Lafe's, Hartington,
  // Hualunhongli, Phytophar) — gets the membership badge exactly once,
  // immediately before the buy block and outside both price branches.
  const buy = (
    <>
      {product.isOfferRelease === true && (
        <div className="fx-offer">
          <LocalizedOfferBadge />
        </div>
      )}
      <BuyBlock view={view} full={isQuick} setQuantity={allowQuantity ? setQuantity : undefined} />
    </>
  );
  if (style === "peaks") {
    return (
      <div className="fx-shop fx-shop--peaks">
        <KapivaPeaks
          key={product.id}
          autoplay={autoplay}
          name={name} brand={brandName} size={size} sku={product.sku} category={category}
          shortDesc={shortDesc} longDesc={longDesc} usage={usage} ingredients={ingredients}
          benefits={benefits} images={images} assets={assets} buy={buy}
        />
        <ReviewsBlock productId={product.id} images={reviewImages} />
        {related.length > 0 && <Related meta={meta} related={related} />}
        <MobileBar view={view} />
      </div>
    );
  }

  const navItems = isAqua
    ? [
        campaignLayout && highlightBanner && { id: "highlights", label: t("landing.highlights.title") },
        hasBenefits && { id: "benefits", label: t("landing.nav.benefits") },
        hasDescription && { id: "description", label: t("product.description") },
        hasIngredients && { id: "ingredients", label: t("landing.nav.ingredients") },
        hasUsage && { id: "usage", label: t("product.usage") },
        { id: "reviews", label: t("landing.nav.reviews") },
      ].filter((item): item is { id: string; label: string } => Boolean(item))
    : [];

  return (
    <div className={`fx-shop fx-shop--${style}`} data-abc-tone={campaign?.tone} data-kapiva={kapiva || undefined}
      data-campaign={campaignLayout ? product.brand : undefined} data-tone={edition?.tone}
      data-wide-pack={campaign?.wide || undefined}>
      <section className="fx-hero">
        <div className="fx-inner fx-hero-grid">
          <div className="fx-hero-copy">
            <p className="fx-kicker">
              {brandName}
              {category ? ` / ${category}` : ""}
            </p>
            <h1>{name}</h1>
            {isAr && !product.categoryAr && product.category && (
              <p className="fx-latin">
                {meta.name}
                {product.category ? ` / ${product.category}` : ""}
              </p>
            )}
            {shortDesc && (
              <div className="fx-lead">
                <ProductDescription text={shortDesc} />
              </div>
            )}
            {buy}
            <Facts size={product.size ? size : ""} sku={product.sku} />
          </div>
          <FlexitolGallery
            images={images}
            alt={name}
            key={product.id}
            autoplay={autoplay}
            mode={botanical || campaignLayout ? "card" : GALLERY_MODE[variant]}
            botanical={botanical}
            campaignLayout={campaignLayout}
            cover={assets.hero?.[0]}
            seal={
              isAqua && !campaignLayout && size && !campaign?.wide && (!botanical || size.length <= 9)
                ? { value: size, label: t("product.size") }
                : null
            }
          />
        </div>
      </section>

      {isQuick && (
        <div className="fx-inner">
          <div className="fx-line" aria-hidden />
        </div>
      )}

      {isAqua && <SectionNav items={navItems} />}
      {isAqua && !campaignLayout && <FeatureStrip items={(benefits.length ? benefits : ingredients).slice(0, 3)} />}

      {variant === "routine" && hasUsage && <UsageBlock steps={steps} images={stepImages} />}
      {highlightBanner && (campaignLayout || kapiva ? (
        <section id="highlights" className="fx-block campaign-highlights">
          <div className="fx-inner fx-split">
            <img src={highlightBanner} alt="" loading="lazy" />
            <div>
              <Heading kicker={t("landing.highlights.title")} title={edition?.[lang] || name} />
              {kapiva && <Facts size={size} sku={product.sku} />}
              {edition && (edition.brand === "lafes" || edition.brand === "hualunhongli"
                ? shortDesc && <div className="campaign-caption"><ProductDescription text={shortDesc} /></div>
                : <p className="campaign-caption">{brandName} · {name}</p>)}
            </div>
          </div>
        </section>
      ) : <Highlights variant={variant} banner={highlightBanner} />)}
      {hasBenefits && (campaignLayout ? (
        <section id="benefits" className="fx-block campaign-benefits">
          <div className={`fx-inner${benefitImages.length ? " fx-split" : ""}`}>
            <div>
              <Heading kicker={brandName} title={t("product.benefits")} />
              <ul>{benefits.map((benefit, index) => (
                <li key={index}><span aria-hidden>{pad(index + 1)}</span>{benefit}</li>
              ))}</ul>
            </div>
            {!!benefitImages.length && <div className="campaign-photos">
              {benefitImages.map((image, i) => <img key={i} src={image} alt="" loading="lazy" />)}
            </div>}
          </div>
        </section>
      ) : <Benefits variant={style} cards={cards} />)}

      {!isQuick && hasDescription && (
        <DescriptionBlock variant={variant} text={longDesc} />
      )}
      {!isQuick && hasIngredients && (
        <IngredientsBlock banner={ingredientBanner} ingredients={ingredients} />
      )}
      {isAqua && hasUsage && <UsageBlock steps={steps} images={stepImages} />}

      {isQuick && (
        <div className="fx-inner fx-folds">
          {hasDescription && (
            <Fold id="description" title={t("product.description")}>
              <div className="fx-prose">
                <ProductDescription text={longDesc} />
              </div>
            </Fold>
          )}
          {hasIngredients && (
            <Fold id="ingredients" title={t("product.ingredients")}>
              <FormulaVisual
                banner={ingredientBanner}
                word={ingredients[0] ?? ""}
                alt={t("product.ingredients")}
              />
              <IngredientChips ingredients={ingredients} />
            </Fold>
          )}
          {hasUsage && (
            <Fold id="usage" title={t("product.usage")}>
              <Steps steps={steps} />
              {stepImages.length > 0 && <StepMedia images={stepImages} />}
            </Fold>
          )}
        </div>
      )}

      <ReviewsBlock productId={product.id} images={reviewImages} />
      <ClosingBand view={view} banner={botanical || campaignLayout ? assets.closing?.[0] : undefined}
        campaignName={campaignLayout ? name : undefined} />
      {related.length > 0 && <Related meta={meta} related={related} />}
      <MobileBar view={view} />
    </div>
  );
}
