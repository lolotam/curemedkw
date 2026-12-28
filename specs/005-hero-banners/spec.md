# Feature Specification: Homepage Hero Banners

**Branch**: `feat/005-hero-banners` | **Scope**: Owner-approved Phase 1, all ten banners | **Tier**: Medium

## User Scenarios & Testing

- **T1 — Responsive artwork:** An editor can provide a separate mobile image for a hero slide. A legacy slide without mobile art still uses its existing image; unsafe mobile media is not accepted. The rest of the landing page is unchanged.
- **T2 — Readable hero:** A visitor sees mobile art above live copy in a hero container at or below `42rem`, and desktop art alongside copy above that threshold. Switching slides shows only the active artwork, including its backdrop. Arabic and English titles, descriptions and CTAs fade up in sequence without a typewriter or flips. With reduced motion, the same content and actions are immediately available without animation.
- **T3 — Load the approved set:** An editor explicitly loads all ten approved desktop/mobile pairs with Arabic and English copy and valid destinations. An existing populated hero is replaced only after confirmation; cancel leaves it unchanged. Loading affects the working draft only. Saving the draft leaves the public page unchanged, and publication still requires its own explicit confirmed action.

## Requirements

- **FR-01 (T1):** Support optional mobile artwork for hero items only. Preserve single-image, video, image-only and catalog-backed slides.
- **FR-02 (T2):** Select art by hero container width, not viewport width. Do not mount inactive or alternate hero artwork, including backdrop artwork. Keep live copy readable and CTA operable in Arabic and English, with no animation under reduced motion.
- **FR-03 (T3):** Load exactly ten entries with twenty supplied WebP files and set the hero display limit to ten as part of this action, without changing defaults for other drafts. Use existing valid destinations and no sale or delivery promises. Leave other sections unchanged.
- **FR-04 (T1–T3):** Preserve CureMed store identity, pricing and price visibility, checkout/shipping holds and current release controls. No schema, permission, deployment or business-rule changes.

**Key entities:** Hero section, hero slide, desktop/mobile artwork pair, localized copy and CTA, draft, published snapshot.

## Success Criteria

- **SC-01:** All ten pairs can be seen in the isolated published preview; each uses the matching crop at the two widths, with no inactive artwork displayed or loaded by the hero.
- **SC-02:** Arabic and English show complete live text and working CTA links at mobile and desktop widths; reduced motion shows the same content without animation. Existing single-image, video, image-only and catalog-backed slides still work.
- **SC-03:** In an isolated editor session, canceling replacement preserves the previous draft. Confirming load and separately saving leaves the published snapshot unchanged; only confirmed publication updates it. All ten entries survive save and publish.

## Assumptions

Use the supplied approved artwork and existing catalog destinations; the pack is not a new offer, price, shipment commitment or automatic homepage change. See [plan](plan.md) and [tasks](tasks.md).
