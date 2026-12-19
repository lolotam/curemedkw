# Product image studio — Heavy, 2026-12-18

Owner routing exception: Astra 6.3 Medium plan and specification, Sol 6.2 Medium implementation and fixes, Gemini 4 Carbon High with Waleed General Reviewer independent review. No Claude or Astra 6.2. Branch feat/product-image-studio starts from PR 57 f4d7471 and must integrate its corrected connector before delivery. No deployment, real generation, upload, quotation or provider account changes.

For the current live pricing flow, follow the [browser-agent journey in English and Arabic](product-image-studio-browser-agent.md). The manual estimate flow below describes the original design.

## Design decision
Reuse the authenticated Higgsfield model, setting, quote and job contracts. The existing editor handles product uploads and promotes a gallery image while preserving the prior main image. Avoid a second image persistence path. Supplying a remote reference to an estimate can import media, so preview the selected saved images and disclose this transfer before explicit estimation. Do not send unsaved URLs. The local catalog snapshot contains metadata only and is a test input, never a runtime authority.

## Contracts and checks
- Admin Image Models sets product_image_higgsfield_model through existing admin-only settings writes. Validate against the paged catalog and model detail. Revalidate on use. A missing default permits explicit selection, never silent substitution. No change to existing providers.
- Product Images opens a bilingual accessible studio for a saved product. Use the configured default or explicit override. Prompt, aspect ratio, output count, quality, resolution, and other schema-backed options come from the selected model only. Clear stale settings and estimates on input changes. Respect unsupported formats and roles.
- QuoteInput adds references?: string[] with productId and one role. Keep singular reference for banners. ReferenceRole adds min and max numeric image counts. Use ordered unique main/gallery HTTPS URLs verified server-side against that saved product and trusted hosts. Respect verified counts only, especially role-specific limits. Refuse unsupported combinations before estimation. Show exact references and cost before separate generation confirmation. Bind recovery to user/product with separate studio namespace. No blind retry of a possible paid submission.
- Preview returned images, import only chosen outputs with existing product image utility, append to latest gallery state, retain originals. Promote separately via star, then standard product save. Prevent stale jobs or async downloads writing to a different product.
- Local mock tests for settings, multiple references, permissions, selection changes, transfer and cost gate, recovery, preview, import, preservation and errors. Verify typecheck and build, isolated from network. No new paid history feature.

## Provider selection clarification

The dialog shows both provider and model, independently of the configured default. Atlas Cloud is the existing first image slot in upscale-image-ai and is the second explicit provider here. The same settings key stores the plain Higgsfield model ID or an atlascloud: prefixed Atlas model ID. The override applies to the current dialog only. Expose supported Atlas models through their own adapter. Do not show chat-only providers as image options. Switching providers resets the previous model, unsupported settings and any estimate. Require confirmation naming the provider and model, including a possible charge warning if no estimate is available. No silent provider fallback. Isolate Atlas job records, credentials and recovery from Higgsfield. Verify migrations, schema inventory and deployment prerequisites after integrating PR 57.
