# Product image studio browser journey | رحلة اختبار استوديو صور المنتج

**Task brief · Light · No exceptions** — Bilingual browser-agent instructions for [PR #75](https://github.com/lolotam/curemedkw/pull/75), including the [PR #73](https://github.com/lolotam/curemedkw/pull/73) preview controls. Documentation only. This guide records expected behavior, not a test run or permission to deploy.

**نطاق العمل · Light · بدون استثناءات** — دليل اختبار بالعربي والإنجليزي. الخطوات التالية نتائج متوقعة، ولا تعني أن الاختبار أو النشر تم.

## Start here | ابدأ هنا

> **Agent** — Run S1–S5 on the approved site. Pause for the owner to sign in. Resume in the same tab. Stop after S5 unless a separate isolated simulation has been supplied. Return one result per case using the report below.
>
> **للوكيل** — نفّذ S1–S5 على الموقع المعتمد. توقف حتى يسجّل صاحب الحساب الدخول بنفسه، ثم أكمل في نفس التبويب. توقّف بعد S5 إلا لو توفرت بيئة محاكاة معزولة منفصلة. سجّل نتيجة لكل حالة في التقرير أدناه.

| Input | English | العربية |
| --- | --- | --- |
| `BASE_URL` | Exact HTTPS origin approved by the owner. Check it before typing. Stop on any unexpected host or certificate warning. | عنوان الموقع الذي اعتمده صاحب الحساب. تحقّق منه قبل الكتابة وتوقف عند اختلاف النطاق أو ظهور تحذير شهادة. |
| `ADMIN_EMAIL` | Supplied privately for this site only. Use a separate test account for simulations. | البريد يُسلّم بشكل خاص لهذا الموقع فقط. استخدم حساب اختبار مستقل في المحاكاة. |
| `PRODUCT` | Owner-designated saved test product, identified by name and slug or ID. If missing or ambiguous, pause for selection. | منتج اختبار محفوظ يحدده صاحب الحساب بالاسم والرابط المختصر أو المعرّف. لو مش محدد بوضوح، توقّف ليختاره بنفسه. |
| `MODE` | Default **SAFE**. **MOCK** requires the isolated setup below. A branch name or staging label alone proves nothing about billing. | الوضع الافتراضي **SAFE**. وضع **MOCK** يحتاج التجهيز المعزول الموضّح أدناه. اسم الفرع أو البيئة وحده لا يضمن عدم الخصم. |

**SAFE limits.** Leave prompts empty. Never consent to transfer, estimate manually, generate, confirm, import, save, publish, delete, change connections or dismiss existing jobs. Pricing alone may transfer selected images. Some clicks generate immediately. Never retry an uncertain submission. If the studio restores an existing run, leave it untouched and report `BLOCKED`.

**حدود SAFE.** اترك الأوصاف فارغة. ممنوع الموافقة على نقل الصور أو التقدير اليدوي أو التوليد أو التأكيد أو الاستيراد أو الحفظ أو النشر أو الحذف أو تعديل الاتصالات أو تجاهل طلبات قائمة. التسعير وحده ممكن ينقل صورًا، وبعض الضغطات تبدأ التوليد فورًا. لا تكرر طلبًا غير محسوم. لو ظهر طلب سابق، اتركه كما هو وسجّل `BLOCKED`.

## SAFE — login and navigation | الدخول والوصول للاستوديو

If the owner has not named a test product, ask them to open it while they have control after sign-in. Verify the editor in S3 and record that the owner handled navigation. In S4, if no model is selected, choose an available text-only model in the dialog without changing saved defaults. If none is available, report the missing prerequisite.

لو صاحب الحساب ما حدّدش منتج اختبار، اطلب منه يفتحه بنفسه بعد تسجيل الدخول وقبل إعادة التحكم. تحقّق من المحرر في S3 وسجّل أن صاحب الحساب نفّذ التنقل. في S4 لو مفيش نموذج محدد، اختر نموذجًا نصيًا متاحًا داخل النافذة بدون تعديل الإعدادات الافتراضية المحفوظة. لو مش متاح، سجّل العائق.

| ID | Action → expected result | الخطوة ← النتيجة المتوقعة |
| --- | --- | --- |
| S1 | Open `BASE_URL/admin/login`. Verify **Admin sign in** and fill **Email** only. If already signed in as the intended admin, skip the password handoff. If unsure, stop. | افتح `BASE_URL/admin/login`. تحقّق من **تسجيل دخول الإدارة** وأدخل **البريد الإلكتروني** فقط. لو الحساب الصحيح مسجّل بالفعل، تجاوز خطوة كلمة المرور. عند الشك توقّف. |
| S2 | **Stop all automation and recording.** Hand the tab to the owner. Say “Enter your password here, click Sign in, then return control.” Wait for control and the authenticated admin dashboard at `/admin`. On error let the owner handle it. Never use sign-up or account recovery. | **أوقف التحكم والتسجيل وسلّم التبويب لصاحب الحساب.** قل «اكتب كلمة المرور هنا واضغط تسجيل الدخول، وبعدها رجّع لي التحكم». انتظر عودة التحكم وظهور لوحة الإدارة على `/admin`. اترك معالجة أي خطأ لصاحب الحساب. لا تنشئ حسابًا ولا تسترجع كلمة المرور. |
| S3 | Open **Products** at `/admin/products`. Select the designated product **name**, avoiding inline prices and toggles. Verify **Edit product** at `/admin/products/<slug-or-id>` and match the product. | افتح **المنتجات** ثم اضغط **اسم** المنتج المحدد بعيدًا عن الأسعار والمفاتيح. تأكّد من ظهور **تعديل المنتج** وتطابق الاسم والرابط. |
| S4 | In the gallery, wait for **Product image studio** to enable and open it. Check **Provider**, **Image model** and one empty **Prompt** on a ready text model. Expect disabled **Complete prompts**, **Add prompt** and no manual **Estimate cost** button. | من المعرض افتح **استوديو صور المنتج** بعد تفعيل الزر. تحقّق من **المزوّد** و**نموذج الصور**. مع نموذج نصي جاهز يظهر **وصف الصورة** فارغًا وزر **أكمل الأوصاف** معطّلًا و**إضافة وصف**، ولا يوجد زر تقدير تكلفة يدوي. |
| S5 | With blank rows only, use **Add prompt** until eight are visible. Check that adding a ninth is disabled. Remove row 4. Expect seven rows and adding enabled again. Scroll the dialog. The bottom action stays visible and disabled. Close with Escape. Focus returns to the studio button, with no gallery change. | أضف أوصافًا فارغة حتى ثمانية. تأكّد أن إضافة التاسع معطّلة. اضغط **احذف الوصف 4**. يتبقى سبعة وتعود إمكانية الإضافة. مرّر داخل النافذة وتأكد أن الزر السفلي ظاهر ومعطّل. أغلق بـ Escape. يرجع التركيز لزر الاستوديو بدون تغيير المعرض. |

Never ask for, inspect, copy, log or screenshot passwords, verification codes or session data. Keep login screens and personal details out of evidence. If access is denied, a provider is disconnected, or a manual Estimate button is present on an unverified build, report the affected steps as `BLOCKED` with the visible reason. A merge alone does not establish deployment. On a confirmed #75 build, a manual Estimate button is a failure.

لا تطلب كلمة المرور أو رموز التحقق أو بيانات الجلسة ولا تقرأها أو تنسخها أو تسجّلها أو تصوّرها. استبعد شاشة الدخول والبيانات الشخصية من الأدلة. عند رفض الدخول أو انقطاع المزوّد أو ظهور زر التقدير اليدوي على نسخة غير مؤكدة، سجّل `BLOCKED` للخطوات المتأثرة مع السبب الظاهر. الدمج وحده لا يثبت النشر. ظهور زر التقدير اليدوي على نسخة #75 مؤكدة يُسجّل كفشل.

## MOCK only — pricing and generation | المحاكاة المعزولة فقط

Require a separate approved test origin with the #75 web app and both matching Edge functions (`curemed-higgsfield`, `product-atlas`), synthetic products and images, isolated storage and simulated providers with **no real billing or external transfers**. Use the supplied fixture controls or prepared scenarios. Do not reconfigure the application. If unavailable, mark M1–M12 `NOT RUN` and finish. Repeat S1–S5 with the test account before continuing.

يلزم موقع اختبار منفصل ومعتمد عليه واجهة #75 والدالتان المطابقتان، بمنتجات وصور تجريبية وتخزين معزول ومزوّدين وهميين **بدون خصم أو نقل خارجي**. استخدم السيناريوهات المجهزة فقط. لا تعدّل إعدادات التطبيق. لو البيئة غير متوفرة سجّل M1–M12 بحالة `NOT RUN` وأنهِ الاختبار. أعد S1–S5 بحساب الاختبار قبل المتابعة.

Start each case with a fresh test draft and the indicated simulated responses. Use “Blue bottle on white, front view” and “عبوة زرقاء على خلفية بيضاء من الجانب”. Number additional views. Wait for the UI to settle after each edit. Run desktop English and Arabic RTL at 390 × 844. Mark a missing fixture or unavailable viewport `BLOCKED` for that case only.

ابدأ كل حالة بمسودة اختبار جديدة والردود الوهمية الموضّحة. استخدم الوصفين أعلاه ورقّم الزوايا الإضافية. انتظر استقرار الواجهة بعد كل تعديل. اختبر الإنجليزية على الكمبيوتر والعربية من اليمين لليسار بمقاس 390 × 844. لو السيناريو أو المقاس غير متاح، سجّل `BLOCKED` للحالة المتأثرة فقط.

| ID | Action → expected result | الخطوة ← النتيجة المتوقعة |
| --- | --- | --- |
| M1 | Choose a text-only Higgsfield model. Type one prompt with a simulated 3-credit quote. After a short pause (about 400 ms before requesting), expect **Estimating…** then **Generate · 3 credits**. Add a whitespace-only row. Generation is disabled until every row is valid. | اختر نموذج Higgsfield نصيًا واكتب وصفًا سعره التجريبي 3. بعد مهلة قصيرة يظهر **جارٍ تقدير التكلفة…** ثم **توليد · 3 رصيد**. أضف وصفًا من مسافات فقط. يتعطّل التوليد حتى تصح كل الأوصاف. |
| M2 | Set two images per prompt on a supported model. Return 0.1 and 0.2 credits for two rows. Expect 0.3 total, with no extra multiplication. Edit one row while its old reply is delayed. Only the newest quote counts. A failed or missing Higgsfield price blocks generation, even with one valid row. | اختر صورتين لكل وصف على نموذج يدعم ذلك. لسعرَي 0.1 و0.2 يظهر الإجمالي 0.3 بدون مضاعفة. عدّل وصفًا أثناء تأخر السعر القديم. يُعتمد السعر الأحدث فقط. فشل تسعير وصف واحد أو غياب سعره في Higgsfield يمنع التوليد. |
| M3 | Select a supported reference role and one synthetic saved image. With valid text, expect **Allow image transfer** and no reference quote. Check **I agree to this transfer**. Pricing begins. Replace the selected image. Consent clears and pricing waits again. | اختر دورًا مرجعيًا وصورة تجريبية محفوظة مع وصف صالح. يظهر **اسمح بنقل الصور** ولا يبدأ تسعير المرجع. فعّل **أوافق على النقل** ليبدأ التسعير. بدّل الصورة. تُلغى الموافقة ويتوقف التسعير حتى الموافقة مجددًا. |
| M4 | Quote two rows at 25 each. Click **Generate · 50 credits** once. Exactly 50 starts both directly without confirmation. | سعّر وصفين بـ25 لكل منهما واضغط **توليد · 50 رصيد** مرة واحدة. يبدأ الوصفان مباشرة عند 50 بالضبط بدون تأكيد. |
| M5 | Quote 25 + 25.01. Click Generate. **Confirm generation** shows two prompts and 50.01 credits. **Cancel** has focus and cancels without starting. Reopen and use **Confirm and generate** once. Only the reviewed pair starts. | سعّر الوصفين بـ25 و25.01. اضغط توليد. تظهر **تأكيد التوليد** بوصفين وإجمالي 50.01. التركيز على **إلغاء** والإلغاء لا يبدأ أي طلب. افتحها مجددًا واضغط **أكّد وولّد الصور** مرة واحدة. يبدأ الوصفان المحددان فقط. |
| M6 | Open confirmation for a short-lived 51-credit quote. Let it refresh to 52. The old confirmation becomes unusable. Expect a fresh price and a new confirmation before submission. Cancel. | افتح التأكيد لسعر 51 قصير الصلاحية وانتظر تحديثه إلى 52. لا يمكن استخدام التأكيد القديم. يظهر السعر الجديد ويلزم تأكيد جديد قبل الإرسال. ألغِ الطلب. |
| M7 | Choose Atlas Cloud with one valid unknown-price quote. Expect **Generate · price unknown** and “Atlas may charge for each prompt. The total is unknown.” Click once. One prompt starts directly. | اختر Atlas Cloud بوصف واحد وسعر غير معروف. يظهر **توليد · السعر غير معروف** وتحذير «قد تُخصم تكلفة Atlas لكل وصف. الإجمالي غير معروف.» ضغطة واحدة تبدأ الطلب مباشرة. |
| M8 | Use two unknown-price Atlas prompts. The warning persists. Generate opens confirmation with the count and unknown cost. Cancel starts nothing. Confirm once on a second attempt. Both start. | استخدم وصفين في Atlas بسعر غير معروف. يظل التحذير ظاهرًا. يفتح التوليد تأكيدًا بالعدد والتكلفة المجهولة. الإلغاء لا يرسل شيئًا. أعد المحاولة وأكّد مرة واحدة ليبدأ الوصفان. |
| M9 | Fill eight numbered rows, including two identical texts. Scroll to the last row. The footer stays reachable without covering fields. Generate once with eight 1-credit quotes. Expect eight distinct result rows with independent progress. Finish row 8 first. Results stay paired with the original rows. | املأ ثمانية أوصاف بينها وصفان متطابقان ومرّر لآخر وصف. يظل زر التوليد ظاهرًا بدون حجب الحقول. ولّد مرة واحدة بسعر رصيد واحد لكل وصف. تظهر ثماني نتائج مستقلة. أنهِ الثامن أولًا وتحقق أن كل نتيجة بقيت مرتبطة بوصفها. |
| M10 | Simulate one success, one refusal and one failure. Once settled, use **New draft with failed prompts** before reloading. Only the two unsuccessful prompts return for fresh pricing. The successful one is never resubmitted. | حاكِ نجاح وصف ورفض آخر وفشل الثالث. بعد الاستقرار وقبل تحديث الصفحة اختر **مسودة جديدة بالأوصاف الفاشلة**. يعود الوصفان غير الناجحين فقط لتسعير جديد بدون إعادة إرسال الناجح. |
| M11 | Reload the same tab during a pending simulated run. Reopen the same product and studio. Original provider and jobs resume. For an uncertain result use **Check job status**. **Dismiss results and start over** must warn of possible charges. Cancel and keep the run. Never resubmit. | حدّث نفس التبويب أثناء طلب قيد التنفيذ وافتح نفس المنتج والاستوديو. يعود المزوّد والطلبات السابقة. للنتيجة غير المحسومة استخدم **تحقّق من حالة الطلب**. اختر **اترك النتائج وابدأ من جديد** وتحقّق من تحذير الخصم المحتمل. ألغِ التجاهل ولا تُعِد الإرسال. |
| M12 | With two outputs, choose **Preview image 1** then Escape. Focus returns to its eye button. **Reject image 1** leaves image 2 available. With disposable storage only, **Add image 2 to gallery** once. Close the studio. Only image 2 is added to the gallery draft. Main image stays unchanged. Leave without saving. | مع نتيجتين اختر **معاينة الصورة 1** ثم Escape. يعود التركيز لزر العين. **رفض الصورة 1** يُبقي الثانية متاحة. في التخزين التجريبي فقط اختر **أضف الصورة 2 إلى المعرض** مرة واحدة. أغلق الاستوديو. تُضاف الثانية فقط لمسودة المعرض وتبقى الصورة الرئيسية كما هي. اخرج بدون حفظ. |

## Report | التقرير

Use one row per case and viewport. `PASS` requires observed behavior. Use `FAIL` for a mismatch, `BLOCKED` for a missing prerequisite and `NOT RUN` for excluded cases. For M9–M11, use an available sanitized simulator counter to check one `generate_batch` per submission, no duplicate on reload, and no polling of refused rows. If unavailable, report those counts as unverified. UI progress alone cannot prove backend concurrency or charges.

اكتب صفًا لكل حالة ومقاس. استخدم `PASS` للنتيجة المطابقة التي شاهدتها، و`FAIL` للمخالفة، و`BLOCKED` لنقص المتطلبات، و`NOT RUN` للحالات المستبعدة. في M9–M11 استخدم عدّاد المحاكي الخالي من البيانات الحساسة إن توفر للتحقق من طلب دفعة واحد لكل إرسال وعدم التكرار عند التحديث وعدم الاستعلام عن الصفوف المرفوضة. لو العدّاد غير متاح سجّل الأعداد كغير مؤكدة. تقدّم الواجهة وحده لا يثبت التوازي على الخادم أو قيمة الخصم.

| Build / النسخة | Mode / الوضع | Language, viewport / اللغة والمقاس | ID | Expected / المتوقع | Observed / الفعلي | Status / النتيجة | Redacted evidence or blocker / دليل منقّح أو عائق |
| --- | --- | --- | --- | --- | --- | --- | --- |
| … | … | … | … | … | … | … | … |

End with totals and any unexpected transfer, generation or save. Stop immediately if real billing or live writes become possible during simulation. Keep the affected tab for the owner.

اختم بإجمالي الحالات وأي نقل أو توليد أو حفظ غير متوقع. توقّف فورًا إذا ظهر احتمال خصم حقيقي أو كتابة على بيانات فعلية أثناء المحاكاة. اترك التبويب لصاحب الحساب.

[Generation plan / خطة التوليد](plans/product-image-studio-generate.md) · [Preview plan / خطة المعاينة](plans/product-image-studio-ux.md)
