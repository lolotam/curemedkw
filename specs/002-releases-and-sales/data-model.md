# Phase 1 — Product selection

## Canonical field constraints

| Field | Definition |
| --- | --- |
| `products.is_offer_release` | Stored on `public.products`. Required boolean, NOT NULL, DEFAULT false. Existing rows start false. Supabase `products.Row` requires boolean, `Insert` and `Update` accept an optional boolean. Omission on update preserves the stored value. Explicit null is invalid. |
| `Product.isOfferRelease` | Application boolean mapped strictly via `r.is_offer_release === true`. Only literal `true` qualifies. Missing or null legacy input is `false`. Keep raw compatibility (`is_offer_release?: boolean`) on raw server input in `server/catalog.ts`, normalizing to boolean on `catalog()` output. Creating through the editor sends an explicit boolean. Serialize a partial update only when supplied, including `false`. |

No other persistent fields or relationships change. Each product ID has one selection and one existing brand. Neither Featured nor category, price, stock or theme implies membership. The partial index `idx_products_is_offer_release` indexes `(created_at, id) WHERE is_offer_release = true` to serve both membership filtering and the deterministic `created_at.asc,id.asc` sort order. It adds no uniqueness requirement.

## Transitions and isolation

- Off → on and on → off require an authorized save. Repeating either value is safe. Existing role checks remain authoritative. A failed row write leaves the last saved state visible to other readers and the editor dirty.
- **`AdminProductEditor` `offerReleaseEdit` state machine:**
  - Add `offerReleaseEdit?: boolean` to `FormState`.
  - Destructure **both** `offerReleaseEdit` and `isOfferRelease: _storedOfferRelease` out of `fields` before building the create `payload` or update `patch` so `BLANK()` defaults or stale drafts never clobber a newer saved value.
  - Derive the toggle checked state from `form.offerReleaseEdit ?? (isNew ? false : (existing?.isOfferRelease ?? false))`, disabled while `!hydrated`.
  - On `isNew`, send `isOfferRelease: form.offerReleaseEdit ?? false`. On update, send `isOfferRelease: form.offerReleaseEdit` **only** when `form.offerReleaseEdit !== undefined` (no extra `expectedOfferRelease` guard; rely on existing `retryUpdatedAt` for `PRODUCT_SYNC_FAILED` guarded retries).
  - Clear or reconcile `offerReleaseEdit` in `completedDrafts`, after successful `create` and `update`, and inside `discardDraft`.
  - Old drafts without `offerReleaseEdit` cannot overwrite a concurrent saved change. Retain the guarded retry for a committed row whose category/tag sync failed and refresh cached product data.
- Use `["products", "collection", "releases-sales"]` to avoid colliding with a two-part product detail key. Existing prefix invalidation must refresh this list, brand, featured, category and detail views. Filter pills are local view state. Reset to All when the chosen brand leaves the result. No stored membership list or landing-document rewrite.
- SSR consumes the same raw field under the public projection. No cache of price policy or sales permission alongside rows. A rollout rollback keeps all flags and does not reverse the permanent schema change.
