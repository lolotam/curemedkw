import { localized, matchLocalDestination, type LandingFooter } from "@/lib/landingBuilder";
import { LandingAnchor } from "@/components/landing/LandingAnchor";
import { useI18n } from "@/lib/i18n";
import { BRAND_LIST, BRANDS } from "@/lib/brands";
import { Mail, Phone, MapPin } from "lucide-react";
import { StoreLogo } from "./StoreLogo";

const CUREMED_INSTAGRAM = "https://www.instagram.com/curemedkw/";

export function SiteFooter({ brand = "curemed", landing, preview = false }: {
  brand?: string; landing?: LandingFooter; preview?: boolean;
}) {
  const { t, lang } = useI18n();
  const brandMeta = Object.values(BRANDS).find((b) => b.themeAttr === brand);
  const brandName = brandMeta?.name ?? "Curemed";
  const seoText = brandMeta
    ? brandMeta.seo[lang as "en" | "ar"] ?? brandMeta.seo.en
    : t("about.body");
  const instagram = brandMeta?.instagram ?? CUREMED_INSTAGRAM;
  const instagramHandle = brandMeta?.instagramHandle
    ? `@${brandMeta.instagramHandle}`
    : `@${instagram.replace(/\/+$/, "").split("/").pop()}`;
  // The first enabled custom /about and /contact keep their saved position
  // and label; extra normalized duplicates are dropped and a default entry
  // is appended only for a destination no custom link covers.
  const seenLocal = new Set<"about" | "contact">();
  const infoLinks = (landing?.links ?? []).filter((link) => {
    if (!link.enabled || !link.href || !localized(link.title, lang)) return false;
    const kind = matchLocalDestination(link.href);
    if (kind === "about" || kind === "contact") {
      if (seenLocal.has(kind)) return false;
      seenLocal.add(kind);
    }
    return true;
  });
  return (
    <footer data-landing-footer={landing?.variant} className="border-t border-border/50 bg-muted/30 mt-10 md:mt-16 pb-[env(safe-area-inset-bottom)]">
      <div className="container py-8 md:py-12 grid gap-8 sm:grid-cols-2 md:grid-cols-4">
        <div className="space-y-3">
          <StoreLogo
            preview={preview}
            showImage={landing?.showLogo !== false}
            imgClassName="h-12 w-auto object-contain"
            width={240}
            height={96}
            loading="lazy"
          />
          <p className="text-sm text-muted-foreground max-w-xs">{localized(landing?.description, lang) || seoText}</p>
          {landing?.showSocial !== false && <LandingAnchor
            href={instagram}
            preview={preview}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`${brandName} on Instagram`}
            className="group inline-flex items-center gap-3 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
          >
            <span
              aria-hidden="true"
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-white shadow-md transition-transform duration-300 group-hover:scale-110"
              style={{
                background:
                  "radial-gradient(circle at 30% 110%, #fdf497 0%, #fdf497 5%, #fd5949 45%, #d6249f 60%, #285AEB 90%)",
              }}
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-6 w-6"
              >
                <rect x="2" y="2" width="20" height="20" rx="5" ry="5" />
                <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
                <line x1="17.5" y1="6.5" x2="17.51" y2="6.5" />
              </svg>
            </span>
            {instagramHandle}
          </LandingAnchor>}
        </div>
        {landing?.showBrands !== false && <div>
          <h4 className="font-semibold mb-3 text-sm">{t("nav.brands")}</h4>
          <ul className="space-y-2 text-sm text-muted-foreground">
            {BRAND_LIST.map((b) => (
              <li key={b.key}>
                <LandingAnchor href={`/${b.slug}`} preview={preview} className="hover:text-brand transition-colors">
                  {b.name}
                </LandingAnchor>
              </li>
            ))}
          </ul>
        </div>}
        {landing?.showContact !== false && <div>
          <h4 className="font-semibold mb-3 text-sm">{t("nav.contact")}</h4>
          <ul className="space-y-2 text-sm text-muted-foreground">
            <li className="flex items-start gap-2">
              <MapPin className="h-3.5 w-3.5 mt-0.5 shrink-0" />
              <span>Kuwait – Hawally – Tunis St – Grand Hyper Complex, Floor 2, Office 2</span>
            </li>
            <li className="flex items-center gap-2">
              <Phone className="h-3.5 w-3.5" />
              <a href={preview ? undefined : "tel:+96560003759"} aria-disabled={preview || undefined}
                className="hover:text-brand transition-colors">+965 6000 3759</a>
            </li>
            <li className="flex items-center gap-2">
              <Mail className="h-3.5 w-3.5" />
              <a href={preview ? undefined : "mailto:info@curemed.com"} aria-disabled={preview || undefined}
                className="hover:text-brand transition-colors">info@curemed.com</a>
            </li>
          </ul>
        </div>}
        <div>
          <h4 className="font-semibold mb-3 text-sm">{brandName}</h4>
          <ul className="space-y-2 text-sm text-muted-foreground">
            {landing ? <>
              {/* Custom /about and /contact stay in place with their label
                  (first enabled match only); defaults fill in only the
                  missing destination, exactly once. */}
              {infoLinks.map((link) => (
                <li key={link.id}><LandingAnchor href={link.href} preview={preview} className="hover:text-brand">
                  {localized(link.title, lang)}
                </LandingAnchor></li>
              ))}
              {!seenLocal.has("about") && <li><LandingAnchor href="/about" preview={preview} className="hover:text-brand">{t("nav.about")}</LandingAnchor></li>}
              {!seenLocal.has("contact") && <li><LandingAnchor href="/contact" preview={preview} className="hover:text-brand">{t("nav.contact")}</LandingAnchor></li>}
            </> : <>
              <li><LandingAnchor href="/curemed" preview={preview} className="hover:text-brand">{t("nav.home")}</LandingAnchor></li>
              <li><LandingAnchor href="/about" preview={preview} className="hover:text-brand">{t("nav.about")}</LandingAnchor></li>
              <li><LandingAnchor href="/contact" preview={preview} className="hover:text-brand">{t("nav.contact")}</LandingAnchor></li>
            </>}
            <li><LandingAnchor href="/privacy-policy" preview={preview} className="hover:text-brand">{t("nav.privacyPolicy")}</LandingAnchor></li>
            <li><LandingAnchor href="/terms-of-service" preview={preview} className="hover:text-brand">{t("nav.termsOfService")}</LandingAnchor></li>
          </ul>
        </div>
      </div>
      <div className="border-t border-border/50 py-4">
        <div className="container text-center text-xs text-muted-foreground">
          © {new Date().getFullYear()} {brandName}. {t("footer.rights")}
        </div>
        <div className="container mt-1 text-center text-xs text-muted-foreground">
          {t("footer.mohLicense")}
        </div>
      </div>
    </footer>
  );
}
