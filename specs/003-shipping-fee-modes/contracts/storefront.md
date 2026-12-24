# Admin and customer interaction contract

## Admin

Add localized `ShippingPolicyCard` after EcommerceModeCard in /admin/flags. Use one draft and independent Save/Cancel bound only to `shipping_policy`. Read the raw row with a dedicated query in `db.ts`, not the generic null-coalescing fallback. After a successful read only `data === null` means absent row → default `free_all`. For a present object apply [Policy](../data-model.md#policy) field defaults; `data.value === null`, corrupt JSON or read error blocks editing and saving, displays an error and offers reload. Never overwrite corrupt values with defaults.

Disable Save while loading, unchanged, saving or invalid. Disable **all** inputs and actions including Cancel and reload while the mutation `isPending`. Show field errors, retain edits on failed write and provide retry. Upsert complete canonical JSON with the existing admin mutation. On success synchronize saved state and `draft` to the canonical saved value (including sorted days), clear dirty state and invalidate the dedicated row, site key and `get_shipping_offer` cache. Do not let a stale response overwrite a newer draft. No auto-save, integration controls or change to HOLD.

- “Shipping fees” / «رسوم الشحن». Radio group “Free for all” / «مجاني للجميع», “Paid” / «مدفوع», “Free from a minimum” / «مجاني ابتداءً من حد أدنى». Minimum appears in mode three only, labelled with KWD and post-coupon basis. Parse an exact decimal draft with up to three places before converting to JSON. Reject signs, exponent, blank, separators other than a decimal point, rounding and overflow.
- For selectable modes show fixed prices and “Enable Same Day” / «تفعيل التوصيل في نفس اليوم», “Cutoff (Kuwait time)” / «آخر موعد (بتوقيت الكويت)» and seven labelled weekday checkboxes Sunday through Saturday. Display 24-hour HH:MM input and local preview. Retain valid inactive values. Explain empty selection and 00:00 close. Disable speed controls in free_all. No implied Friday restriction.

## Cart and Checkout

Use one shared offer component beside the coupon above totals in each rendered summary. Coast, Oasis and Express use OrderSummary. Default Cart remains the direct route to the default or styled Checkout, where the editable cart and checkout share one callout. No duplicate announcements. Cart labels net as “Products after discount” / «المنتجات بعد الخصم» and shipping as “Choose delivery at checkout” / «اختر التوصيل عند إتمام الطلب». Never imply cash due on delivery. Checkout shows subtotal, discount, selected speed and fee including zero, then payable total including layout spotlight and submit amount. Before valid address show a labelled Next Day estimate and block submission. Keep all existing validation.

### Amounts

Alias `useCartCoupon(...).totalFils` to `productNetFils` in Cart and Checkout. Only this amount drives `ShippingOffer` remaining and free eligibility. In `Checkout.tsx` compute `payableTotalFils = productNetFils + deliveryFeeFils`. Use this for `zeroTotal = payableTotalFils <= 0`, `expectedQuote.totalFils`, the live fingerprint, layout spotlight, displayed final total and submit amount. Never add delivery twice or discount it. A 100%-off coupon with paid Next Day means net 0, payable 1,250 fils (KD 1.250), payment enabled if otherwise permitted; free delivery at net 0 remains blocked.

### Purchase gates

Expose `ecommerce_mode` query readiness and error in `db.ts` as additive `isPending`, `isError` and retry access on `useEcommerceGates()` without changing existing gate fields, resolved defaults or other consumers. Cart and Checkout must wait for success before trusting `showCart`, `canCheckout` or `isOnHold`. Pending or failed reads, including errors with cached data, permit no offer, purchase redirect, submit or payment resume. Retry explicitly. On success respect shopping redirect and checkout disablement; an add-only hold hides the offer without redefining `canCheckout`.

Both pages call `usePriceVisibility()`. An **absent** `price_visibility` row resolves via `resolvePriceVisibility` to `global: true` with every known brand key initialized to `false`, keeping all prices hidden (fail-closed) because `global === true`. A **present** row requires successful, non-errored resolution, `global === false` and a known `CartItem.brand` with `brands[brand] === false` for **every** line: within such a row `brands[brand] === true` hides that brand, while an **omitted key for a known brand** resolves to `false` (visible) per `resolvePriceVisibility`. An unknown or empty brand, loading state, read error or hidden flag suppresses prices (including item rows, coupons, summary and spotlight), derived offers and purchase actions. Apply the same visibility check to confirmed lines before resuming. Never infer permission from a cached value on error. Keep existing CureMed branding.

Show the offer only for `free_above_threshold` with positive minimum, nonempty basket, permitted visibility, resolved gates, `!isOnHold` and a successfully loaded policy. No placeholder free claim. Block new quotes on failed policy reads; [frozen resume](checkout.md#resume-and-lost-responses) does not depend on today's offer.

### Shopper messages

| State | English | العربية |
| --- | --- | --- |
| Below | Add KD {remaining} more to unlock free shipping. | كمّل الطلب بإضافة {remaining} د.ك ليصبح الشحن مجانيًا |
| Qualifies | Shipping is now FREE | الشحن أصبح مجاني |
| Base | Next Day | التوصيل في اليوم التالي |
| Eligible | Same Day · before {time} Kuwait time | التوصيل في نفس اليوم قبل {time} بتوقيت الكويت |
| Closed | Same Day closed at {time} Kuwait time. Next Day is selected. | انتهى وقت التوصيل في نفس اليوم الساعة {time} بتوقيت الكويت. اخترنا التوصيل في اليوم التالي. |
| Day excluded | Same Day is unavailable today. Next Day is selected. | التوصيل في نفس اليوم غير متاح اليوم. اخترنا التوصيل في اليوم التالي. |
| Far | Standard rate applies. Delivery to this area takes extra time. Same Day is unavailable. | تُطبّق التعرفة العادية. التوصيل لهذه المنطقة يستغرق وقتًا إضافيًا، والتوصيل في نفس اليوم غير متاح. |
| Changed | Delivery options changed. Review the total and confirm again. | تغيّرت خيارات التوصيل. راجع الإجمالي وأكّد الطلب من جديد. |
| Read failed | Could not load delivery options. Try again. | تعذّر تحميل خيارات التوصيل. حاول مرة أخرى. |

Remaining is the difference, never the minimum. Render three decimals with bidi isolation and one currency label. Derive {time} from current policy in localized 12-hour format, e.g. 1:00 PM / 1:00 ظهرًا. Never hardcode the displayed hour. In far areas label base “Standard delivery” / «التوصيل العادي» and retain the extra-time notice on free shipping, confirmation and standard receipt. No next-day promise.

Show a keyboard-operable radio group with prices if selectable. Hide Same Day in free_all, when switched off, outside Kuwait or for far destinations. Use the [eight-country city rule](pricing.md#geography) in display and submit validation. For closed hours or excluded days disable it with described explanation, automatically select Next Day and update totals. If multiple reasons apply use mode, switch, non-Kuwait, far, weekday, time in that order, always showing the far note when relevant. On reopening keep Next Day selected. Any automatic switch invalidates confirmation. Show notice and wait for a fresh user action, including when amount stays zero. Freeze inputs during submit. Keep an authorized pending order resumable by its stored ID and token even after schedule rollover, separate from a new quote. Never silently replace that order.

## Accessibility

Give `ShippingOffer` and `ShippingChoices` explicit opaque foreground/background pairs in all designs. Scope overrides in `src/components/site/OrderLayout.css` for `.order-view[data-design="express"] .order-summary` (navy `#10204d`, `color-scheme: light`); inherited dark text or a light-scheme assumption is not sufficient. Test actual label, price, selected, disabled, reason and status pairs at ≥4.5:1 on the rendered surface, including express and the default summary.

One polite atomic status per callout, text plus decorative icon (truck or check), no focus theft. Announce changed values only. Use a steady red foreground and a soft shadow-only glow with 2.4 s ease-in-out cycles (~0.417 Hz, strictly <3 Hz), no flashing, moving text or opacity changes. Calm static confirmation. For `@media (prefers-reduced-motion: reduce)` apply `animation: none !important` and remove transitions on element and pseudo-elements. Maintain measured contrast ≥4.5:1 on actual backgrounds in all themes, states and animation frames. Provide persistent labels, visible focus and logical RTL order. Verify at 320 px, desktop and 200% zoom.
