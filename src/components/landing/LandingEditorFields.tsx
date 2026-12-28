import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ExternalLink, Trash2, Upload } from "lucide-react";
import { Link } from "react-router-dom";
import { HiggsfieldBanner } from "@/components/admin/HiggsfieldBanner";
import { Button } from "@/components/ui/button";
import { type Product } from "@/lib/db";
import { useI18n } from "@/lib/i18n";
import {
  AUTOMATIC_SECTIONS, PRODUCT_SECTIONS, PRODUCT_SHELVES, copy, defaultLandingLimit, findLandingProduct,
  instagramReelLink, isLandingInterval, isLandingLimit, isLandingPlainText, landingProductPath, landingUsesAutomatic,
  localized, resolveLandingItemProduct,
  safeLandingLink, safeLandingMedia, type LandingFooter, type LandingHeader, type LandingItem, type LandingLink,
  type LandingSection, type LandingText, type LandingTheme,
} from "@/lib/landingBuilder";
import { heroBanners } from "@/lib/heroBanners";
import { uploadLandingMedia } from "@/lib/landingStore";
import { LandingPreviewContext } from "@/components/landing/LandingPreviewContext";
import { useLandingMedia } from "@/components/landing/useLandingMedia";

import { reorder, useBuilderText } from "./landingEditorUtils";

export function MoveControls({ index, count, move, name }: {
  index: number; count: number; move: (delta: number) => void; name?: string;
}) {
  const t = useBuilderText();
  return <div className="lb-editor-move">
    <Button type="button" size="icon" variant="ghost" disabled={index === 0} onClick={() => move(-1)}
      aria-label={[t("Move up", "حرّك لأعلى"), name].filter(Boolean).join(" · ")}><ArrowUp size={15} /></Button>
    <Button type="button" size="icon" variant="ghost" disabled={index >= count - 1} onClick={() => move(1)}
      aria-label={[t("Move down", "حرّك لأسفل"), name].filter(Boolean).join(" · ")}><ArrowDown size={15} /></Button>
  </div>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="lb-editor-field"><span>{label}</span>{children}</label>;
}

function TextPair({ label, value, change, multiline = false }: {
  label: string; value?: LandingText; change: (value: LandingText) => void; multiline?: boolean;
}) {
  return <fieldset className="lb-editor-pair">
    <legend>{label}</legend>
    {(["en", "ar"] as const).map((lang) => {
      const title = `${label} · ${lang === "en" ? "English" : "العربية"}`;
      const props = {
        maxLength: multiline ? 4000 : 250,
        dir: lang === "en" ? "ltr" as const : "rtl" as const,
        value: value?.[lang] ?? "",
        "aria-invalid": !isLandingPlainText(value?.[lang] ?? ""),
        onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
          change({ ...(value ?? copy("", "")), [lang]: event.target.value }),
      };
      return <Field key={lang} label={title}>{multiline ? <textarea rows={3} {...props} /> : <input {...props} />}</Field>;
    })}
  </fieldset>;
}

export function Toggle({ label, checked, change }: { label: string; checked: boolean; change: (value: boolean) => void }) {
  return <label className="lb-editor-check"><input type="checkbox" checked={checked} onChange={(event) => change(event.target.checked)} />{label}</label>;
}

function MediaSample({ value, video }: { value?: string; video?: boolean }) {
  const src = useLandingMedia(value);
  if (!src) return null;
  return video ? <video controls playsInline preload="none" src={src} /> : <img src={src} alt="" />;
}

function MediaField({ title, value, change, video = false }: {
  title: string; value?: string; change: (value: string) => void; video?: boolean;
}) {
  const t = useBuilderText();
  const [status, setStatus] = useState<"uploading" | "failed">();
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  async function upload(file: File | undefined) {
    if (!file) return;
    setStatus("uploading");
    try {
      const result = await uploadLandingMedia(file);
      if (active.current) {
        change(result);
        setStatus(undefined);
      }
    } catch {
      if (active.current) setStatus("failed");
    }
  }
  const invalid = !!value && !safeLandingMedia(value);
  return <div className="lb-editor-media">
    <Field label={title}>
      <input dir="ltr" maxLength={2048} value={value ?? ""} placeholder="https://…" disabled={status === "uploading"}
        aria-invalid={invalid} onChange={(event) => change(event.target.value)} />
    </Field>
    <div className="lb-editor-media-row">
      <LandingPreviewContext.Provider value><MediaSample value={value} video={video} /></LandingPreviewContext.Provider>
      <label className="lb-editor-upload">
        <Upload size={16} />{status === "uploading" ? t("Uploading…", "جارٍ الرفع…") : t("Upload file", "ارفع ملف")}
        <input type="file" disabled={status === "uploading"} accept={video ? "video/mp4,video/webm" : "image/jpeg,image/png,image/webp,image/avif,image/gif"}
          onChange={(event) => {
            void upload(event.currentTarget.files?.[0]);
            event.currentTarget.value = "";
          }} />
      </label>
      {value && <Button type="button" size="sm" variant="ghost" onClick={() => change("")} disabled={status === "uploading"}>
        {t("Clear media", "امسح الوسائط")}
      </Button>}
    </div>
    {invalid && <p role="alert">{t("Use a public HTTPS URL or upload a file.", "استخدم رابط HTTPS عام أو ارفع ملف.")}</p>}
    {status === "failed" && <p role="alert">{t("Upload failed. Check the file type and the 50 MB limit.", "فشل الرفع. راجع نوع الملف والحد الأقصى 50 ميغابايت.")}</p>}
  </div>;
}

function ProductPicker({ item, products, change, required }: {
  item: LandingItem; products: Product[]; change: (patch: Partial<LandingItem>) => void; required: boolean;
}) {
  const t = useBuilderText();
  const { lang } = useI18n();
  const [filter, setFilter] = useState("");
  const product = products.find(({ id }) => id === item.productId);
  const normalize = (value: string) => value.trim().toLocaleLowerCase();
  const filtered = products.filter((candidate) => candidate.id === item.productId ||
    [candidate.name, candidate.nameAr, candidate.sku, candidate.brand].some((value) => normalize(value).includes(normalize(filter))));
  const resolve = () => {
    const match = findLandingProduct(item.href ?? "", products);
    if (match) change({ productId: match.id, href: undefined });
  };
  const target = findLandingProduct(item.href ?? "", products);
  return <div className="lb-editor-product">
    <Field label={t("Search catalog", "ابحث في الكتالوج")}>
      <input value={filter} onChange={(event) => setFilter(event.target.value)} type="search" />
    </Field>
    <Field label={t("Catalog product", "منتج الكتالوج")}>
      <select value={item.productId ?? ""} aria-invalid={required && !resolveLandingItemProduct(item, products)}
        onChange={(event) => change({ productId: event.target.value || undefined })}>
        <option value="">{t("No product selected", "لم يتم اختيار منتج")}</option>
        {item.productId && !product && <option value={item.productId}>{t("Product unavailable", "المنتج غير متاح")}</option>}
        {filtered.map((candidate) => <option key={candidate.id} value={candidate.id}>
          {(lang === "ar" && candidate.nameAr) || candidate.name} · {candidate.brand}{candidate.sku ? ` · ${candidate.sku}` : ""}
        </option>)}
      </select>
    </Field>
    {target && <Button type="button" size="sm" variant="outline" onClick={resolve}>{t("Use product from link", "استخدم المنتج من الرابط")}</Button>}
    {product && <div className="lb-editor-original">
      {product.mainImage && <img src={product.mainImage} alt="" />}
      <Link to={`/admin/products/${encodeURIComponent(product.id)}`} target="_blank" rel="noopener noreferrer">
        {t("Edit original product", "عدّل المنتج الأصلي")} <ExternalLink size={14} />
      </Link>
      <Link to={landingProductPath(product)} target="_blank" rel="noopener noreferrer">
        {t("Open original product", "افتح المنتج الأصلي")} <ExternalLink size={14} />
      </Link>
    </div>}
  </div>;
}

function SectionItemFields({ item, section, products, change }: {
  item: LandingItem; section: LandingSection; products: Product[]; change: (patch: Partial<LandingItem>) => void;
}) {
  const t = useBuilderText();
  const reel = section.type === "reels";
  const reviews = section.type === "reviews";
  const productEnabled = PRODUCT_SECTIONS.includes(section.type);
  const product = resolveLandingItemProduct(item, products);
  const productRequired = PRODUCT_SHELVES.includes(section.type);
  const usesProductCard = productRequired || (product && !["hero", "films", "faq"].includes(section.type));
  const validHref = reel ? instagramReelLink(item.href) : safeLandingLink(item.href);
  return <>
    {productEnabled && <ProductPicker item={item} products={products} change={change} required={productRequired} />}
    {!reviews && <>
      <TextPair label={t("Title", "العنوان")} value={item.title} change={(title) => change({ title })} />
      <TextPair label={t("Description", "الوصف")} value={item.description} change={(description) => change({ description })} multiline />
      {!reel && !usesProductCard && <TextPair label={t("Link label", "اسم الرابط")} value={item.label} change={(label) => change({ label })} />}
      <Field label={reel ? t("Public Instagram reel URL", "رابط ريل عام على إنستغرام") : t("Destination or product URL", "الوجهة أو رابط المنتج")}>
        <input dir="ltr" maxLength={2048} value={item.href ?? ""} placeholder={reel ? "https://www.instagram.com/reel/…" : "/contact"}
          aria-invalid={!!item.href && !validHref} onChange={(event) => change({ href: event.target.value })} />
      </Field>
      {!["faq", "recent"].includes(section.type) && <>
        <MediaField title={reel ? t("Poster", "صورة الغلاف") : t("Image", "الصورة")} value={item.image} change={(image) => change({ image })} />
        {section.type === "hero" && <MediaField title={t("Mobile image", "صورة الموبايل")}
          value={item.mobile?.image} change={(image) => change({ mobile: image ? { image } : undefined })} />}
        {["hero", "films", "reels"].includes(section.type) && <MediaField title={t("Owned video", "فيديو تملكه")} video
          value={item.video} change={(video) => change({ video })} />}
        <HiggsfieldBanner productId={product?.id} referenceUrl={product?.mainImage} onSelect={(image) => change({ image })} />
      </>}
    </>}
  </>;
}

function NumberField({ label, value, fallback, min, max, validate, change }: {
  label: string; value?: number; fallback: number; min: number; max: number;
  validate: (value: number) => boolean; change: (value?: number) => void;
}) {
  const [cleared, setCleared] = useState(false);
  return <Field label={label}>
    <input type="number" min={min} max={max} step={1} value={cleared ? "" : value ?? fallback}
      aria-invalid={value !== undefined && !validate(value)}
      onChange={(event) => {
        const empty = event.target.value === "";
        setCleared(empty);
        change(empty ? undefined : event.target.valueAsNumber);
      }}
      onBlur={() => setCleared(false)} />
  </Field>;
}

export function SectionFields({ section, products, change }: {
  section: LandingSection; products: Product[]; change: (patch: Partial<LandingSection> | ((section: LandingSection) => Partial<LandingSection>)) => void;
}) {
  const t = useBuilderText();
  const { lang } = useI18n();
  const [activeId, setActiveId] = useState<string>();
  const current = section.items.find((item) => item.id === activeId) ?? section.items[0];
  const currentIndex = section.items.findIndex((item) => item.id === current?.id);
  const settings = (patch: Partial<LandingSection["settings"]>) => change({ settings: { ...section.settings, ...patch } });
  const automatic = landingUsesAutomatic(section);
  return <>
    <TextPair label={t("Section title", "عنوان القسم")} value={section.settings.title} change={(title) => settings({ title })} />
    <TextPair label={t("Section description", "وصف القسم")} value={section.settings.description} change={(description) => settings({ description })} multiline />
    {AUTOMATIC_SECTIONS.includes(section.type) && <Toggle label={t("Use section’s automatic content", "استخدم المحتوى التلقائي للقسم")}
      checked={automatic} change={(automatic) => settings({ automatic })} />}
    {section.type === "hero"
      ? <NumberField label={t("Slide duration in seconds (0 for manual)", "مدة الشريحة بالثواني (0 للتنقل اليدوي)")}
          min={0} max={30} fallback={0} validate={isLandingInterval}
          value={section.settings.interval} change={(interval) => settings({ interval })} />
      : <NumberField label={t("Maximum items shown", "الحد الأقصى للعناصر المعروضة")}
          min={1} max={24} fallback={defaultLandingLimit(section.type)} validate={isLandingLimit}
          value={section.settings.limit} change={(limit) => settings({ limit })} />}
    {!automatic && <div className="lb-editor-items">
      <div className="lb-editor-row">
        <h3>{t("Items", "العناصر")}</h3>
        {section.type === "hero" && <Button type="button" size="sm" variant="outline" onClick={() => {
          if (section.items.length && !window.confirm(t(
            "Replace all slides in this draft with the 10 banners? This will not save or publish the page.",
            "تستبدل كل الشرائح في المسودة بالبنرات العشرة؟ لن تُحفظ الصفحة أو تُنشر تلقائيًا.",
          ))) return;
          const items = heroBanners.map((banner) => ({ ...banner, id: crypto.randomUUID() }));
          change({ items, settings: { ...section.settings, limit: items.length } });
          setActiveId(items[0].id);
        }}>{t("Load 10 banners", "تحميل البنرات العشرة")}</Button>}
        <Button type="button" size="sm" variant="outline" disabled={section.items.length >= 60}
          onClick={() => {
            const item = { id: crypto.randomUUID() };
            change({ items: [...section.items, item] });
            setActiveId(item.id);
          }}>{t("Add item", "أضف عنصر")}</Button>
      </div>
      {section.type === "reviews" && <p>{t("Show approved reviews for all products or add products to filter the reviews.",
        "اعرض التقييمات المعتمدة لكل المنتجات أو أضف منتجات لتصفية التقييمات.")}</p>}
      {section.type === "recent" && <p>{t("Cards come from the visitor’s session history. Add products here to customize their cards.",
        "البطاقات من سجل الزيارة. أضف منتجات هنا لتخصيص بطاقاتها.")}</p>}
      {section.items.length > 0 && <Field label={t("Selected item", "العنصر المحدد")}>
        <select value={current?.id} onChange={(event) => setActiveId(event.target.value)}>
          {section.items.map((item, index) => <option key={item.id} value={item.id}>
            {index + 1}. {localized(item.title, lang) || products.find(({ id }) => item.productId === id)?.[lang === "ar" ? "nameAr" : "name"] || t("Untitled item", "عنصر بدون عنوان")}
          </option>)}
        </select>
      </Field>}
      {current && <>
        <div className="lb-editor-row">
          <MoveControls index={currentIndex} count={section.items.length} move={(delta) => change({ items: reorder(section.items, currentIndex, delta) })} />
          <Button type="button" size="sm" variant="ghost" onClick={() => {
            change({ items: section.items.filter((item) => item.id !== current.id) });
            setActiveId(section.items[currentIndex + 1]?.id ?? section.items[currentIndex - 1]?.id);
          }}><Trash2 size={15} />{t("Remove item", "احذف العنصر")}</Button>
        </div>
        <SectionItemFields key={current.id} item={current} section={section} products={products}
          change={(patch) => change((latest) => ({ items: latest.items.map((item) => item.id === current.id ? { ...item, ...patch } : item) }))} />
      </>}
    </div>}
  </>;
}

function LinkFields({ links, change }: { links: LandingLink[]; change: (links: LandingLink[]) => void }) {
  const t = useBuilderText();
  return <div className="lb-editor-items">
    <div className="lb-editor-row">
      <h3>{t("Links", "الروابط")}</h3>
      <Button type="button" variant="outline" size="sm" disabled={links.length >= 30} onClick={() => change([
        ...links, { id: crypto.randomUUID(), title: copy("", ""), href: "", enabled: true },
      ])}>{t("Add link", "أضف رابط")}</Button>
    </div>
    {links.map((link, index) => {
      const patch = (fields: Partial<LandingLink>) => change(links.map((current) => current.id === link.id ? { ...current, ...fields } : current));
      return <fieldset className="lb-editor-link" key={link.id}>
        <legend>{t("Link", "رابط")} {index + 1}</legend>
        <div className="lb-editor-row">
          <Toggle label={t("Visible", "ظاهر")} checked={link.enabled} change={(enabled) => patch({ enabled })} />
          <MoveControls index={index} count={links.length} move={(delta) => change(reorder(links, index, delta))} />
          <Button type="button" variant="ghost" size="icon" aria-label={t("Remove link", "احذف الرابط")}
            onClick={() => change(links.filter(({ id }) => id !== link.id))}><Trash2 size={16} /></Button>
        </div>
        <TextPair label={t("Link title", "عنوان الرابط")} value={link.title} change={(title) => patch({ title })} />
        <Field label={t("Link URL", "عنوان الرابط الإلكتروني")}>
          <input dir="ltr" value={link.href} maxLength={2048} aria-invalid={!!link.href && !safeLandingLink(link.href)}
            onChange={(event) => patch({ href: event.target.value })} />
        </Field>
      </fieldset>;
    })}
  </div>;
}

export function HeaderFields({ header, change }: {
  header: LandingHeader; change: (patch: Partial<LandingHeader>) => void;
}) {
  const t = useBuilderText();
  return <>
    <Field label={t("Header layout", "تصميم الترويسة")}>
      <select value={header.variant} onChange={(event) => change({ variant: event.target.value as LandingHeader["variant"] })}>
        <option value="classic">{t("Classic", "كلاسيكي")}</option>
        <option value="compact">{t("Compact", "مدمج")}</option>
        <option value="stacked">{t("Menu on second row", "القائمة في صف ثانٍ")}</option>
      </select>
    </Field>
    <Toggle label={t("Show logo", "اعرض الشعار")} checked={header.showLogo} change={(showLogo) => change({ showLogo })} />
    <p className="text-xs text-muted-foreground">
      {t("Toggles between the shared CureMed store logo image and the CureMed text label. The page cannot replace the store logo.",
        "يبدّل بين صورة شعار المتجر CureMed الموحّد وكلمة CureMed النصية. لا يمكن للصفحة استبدال شعار المتجر.")}
    </p>
    <Toggle label={t("Show navigation links", "اعرض روابط التنقل")} checked={header.showMenu} change={(showMenu) => change({ showMenu })} />
    <LinkFields links={header.links} change={(links) => change({ links })} />
  </>;
}

export function FooterFields({ footer, change }: {
  footer: LandingFooter; change: (patch: Partial<LandingFooter>) => void;
}) {
  const t = useBuilderText();
  return <>
    <Field label={t("Footer layout", "تصميم التذييل")}>
      <select value={footer.variant} onChange={(event) => change({ variant: event.target.value as LandingFooter["variant"] })}>
        <option value="columns">{t("Columns", "أعمدة")}</option>
        <option value="compact">{t("Compact", "مدمج")}</option>
      </select>
    </Field>
    <Toggle label={t("Show logo", "اعرض الشعار")} checked={footer.showLogo} change={(showLogo) => change({ showLogo })} />
    <p className="text-xs text-muted-foreground">
      {t("Toggles between the shared CureMed store logo image and the CureMed text label. The page cannot replace the store logo.",
        "يبدّل بين صورة شعار المتجر CureMed الموحّد وكلمة CureMed النصية. لا يمكن للصفحة استبدال شعار المتجر.")}
    </p>
    <TextPair label={t("Footer description", "وصف التذييل")} value={footer.description} change={(description) => change({ description })} multiline />
    <Toggle label={t("Show brands", "اعرض العلامات")} checked={footer.showBrands} change={(showBrands) => change({ showBrands })} />
    <Toggle label={t("Show contact details", "اعرض بيانات الاتصال")} checked={footer.showContact} change={(showContact) => change({ showContact })} />
    <Toggle label={t("Show social link", "اعرض رابط التواصل الاجتماعي")} checked={footer.showSocial} change={(showSocial) => change({ showSocial })} />
    <LinkFields links={footer.links} change={(links) => change({ links })} />
  </>;
}

export function ThemeFields({ theme, change }: { theme: LandingTheme; change: (patch: Partial<LandingTheme>) => void }) {
  const t = useBuilderText();
  return <>
    <Field label={t("Colour palette", "لوحة الألوان")}>
      <select value={theme.palette} onChange={(event) => change({ palette: event.target.value as LandingTheme["palette"] })}>
        <option value="teal">{t("Teal", "أخضر مزرق")}</option>
        <option value="rose">{t("Rose", "وردي")}</option>
        <option value="slate">{t("Slate blue", "أزرق رمادي")}</option>
      </select>
    </Field>
    <Field label={t("Headline type", "خط العناوين")}>
      <select value={theme.typography} onChange={(event) => change({ typography: event.target.value as LandingTheme["typography"] })}>
        <option value="editorial">{t("Editorial", "تحريري")}</option>
        <option value="sans">{t("Sans serif", "بلا زوائد")}</option>
      </select>
    </Field>
    <Field label={t("Section spacing", "المسافات بين الأقسام")}>
      <select value={theme.spacing} onChange={(event) => change({ spacing: event.target.value as LandingTheme["spacing"] })}>
        <option value="comfortable">{t("Comfortable", "متوسط")}</option>
        <option value="compact">{t("Compact", "مدمج")}</option>
        <option value="airy">{t("Airy", "واسع")}</option>
      </select>
    </Field>
  </>;
}
