# Storefront UI contract

Applies in EN/LTR and AR/RTL. Identify each mark within its own header, footer or sticky bar. A page can legitimately contain several home links and several partner images.

| Position | Source or visible text | Accessible identity and action |
| --- | --- | --- |
| Shared header, footer and gold sticky bar | `useBrandingLogo().data?.trim() || defaultLogo` from `@/assets/curemed-logo.png` | Image alt and link name `CureMed`, destination `/curemed` |
| Landing header or footer, flag missing or true | Same store image, even with valid legacy artwork | Same home action live |
| Landing header or footer, `showLogo === false` | Visible `CureMed` text, no image in that position | Same link name and home action live |
| Draft preview, either mode | Same image alt or visible text as live | Pass `/curemed` to LandingAnchor with preview enabled. Expect `aria-disabled="true"`, no href and no route change. Do not require link role on an inert anchor. |
| PartnersMenu preview | `useBrandingBrandCardLogo(brand.key).data?.trim() || brand.logo` | Selected `brand.name`, `/${brand.slug}`, follows focus and hover |
| Legacy home BrandTile | Trimmed card setting or existing getBrandLogo result | Partner alt and slug. Clones remain hidden from assistive technology. |
| Automatic landing brand section | Existing `brand.logo` with adjacent localized label | Decorative image alt stays empty. Partner link follows normal preview safety. |
| Manual landing brand cards | Existing editor-selected content | Preserve supplied titles and safe links |

No store position accepts caller-provided artwork, name or destination. Preserve dimensions and eager/lazy intent. Apply `brand-logo-img` and the conditional `brand-logo-img--remove-white` to store images. Keep the existing partner preview styling independent of source selection. Never resolve old landing logos as media for display.

Branding exposes Site logo, white background removal, Favicon and one Card logo per partner. Explain that the card applies to the partner menu and legacy home carousel, with built-in fallback. Header and footer editors each keep a localized image toggle explaining the CureMed text alternative. Neither offers replacement media. No changes to other fields or saved formats.
