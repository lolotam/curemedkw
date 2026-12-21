import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, CreditCard, Loader2, Palette, Save, ShoppingCart, TriangleAlert } from "lucide-react";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { toast } from "sonner";
import { useI18n } from "@/lib/i18n";
import { qk, useSiteSetting, useUpdateSiteSetting } from "@/lib/db";
import { PAGE_STYLE_KEYS, PAGE_STYLES, type PageStyle, type ShopPage } from "@/lib/pageStyles";
import { cn } from "@/lib/utils";

/* ============================================================
 * Admin — Page Styles (branding_cart_page_style / branding_checkout_page_style)
 * Two independent settings: cart and checkout each pick a design and
 * save separately. Unknown saved values are shown untouched until the
 * admin explicitly picks a style and saves.
 * ============================================================ */

const EN = {
  title: "Page styles",
  subtitle: "Choose and save a design for each page. You can mix styles or use the same one for both.",
  cartSection: "Cart page",
  cartDescription: "What shoppers see before starting checkout.",
  checkoutSection: "Checkout page",
  checkoutDescription: "The order form and summary used to complete the purchase.",
  styleDefaultName: "Default",
  styleDefaultHint: "Open checkout directly when shoppers select the cart.",
  checkoutDefault: "The original checkout form with colorful sections.",
  checkoutOasis: "Expandable sections for contact, delivery and payment.",
  checkoutExpress: "A three-step form with a progress indicator.",
  styleCoastName: "Coast",
  styleCoastHint: "Calm teal tones with the Kuwait skyline on a single page.",
  styleOasisName: "Oasis",
  styleOasisHint: "Olive and cream cards with botanical imagery.",
  styleExpressName: "Express",
  styleExpressHint: "Compact rows with a navy order summary.",
  saveCart: "Save cart page style",
  saveCheckout: "Save checkout page style",
  saved: "Saved",
  currently: "Currently in use",
  saveFailed: "Save failed",
  loadFailed: "Couldn't load the saved style.",
  unknownTitle: "Unrecognized saved style",
  unknownBody: "The storefront uses Default until you choose and save a supported design.",
  savedToastCart: "Cart page style saved",
  savedToastCheckout: "Checkout page style saved",
} as const;

type StrKey = keyof typeof EN;

const AR: Record<StrKey, string> = {
  title: "تصاميم الصفحات",
  subtitle: "اختر تصميماً مستقلاً لصفحة السلة وصفحة إتمام الطلب، ويُحفظ كل اختيار على حدة.",
  cartSection: "صفحة السلة",
  cartDescription: "ما يراه المتسوق قبل بدء إتمام الشراء.",
  checkoutSection: "صفحة إتمام الطلب",
  checkoutDescription: "نموذج الطلب والملخص المستخدمان لإتمام الشراء.",
  styleDefaultName: "الافتراضي",
  styleDefaultHint: "الانتقال مباشرةً إلى إتمام الطلب عند فتح السلة.",
  checkoutDefault: "نموذج إتمام الطلب الأصلي بأقسامه الملوّنة.",
  checkoutOasis: "أقسام قابلة للفتح لبيانات التواصل والتوصيل والدفع.",
  checkoutExpress: "نموذج من ثلاث خطوات مع مؤشر للتقدّم.",
  styleCoastName: "الساحل",
  styleCoastHint: "درجات تركوازية هادئة مع أفق الكويت في صفحة واحدة.",
  styleOasisName: "الواحة",
  styleOasisHint: "بطاقات بالزيتوني والكريمي مع خلفية نباتية.",
  styleExpressName: "السريع",
  styleExpressHint: "صفوف مختصرة مع ملخص طلب باللون الكحلي.",
  saveCart: "حفظ تصميم صفحة السلة",
  saveCheckout: "حفظ تصميم صفحة إتمام الطلب",
  saved: "تم الحفظ",
  currently: "قيد الاستخدام حالياً",
  saveFailed: "فشل الحفظ",
  loadFailed: "تعذّر تحميل التصميم المحفوظ.",
  unknownTitle: "تصميم غير معروف",
  unknownBody: "يعرض المتجر التصميم الافتراضي لحين اختيار تصميم وحفظه.",
  savedToastCart: "تم حفظ تصميم صفحة السلة",
  savedToastCheckout: "تم حفظ تصميم صفحة إتمام الطلب",
};

const STYLE_TEXT: Record<PageStyle, { name: StrKey; hint: StrKey }> = {
  default: { name: "styleDefaultName", hint: "styleDefaultHint" },
  coast: { name: "styleCoastName", hint: "styleCoastHint" },
  oasis: { name: "styleOasisName", hint: "styleOasisHint" },
  express: { name: "styleExpressName", hint: "styleExpressHint" },
};

const CHECKOUT_HINTS: Partial<Record<PageStyle, StrKey>> = {
  default: "checkoutDefault", oasis: "checkoutOasis", express: "checkoutExpress",
};

const KNOWN_STYLES = PAGE_STYLES as readonly string[];

/* ---------- Compact thumbnails (decorative, direction-neutral SVG) ---------- */

function ThumbDefault({ uid }: { uid: string }) {
  const g = `${uid}-g`;
  return (
    <svg viewBox="0 0 120 64" aria-hidden="true" className="h-full w-full">
      <defs>
        <linearGradient id={g} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#0ea5e9" />
          <stop offset="0.5" stopColor="#8b5cf6" />
          <stop offset="1" stopColor="#ec4899" />
        </linearGradient>
      </defs>
      <rect width="120" height="64" fill="#ffffff" />
      <rect width="120" height="26" fill={`url(#${g})`} />
      <rect x="10" y="7" width="52" height="5" rx="2.5" fill="#ffffff" opacity="0.9" />
      <rect x="10" y="16" width="34" height="3.5" rx="1.75" fill="#ffffff" opacity="0.6" />
      <rect x="10" y="33" width="30" height="13" rx="3" fill="#dbeafe" />
      <rect x="46" y="36" width="34" height="3.5" rx="1.75" fill="#cbd5e1" />
      <rect x="46" y="42" width="22" height="3" rx="1.5" fill="#e2e8f0" />
      <rect x="10" y="50" width="30" height="10" rx="3" fill="#ede9fe" />
      <rect x="46" y="53" width="26" height="3" rx="1.5" fill="#cbd5e1" />
      <rect x="80" y="48" width="30" height="10" rx="5" fill={`url(#${g})`} />
      <path
        d="M90 53h10m0 0-3.2-3.2M100 53l-3.2 3.2"
        stroke="#ffffff"
        strokeWidth="1.6"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ThumbCoast({ uid }: { uid: string }) {
  const g = `${uid}-g`;
  return (
    <svg viewBox="0 0 120 64" aria-hidden="true" className="h-full w-full">
      <defs>
        <linearGradient id={g} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#c7eef1" />
          <stop offset="0.6" stopColor="#e3f6f3" />
          <stop offset="1" stopColor="#eef9f7" />
        </linearGradient>
      </defs>
      <rect width="120" height="64" fill="#f4f9fa" />
      <rect width="120" height="28" fill={`url(#${g})`} />
      {/* Kuwait skyline silhouette */}
      <rect x="4" y="15" width="7" height="13" fill="#00807e" opacity="0.3" />
      <rect x="13" y="10" width="6" height="18" fill="#006b74" opacity="0.45" />
      <path d="M24 28V6" stroke="#006b74" strokeWidth="1.5" />
      <ellipse cx="24" cy="9" rx="2.8" ry="3.2" fill="#006b74" />
      <ellipse cx="24" cy="15.5" rx="2" ry="2.4" fill="#00807e" opacity="0.8" />
      <rect x="30" y="13" width="8" height="15" fill="#006b74" opacity="0.5" />
      <rect x="40" y="17" width="9" height="11" fill="#00807e" opacity="0.38" />
      <rect x="51" y="20" width="10" height="8" fill="#006b74" opacity="0.28" />
      <rect x="63" y="22" width="12" height="6" fill="#00807e" opacity="0.2" />
      <rect x="10" y="5" width="44" height="6" rx="3" fill="#113751" opacity="0.85" />
      <rect x="10" y="15" width="30" height="3" rx="1.5" fill="#506b79" opacity="0.55" />
      {/* Single-page card */}
      <rect x="10" y="34" width="100" height="24" rx="4" fill="#ffffff" stroke="#dce7ea" />
      <rect x="15" y="39" width="14" height="12" rx="2.5" fill="#e1f4f2" />
      <rect x="33" y="40" width="34" height="3.5" rx="1.75" fill="#c6d8dd" />
      <rect x="33" y="46" width="24" height="3" rx="1.5" fill="#dce7ea" />
      <rect x="15" y="55" width="12" height="8" rx="2.5" fill="#e1f4f2" />
      <rect x="33" y="57" width="28" height="3" rx="1.5" fill="#dce7ea" />
      <rect x="76" y="48" width="26" height="8" rx="4" fill="#006d72" />
    </svg>
  );
}

function ThumbOasis({ uid }: { uid: string }) {
  return (
    <svg viewBox="0 0 120 64" aria-hidden="true" className="h-full w-full">
      <rect width="120" height="64" fill="#faf8ef" />
      <rect width="120" height="26" fill="#1a3c2d" />
      <ellipse cx="92" cy="10" rx="11" ry="4.5" transform="rotate(-28 92 10)" fill="#537441" opacity="0.85" />
      <ellipse cx="105" cy="18" rx="9" ry="3.6" transform="rotate(18 105 18)" fill="#537441" opacity="0.6" />
      <ellipse cx="80" cy="20" rx="7" ry="3" transform="rotate(-12 80 20)" fill="#daecb5" opacity="0.45" />
      <rect x="10" y="5" width="22" height="2.5" rx="1.25" fill="#daecb5" />
      <rect x="10" y="11" width="42" height="6" rx="2" fill="#fffcef" opacity="0.92" />
      {/* Botanical product cards */}
      <rect x="10" y="32" width="46" height="15" rx="2.5" fill="#fffef8" stroke="#dedfcd" />
      <circle cx="19" cy="39.5" r="4.5" fill="#e9efd9" />
      <circle cx="19" cy="39.5" r="1.8" fill="#537441" />
      <rect x="27" y="36" width="24" height="3" rx="1.5" fill="#c9ccb4" />
      <rect x="27" y="41" width="18" height="2.5" rx="1.25" fill="#dedfcd" />
      <rect x="62" y="32" width="46" height="15" rx="2.5" fill="#fffef8" stroke="#dedfcd" />
      <circle cx="71" cy="39.5" r="4.5" fill="#e9efd9" />
      <circle cx="71" cy="39.5" r="1.8" fill="#537441" />
      <rect x="79" y="36" width="24" height="3" rx="1.5" fill="#c9ccb4" />
      <rect x="79" y="41" width="18" height="2.5" rx="1.25" fill="#dedfcd" />
      {/* Accordion fold row */}
      <rect x="10" y="51" width="98" height="9" rx="2.5" fill="#fffef8" stroke="#dedfcd" />
      <rect x="14" y="54" width="26" height="3" rx="1.5" fill="#c9ccb4" />
      <path d="M99 54.5l3 3-3 3" stroke="#537441" strokeWidth="1.4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ThumbExpress({ uid }: { uid: string }) {
  return (
    <svg viewBox="0 0 120 64" aria-hidden="true" className="h-full w-full">
      <rect width="120" height="64" fill="#eff2ff" />
      <rect width="120" height="26" fill="#142659" />
      <path d="M56 0h13L49 26H36Z" fill="#ffffff" opacity="0.07" />
      <path d="M76 0h13L69 26H56Z" fill="#ffffff" opacity="0.05" />
      <rect x="8" y="5" width="12" height="12" rx="4" transform="rotate(-8 14 11)" fill="#d4fa62" />
      <path d="M14 7.5l-2.4 4h2.2l-1.6 3.6 4-4.8h-2.2l1.6-2.8Z" fill="#12245c" />
      <rect x="26" y="8" width="40" height="6" rx="2" fill="#ffffff" opacity="0.92" />
      <rect x="26" y="17" width="26" height="3" rx="1.5" fill="#c7d6ff" opacity="0.8" />
      {/* Steps */}
      <circle cx="14" cy="36" r="3" fill="#d4fa62" />
      <circle cx="24" cy="36" r="3" fill="#ffffff" opacity="0.45" />
      <circle cx="34" cy="36" r="3" fill="#ffffff" opacity="0.22" />
      <rect x="42" y="34" width="30" height="3.5" rx="1.75" fill="#dae1fa" />
      {/* Ticket summary */}
      <rect x="10" y="42" width="100" height="18" rx="4" fill="#1e3ca5" />
      <rect x="10" y="42" width="100" height="4" fill="#1e3ca5" />
      <path d="M14 49h40" stroke="#ffffff" opacity="0.35" strokeWidth="1.2" strokeDasharray="3 3" />
      <rect x="16" y="52" width="30" height="3" rx="1.5" fill="#edf1ff" opacity="0.55" />
      <rect x="16" y="56.5" width="20" height="2.5" rx="1.25" fill="#edf1ff" opacity="0.35" />
      <rect x="82" y="51" width="24" height="7" rx="3.5" fill="#d4fa62" />
    </svg>
  );
}

const THUMBS: Record<PageStyle, (props: { uid: string }) => React.ReactElement> = {
  default: ThumbDefault,
  coast: ThumbCoast,
  oasis: ThumbOasis,
  express: ThumbExpress,
};

/* ---------- One independent card per shop page ---------- */

function PageStyleCard({ page }: { page: ShopPage }) {
  const { lang } = useI18n();
  const t = React.useCallback((key: StrKey) => (lang === "ar" ? AR[key] : EN[key]), [lang]);

  const { data: saved, isLoading, isError, error } = useSiteSetting<unknown>(PAGE_STYLE_KEYS[page], "default");
  const { mutateAsync, isPending } = useUpdateSiteSetting();

  const client = useQueryClient();
  const [draft, setDraft] = React.useState<PageStyle | null>(null);
  const choice = draft ?? saved;
  const [savingError, setSavingError] = React.useState<string | null>(null);

  const section = page === "cart" ? t("cartSection") : t("checkoutSection");
  const description = page === "cart" ? t("cartDescription") : t("checkoutDescription");
  const saveLabel = page === "cart" ? t("saveCart") : t("saveCheckout");

  const savedIsKnown = typeof saved === "string" && KNOWN_STYLES.includes(saved);
  const dirty = draft !== null && draft !== saved;
  const disabled = isLoading || isError || isPending || !dirty;

  const save = async () => {
    if (disabled || !draft) return;
    try {
      await mutateAsync({ key: PAGE_STYLE_KEYS[page], value: draft });
      client.setQueryData(qk.siteSetting(PAGE_STYLE_KEYS[page]), draft);
      setDraft(current => current === draft ? null : current);
      setSavingError(null);
      toast.success(page === "cart" ? t("savedToastCart") : t("savedToastCheckout"));
    } catch (err) {
      const message = err instanceof Error && err.message ? err.message : t("saveFailed");
      setSavingError(message);
      toast.error(t("saveFailed"));
    }
  };

  return (
    <Card className="mb-6 p-4 md:p-5">
      <div className="mb-4 flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand/10 text-brand">
          {page === "cart" ? <ShoppingCart className="h-5 w-5" /> : <CreditCard className="h-5 w-5" />}
        </span>
        <div className="min-w-0">
          <h2 className="text-base font-semibold leading-tight">{section}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
        </div>
      </div>

      {isError ? (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {t("loadFailed")} {(error as Error | null)?.message}
          </span>
        </div>
      ) : (
        <>
          <RadioGroup
            dir={lang === "ar" ? "rtl" : "ltr"}
            aria-label={section}
            value={typeof choice === "string" && KNOWN_STYLES.includes(choice) ? choice : ""}
            onValueChange={(value) => {
              const next = PAGE_STYLES.find(style => style === value);
              if (next) setDraft(next === saved && !isPending ? null : next);
              setSavingError(null);
            }}
            disabled={isLoading}
            className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
          >
            {PAGE_STYLES.map((style) => {
              const Thumb = THUMBS[style];
              const selected = choice === style;
              return (
                <Label
                  key={style}
                  htmlFor={`${page}-style-${style}`}
                  className={cn(
                    "flex cursor-pointer flex-col gap-2.5 rounded-xl border bg-background p-3 transition-colors",
                    "hover:border-brand/40 hover:bg-brand-soft/30",
                    "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-1",
                    selected && "border-brand bg-brand-soft/40 ring-1 ring-brand/30",
                  )}
                >
                  <div className="flex flex-1 items-start gap-2.5">
                    <RadioGroupItem value={style} id={`${page}-style-${style}`} className="mt-0.5" />
                    <div className="min-w-0">
                      <span className="block text-sm font-semibold leading-tight">{t(STYLE_TEXT[style].name)}</span>
                      <span className="mt-0.5 block text-xs font-normal text-muted-foreground">
                        {t((page === "checkout" ? CHECKOUT_HINTS[style] : undefined) ?? STYLE_TEXT[style].hint)}
                      </span>
                    </div>
                  </div>
                  <div className="h-20 w-full overflow-hidden rounded-md border border-border/60">
                    <Thumb uid={`${page}-${style}`} />
                  </div>
                </Label>
              );
            })}
          </RadioGroup>

          {!isLoading && !savedIsKnown && (
            <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <p>
                <span className="font-semibold">{t("unknownTitle")}</span>{" "}
                <code className="break-all rounded bg-amber-500/15 px-1 font-mono">{String(saved)}</code> — {t("unknownBody")}
              </p>
            </div>
          )}
        </>
      )}

      {savingError && (
        <p role="alert" className="mt-3 rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-xs font-medium text-destructive">
          {t("saveFailed")}: {savingError}
        </p>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t pt-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {!isError && savedIsKnown && (
            <span>
              {t("currently")}: <b className="font-semibold text-foreground">{t(STYLE_TEXT[saved as PageStyle].name)}</b>
            </span>
          )}
          {!isLoading && !isError && !isPending && !dirty && savedIsKnown && (
            <span className="inline-flex items-center gap-1 font-medium text-emerald-600">
              <Check className="h-3.5 w-3.5" /> {t("saved")}
            </span>
          )}
          {isLoading && (
            <span className="inline-flex items-center gap-1.5">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> …
            </span>
          )}
        </div>
        <Button
          type="button"
          size="sm"
          onClick={save}
          disabled={disabled}
          className="gap-1.5 bg-brand text-white hover:bg-brand/90"
        >
          {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          {saveLabel}
        </Button>
      </div>
    </Card>
  );
}

export default function AdminPageStyles() {
  const { lang } = useI18n();
  const t = React.useCallback((key: StrKey) => (lang === "ar" ? AR[key] : EN[key]), [lang]);

  return (
    <div className="w-full max-w-none p-3 sm:p-6 md:p-8">
      <AdminPageHeader
        eyebrow={lang === "ar" ? "الهوية البصرية" : "Branding"}
        eyebrowIcon={Palette}
        title={t("title")}
        subtitle={t("subtitle")}
        gradient="sky-violet-pink"
      />
      <PageStyleCard page="cart" />
      <PageStyleCard page="checkout" />
    </div>
  );
}
