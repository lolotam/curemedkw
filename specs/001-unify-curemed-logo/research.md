# Phase 0 — Storefront logo audit

Baseline `5593cf0` on 2026-12-23. Read-only inspection of `src/` covered logo assets, settings and consumers, navigation, layout composition, preview behavior, routes, CSS and test doubles. Paths below are relative to `src/`. This is source evidence, not a browser or deployment result.

## Decisions and alternatives

1. **Share the store mark.** A small `components/site/StoreLogo.tsx` can own the home action, name, image/text choice and white-background treatment. Three separate precedence chains already disagree. Patching only the header leaves the footer and sticky product bar wrong. Keep size, loading and placement specific to each call site.
2. **Keep preview inert.** Pass the same home destination through `components/landing/LandingAnchor.tsx`. It renders a router link live and an anchor without href marked disabled in preview. A plain link would violate the existing editor safety test. Keep independent text mode for each switch, since hiding the image already leaves a name visible.
3. **Separate partner selection.** Use the Card logo setting for the partner dropdown, matching legacy home tiles. Reusing either the obsolete header setting or global fallback could misidentify the selected partner. Keep automatic landing tiles on their existing catalog source.
4. **Retire controls, preserve data.** Remove obsolete inputs and misleading copy. Leaving editable inactive fields invites futile saves. Deleting keys or stripping valid media from saved documents would introduce unnecessary data loss. Keep validation and normalization intact.

## Findings by surface

| Source and location | Existing behavior and consequence |
| --- | --- |
| `components/site/SiteHeader.tsx:46-56,104-112` | Header prefers landing and URL-derived brand overrides, spells alt “Curemed”. Remove override lookup and prop. Keep location for active links and preserve mobile partner links. |
| `components/site/SiteHeader.tsx:240-301` | Desktop PartnersMenu changes on mouse enter and focus. BrandLogoPreview reads header → store → brand. Use trimmed card → brand only, retaining the selected brand label and slug. |
| `components/site/SiteFooter.tsx:15-41` | Unlinked image and text use brand name, brand pages bypass the global fallback and background option. Add a preview-aware home link. Keep brand metadata for description, Instagram, link heading and copyright separate from the mark. |
| `components/site/SiteLayout.tsx:23-27`, `pages/CuremedHome.tsx:39-88,112-120,320-355` | Defaults render shared header and themed footer. Home has pending, published and legacy paths. Legacy BrandTile reads Card logo then `lib/placeholder.ts:getBrandLogo` with hidden carousel clones. Preserve home organization metadata. |
| `components/landing/LandingPage.tsx:31-56,292-296`, `LandingPreviewContext.ts`, `useLandingMedia.ts` | Both render paths construct the same header/footer. Live injects them into SiteLayout, preview renders directly. Remove both logo media resolutions, including requests for legacy asset references. Retain section media resolution and automatic brand images from `lib/brands.ts` plus manual content. |
| `pages/BrandPage.tsx:82-94`, `pages/ProductDetail.tsx:59,156-213`, `lib/siteSeo.ts` | Brand JSON-LD uses the absolute catalog logo and brand name. Product JSON-LD uses the actual brand. Preserve canonical links, attribution and gallery. All rendered product layouts inherit SiteLayout. |
| `components/site/ProductLanding.tsx:107-118`, `lib/landingThemes.ts` | The `gold_landing` path (e.g. Kapiva) has an additional sticky logo using meta.logo, meta.name and partner slug. Change this one link, preserving section navigation, the lower partner link and purchase controls. |
| `components/site/FlexitolProductLanding.tsx:206-221,719`, `KapivaPeaks.tsx` | Section nav contains anchors only. Peaks has campaign images, no separate store mark. Keep variants, including botanical and shared shop styles, logo-free inside campaign content. |
| `components/site/OrderLayout.tsx:32`, `pages/Cart.tsx:20-26`, `pages/Checkout.tsx:301-308,827-851` | Coast, oasis and express wrap SiteLayout. Pending states and default checkout use SiteLayout directly. Default cart redirects to checkout, hidden cart routes return home. Preserve payment badges and holds. |
| `pages/Account.tsx`, `Auth.tsx`, `ResetPassword.tsx`, `OrderConfirmation.tsx`, `PaymentCallback.tsx` | Inherit SiteLayout when rendered. No new identity controls or changes to access, payment or callbacks. |
| `App.tsx`, `pages/CategoryPage.tsx`, `AboutUs.tsx`, `ContactUs.tsx`, `PrivacyPolicy.tsx`, `TermsOfService.tsx` | Shared layout covers information and category pages. Redirects, AuthCallback and NotFound have no additional logo to replace. |
| `pages/admin/AdminBranding.tsx:50-109`, `lib/adminText.ts` | Current two-logo instructions, main-page-only footer copy and per-brand header upload are obsolete. Replace with localized store and card guidance. Preserve preview, transparency option, favicon, loader and glass controls. |
| `components/landing/LandingEditorFields.tsx:305-324`, `landingEditorUtils.ts:28`, `pages/admin/AdminHomepageBuilder.tsx:87,149-155,288-313` | Remove only the two conditional logo MediaFields. Header/footer patches merge into the document. The builder reads normalized previews, validates saves and renders LandingPage in I18nPreview. Leave section media fields and validators alone. |
| `components/admin/AdminLayout.tsx`, `pages/admin/AdminLogin.tsx`, `components/site/BrandingHead.tsx` | Admin uses global image/default already. BrandingHead manages favicon and compression. AdminFlags, AdminLandingPageEditor and AdminLandingPages use catalog or card badges for identification. No storefront override here. |

## Compatibility and test implications

- `lib/db.ts:1198-1267` reads existing `site_settings` by key. Keep `branding_logo_url`, `branding_logo_remove_bg`, `branding_favicon_url` and `branding_brand_card_logo_${brand}`. Leave `branding_brand_logo_${brand}` dormant. Existing query cache handles logo refresh. No deletion, backfill, schema, policy or SQL change.
- `lib/landingBuilder.ts:287-315` normalizes version 1 documents, keeps valid legacy media and defaults each showLogo to true unless explicitly false. No change to format, storage, asset lifecycle or existing invalid-input handling.
- `index.css:430-441` defines transparent logo and light/dark blend classes. `components/landing/landing.css` sizes images under the header link. Keep those selectors and test narrow widths.
- `LandingPage.test.tsx` forwards custom slots and exercises inert links. `AdminHomepageBuilder.test.tsx` stubs LandingPage. `CuremedHome.test.tsx` stubs AutoScrollMarquee to null, so expose children to test real tiles. Cart, Checkout, OrderConfirmation, PaymentCallback and storefrontSeo tests stub SiteLayout. Use separate real-layout coverage. The SEO suite already mounts gold_landing and needs the branding hooks in its mock. FlexitolProductLanding tests already cover sections, media and holds.
