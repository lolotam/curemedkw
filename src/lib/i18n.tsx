import * as React from "react";

export type Lang = "en" | "ar";

type Dict = Record<string, { en: string; ar: string }>;

// HMR cache buster
export const TRANSLATIONS: Dict = {
  "admin.whatsapp.inbox": { en: "WhatsApp inbox", ar: "محادثات واتساب" },
  "admin.whatsapp.readFailed": { en: "Could not update the unread count. Reopen the conversation to retry.", ar: "تعذر تحديث عدّاد غير المقروء. افتح المحادثة مجددًا للمحاولة." },
  "admin.whatsapp.settings": { en: "Settings", ar: "الإعدادات" },
  "admin.whatsapp.sync": { en: "Sync conversations and contacts", ar: "مزامنة المحادثات وجهات الاتصال" },
  "admin.whatsapp.historyNote": { en: "Imports the history available on the connected account. Older messages may be unavailable. Your paired session is preserved.", ar: "تستورد المزامنة السجل المتاح للحساب المتصل. قد لا تتوفر الرسائل القديمة. تظل جلسة الربط محفوظة." },
  "admin.whatsapp.processed": { en: "Records processed", ar: "السجلات المستوردة" },
  "admin.whatsapp.webhookConflict": { en: "Another webhook URL is configured. Replace it to enable the inbox?", ar: "يوجد رابط webhook آخر. هل تريد استبداله لتفعيل صندوق الوارد؟" },
  "admin.whatsapp.webhookForce": { en: "Replace webhook and sync", ar: "استبدال webhook والمزامنة" },
  "admin.whatsapp.syncFailed": { en: "Sync paused. Wait a minute, then press Sync to resume.", ar: "توقفت المزامنة. انتظر دقيقة ثم اضغط المزامنة للاستكمال." },
  "admin.whatsapp.setupFailed": { en: "Could not finish WhatsApp webhook setup. Try again.", ar: "تعذر إكمال إعداد webhook لواتساب. حاول مجددًا." },
  "admin.whatsapp.error.webhookNotConfigured": { en: "Webhook secret is not configured on the server yet.", ar: "سر الـ webhook غير مهيأ على الخادم بعد." },
  "admin.whatsapp.error.notConfigured": { en: "Direct WhatsApp integration is not configured on the server yet.", ar: "تكامل واتساب المباشر غير مهيأ على الخادم بعد." },
  "admin.whatsapp.error.providerUnavailable": { en: "The WhatsApp service is unavailable right now. Try again shortly.", ar: "خدمة واتساب غير متاحة حاليًا. حاول مجددًا بعد قليل." },
  "admin.whatsapp.error.sessionDisconnected": { en: "The WhatsApp session is disconnected. Pair the phone and refresh status before syncing.", ar: "جلسة واتساب غير متصلة. اربط الهاتف وحدّث الحالة قبل المزامنة." },
  "admin.whatsapp.error.syncConflict": { en: "Another sync is already running or just finished. Wait a moment, then press Sync to resume.", ar: "توجد مزامنة أخرى قيد التشغيل أو انتهت للتو. انتظر لحظة ثم اضغط المزامنة للاستكمال." },
  "admin.whatsapp.connected": { en: "Connected", ar: "متصل" },
  "admin.whatsapp.disconnected": { en: "Disconnected or checking connection — sending unavailable", ar: "غير متصل أو جارٍ فحص الاتصال — الإرسال غير متاح" },
  "admin.whatsapp.statusChecking": { en: "Checking inbox connection…", ar: "جارٍ فحص اتصال صندوق الوارد…" },
  "admin.whatsapp.statusDisconnected": { en: "Not connected — pair the business phone before syncing or sending.", ar: "غير متصل — اربط هاتف العمل قبل المزامنة أو الإرسال." },
  "admin.whatsapp.statusError": { en: "Could not check inbox connection. Try Refresh status.", ar: "تعذر فحص اتصال صندوق الوارد. جرّب تحديث الحالة." },
  "admin.whatsapp.webhookMissing": { en: "Run Sync in Settings to enable live updates", ar: "شغّل المزامنة من الإعدادات لتفعيل التحديث اللحظي" },
  "admin.whatsapp.search": { en: "Search name or number", ar: "ابحث بالاسم أو الرقم" },
  "admin.whatsapp.loadFailed": { en: "Could not load conversations. Try again.", ar: "تعذر تحميل المحادثات. حاول مجددًا." },
  "admin.whatsapp.empty": { en: "No conversations. Sync your account in Settings.", ar: "لا توجد محادثات. زامن الحساب من الإعدادات." },
  "admin.whatsapp.unknownContact": { en: "WhatsApp contact", ar: "جهة اتصال واتساب" },
  "admin.whatsapp.more": { en: "More conversations", ar: "محادثات إضافية" },
  "admin.whatsapp.older": { en: "Older messages", ar: "رسائل أقدم" },
  "admin.whatsapp.back": { en: "Back to conversations", ar: "العودة للمحادثات" },
  "admin.whatsapp.selectChat": { en: "Select a conversation to reply", ar: "اختر محادثة للرد" },
  "admin.whatsapp.unsupported": { en: "Unsupported message", ar: "رسالة غير مدعومة" },
  "admin.whatsapp.mediaFailed": { en: "Attachment unavailable or expired. Try again.", ar: "المرفق غير متاح أو انتهت صلاحيته. حاول مجددًا." },
  "admin.whatsapp.preview.image": { en: "Photo", ar: "صورة" },
  "admin.whatsapp.preview.video": { en: "Video", ar: "فيديو" },
  "admin.whatsapp.preview.audio": { en: "Voice message", ar: "رسالة صوتية" },
  "admin.whatsapp.preview.document": { en: "Document", ar: "مستند" },
  "admin.whatsapp.viewImage": { en: "View image", ar: "عرض الصورة" },
  "admin.whatsapp.viewVideo": { en: "Play video", ar: "تشغيل الفيديو" },
  "admin.whatsapp.viewPdf": { en: "Open PDF", ar: "فتح ملف PDF" },
  "admin.whatsapp.pdfError": { en: "PDF preview unavailable. Download the file instead.", ar: "تعذر عرض ملف PDF. نزّل الملف بدلًا من ذلك." },
  "admin.whatsapp.downloadFile": { en: "Download", ar: "تنزيل" },
  "admin.whatsapp.downloadFailed": { en: "Could not download the attachment. Try again.", ar: "تعذر تنزيل المرفق. حاول مجددًا." },
  "admin.whatsapp.close": { en: "Close", ar: "إغلاق" },
  "admin.whatsapp.emptyThread": { en: "No messages in this conversation yet.", ar: "لا توجد رسائل في هذه المحادثة بعد." },
  "admin.whatsapp.sendUncertain": { en: "This message may already have been sent. Check the conversation before editing or sending another message. Retrying this unchanged draft will not send again.", ar: "ربما أُرسلت هذه الرسالة بالفعل. راجع المحادثة قبل تعديلها أو إرسال رسالة أخرى. إعادة المحاولة بنفس المسودة دون تعديل لن ترسلها مرة ثانية." },
  "admin.whatsapp.sendFailed": { en: "Send could not be confirmed. Check the conversation before trying again. Attachments must be supported and under 10 MB.", ar: "تعذر تأكيد الإرسال. راجع المحادثة قبل المحاولة مجددًا. يجب أن يكون المرفق مدعومًا وأقل من 10 ميجابايت." },
  "admin.whatsapp.compose": { en: "Type a message…", ar: "اكتب رسالة…" },
  "admin.whatsapp.attach": { en: "Attach a file (10 MB max)", ar: "إرفاق ملف (10 ميجابايت كحد أقصى)" },
  "admin.whatsapp.record": { en: "Record voice message", ar: "تسجيل رسالة صوتية" },
  "admin.whatsapp.stopRecording": { en: "Stop recording", ar: "إيقاف التسجيل" },
  "admin.whatsapp.send": { en: "Send", ar: "إرسال" },
  "admin.whatsapp.ack.accepted": { en: "Sent", ar: "أُرسلت" },
  "admin.whatsapp.ack.delivered": { en: "Delivered", ar: "وصلت" },
  "admin.whatsapp.ack.read": { en: "Read", ar: "قُرئت" },
  "admin.whatsapp.ack.rejected": { en: "Failed", ar: "فشلت" },
  "admin.whatsapp.deletedMessage": { en: "This message was deleted", ar: "تم حذف هذه الرسالة" },
  "admin.whatsapp.messageActions": { en: "Message options", ar: "خيارات الرسالة" },
  "admin.whatsapp.delete": { en: "Delete", ar: "حذف" },
  "admin.whatsapp.deleteTitle": { en: "Delete this message?", ar: "حذف هذه الرسالة؟" },
  "admin.whatsapp.deleteForMeHint": { en: "It will be hidden in this inbox only. The customer keeps their copy.", ar: "ستُخفى من هذه الشاشة فقط، وتبقى عند العميل." },
  "admin.whatsapp.deleteBothHint": { en: "Delete for me hides it in this inbox only. Delete for everyone also removes it from the customer's WhatsApp.", ar: "«حذف لدي» يخفيها من هذه الشاشة فقط. «حذف لدى الجميع» يحذفها كمان من واتساب العميل." },
  "admin.whatsapp.deleteForMe": { en: "Delete for me", ar: "حذف لدي" },
  "admin.whatsapp.deleteForEveryone": { en: "Delete for everyone", ar: "حذف لدى الجميع" },
  "admin.whatsapp.cancel": { en: "Cancel", ar: "إلغاء" },
  "admin.whatsapp.deleteFailed": { en: "Could not delete the message. Try again.", ar: "تعذر حذف الرسالة. حاول مجددًا." },
  "admin.whatsapp.deleteWindowExpired": { en: "This message is too old to delete for everyone. You can still delete it for yourself.", ar: "الرسالة قديمة ولا يمكن حذفها لدى الجميع. يمكنك حذفها لديك فقط." },
  "admin.whatsapp.forward": { en: "Forward", ar: "إعادة توجيه" },
  "admin.whatsapp.forwardTitle": { en: "Forward message", ar: "إعادة توجيه الرسالة" },
  "admin.whatsapp.forwardHint": { en: "Choose a conversation. The message is sent there as a new message.", ar: "اختر محادثة، وستُرسل الرسالة إليها كرسالة جديدة." },
  "admin.whatsapp.forwardTo": { en: "Conversations", ar: "المحادثات" },
  "admin.whatsapp.forwarded": { en: "Message forwarded", ar: "تمت إعادة توجيه الرسالة" },
  "admin.whatsapp.forwardFailed": { en: "Could not forward the message. Check the conversation before trying again.", ar: "تعذرت إعادة توجيه الرسالة. راجع المحادثة قبل المحاولة مجددًا." },
  "admin.whatsapp.forwardNotSupported": { en: "This message cannot be forwarded.", ar: "لا يمكن إعادة توجيه هذه الرسالة." },
  "admin.whatsapp.noMatches": { en: "No matches.", ar: "لا توجد نتائج." },
  "admin.whatsapp.chatsTab": { en: "Chats", ar: "المحادثات" },
  "admin.whatsapp.contactsTab": { en: "Contacts", ar: "جهات الاتصال" },
  "admin.whatsapp.contact.search": { en: "Search name, business or number", ar: "ابحث بالاسم أو النشاط أو الرقم" },
  "admin.whatsapp.contact.loadFailed": { en: "Could not load contacts. Try again.", ar: "تعذر تحميل جهات الاتصال. حاول مجددًا." },
  "admin.whatsapp.contact.noNumber": { en: "No phone number", ar: "بدون رقم هاتف" },
  "admin.whatsapp.contact.editTitle": { en: "Edit contact", ar: "تعديل جهة الاتصال" },
  "admin.whatsapp.contact.name": { en: "Name", ar: "الاسم" },
  "admin.whatsapp.contact.business": { en: "Business name", ar: "اسم النشاط" },
  "admin.whatsapp.contact.email": { en: "Email", ar: "البريد الإلكتروني" },
  "admin.whatsapp.contact.notes": { en: "Notes", ar: "ملاحظات" },
  "admin.whatsapp.contact.phone": { en: "Phone number", ar: "رقم الهاتف" },
  "admin.whatsapp.contact.phoneHint": { en: "Add the number this WhatsApp contact uses, with the country code. It cannot be changed afterwards.", ar: "أضف رقم جهة الاتصال مع كود الدولة. لا يمكن تغييره بعد الحفظ." },
  "admin.whatsapp.contact.save": { en: "Save", ar: "حفظ" },
  "admin.whatsapp.contact.saved": { en: "Contact saved", ar: "تم حفظ جهة الاتصال" },
  "admin.whatsapp.contact.saveFailed": { en: "Could not save the contact. Try again.", ar: "تعذر حفظ جهة الاتصال. حاول مجددًا." },
  "admin.whatsapp.contact.phoneInUse": { en: "This number already belongs to another conversation or contact.", ar: "هذا الرقم مستخدم بالفعل لمحادثة أو جهة اتصال أخرى." },
  "admin.whatsapp.contact.phoneLocked": { en: "This contact already has a number, which cannot be changed.", ar: "جهة الاتصال لها رقم بالفعل ولا يمكن تغييره." },
  "admin.whatsapp.contact.invalidPhone": { en: "Enter a valid number with the country code, for example 96550000000.", ar: "أدخل رقمًا صحيحًا مع كود الدولة، مثل 96550000000." },
  "nav.home": { en: "Home", ar: "الرئيسية" },
  "nav.about": { en: "About", ar: "من نحن" },
  "nav.brands": { en: "Brands", ar: "العلامات" },
  "nav.products": { en: "Products", ar: "المنتجات" },
  "nav.contact": { en: "Contact", ar: "تواصل معنا" },
  "nav.admin": { en: "Admin", ar: "الإدارة" },
  "nav.privacyPolicy": { en: "Privacy Policy", ar: "سياسة الخصوصية" },
  "nav.termsOfService": { en: "Terms of Service", ar: "الشروط والأحكام" },
  "nav.releasesSales": { en: "Releases & Sales", ar: "الجديد والعروض" },

  // Releases & Sales collection (/releases-sales)
  "releases.intro": { en: "Explore new releases and selected offers from CureMed Kuwait.", ar: "اكتشف أحدث المنتجات والعروض المختارة من كيورميد الكويت." },
  "releases.filter.all": { en: "All", ar: "الكل" },
  "releases.loading": { en: "Loading products…", ar: "جارٍ تحميل المنتجات…" },
  "releases.error": { en: "Could not load products.", ar: "تعذّر تحميل المنتجات." },
  "releases.retry": { en: "Retry", ar: "إعادة المحاولة" },
  "releases.empty": { en: "No releases or offers yet.", ar: "لا توجد منتجات جديدة أو عروض حاليًا." },
  "releases.emptyCta": { en: "Back to CureMed", ar: "العودة إلى كيورميد" },

  // Static red membership badge — collection membership only, never a price claim.
  "product.offer": { en: "Offer", ar: "عرض" },
  // Sold-out label on storefront cards (distinct casing from the detail page's "Out of stock").
  "card.outOfStock": { en: "Out of Stock", ar: "غير متوفر" },

  // Brand display names for storefront filters
  "brand.flexitol": { en: "Flexitol", ar: "فليكسيتول" },
  "brand.kapiva": { en: "Kapiva", ar: "كابيفا" },
  "brand.abc": { en: "Australian Bodycare", ar: "أستراليان بودي كير" },
  "brand.nada": { en: "NADA", ar: "ندا" },
  "brand.lafes": { en: "Lafe's", ar: "لافز" },
  "brand.hartington": { en: "Hartington", ar: "هارتنغتون" },
  "brand.phytophar": { en: "Phytophar", ar: "فيتوفار" },
  "brand.hualunhongli": { en: "Hualunhongli", ar: "هوالنهونغلي" },

  "common.loading": { en: "Loading…", ar: "جارٍ التحميل…" },
  "common.discover": { en: "Discover", ar: "اكتشف" },
  "common.viewAll": { en: "View all", ar: "عرض الكل" },
  "common.viewProduct": { en: "View product", ar: "عرض المنتج" },
  "common.shopAll": { en: "Explore products", ar: "تصفح المنتجات" },
  "common.featured": { en: "Featured", ar: "مميز" },
  "common.inStock": { en: "In stock", ar: "متوفر" },
  "common.lowStock": { en: "Low stock", ar: "كمية محدودة" },
  "common.outOfStock": { en: "Out of stock", ar: "غير متوفر" },
  "common.relatedProducts": { en: "You may also like", ar: "قد يعجبك أيضاً" },
  "common.backToBrand": { en: "Back to brand", ar: "العودة إلى العلامة" },

  "price.contactUs": { en: "Contact us", ar: "تواصل معنا" },
  "price.contactForPrice": { en: "Contact us for price", ar: "تواصل معنا للسعر" },

  "cart.addToCart": { en: "Add to cart", ar: "أضف للسلة" },
  "cart.added": { en: "Added!", ar: "تمت الإضافة!" },
  "cart.title": { en: "Your cart", ar: "سلتك" },
  "cart.itemSingular": { en: "item", ar: "منتج" },
  "cart.itemPlural": { en: "items", ar: "منتجات" },
  "cart.summary": { en: "Order summary", ar: "ملخص الطلب" },
  "cart.subtotal": { en: "Subtotal", ar: "المجموع الفرعي" },
  "cart.shipping": { en: "Shipping", ar: "الشحن" },
  "cart.shippingNote": { en: "Calculated at delivery", ar: "يُحسب عند التوصيل" },
  "cart.total": { en: "Total", ar: "الإجمالي" },

  // Delivery offer and speed choice (003 shipping fee modes).
  "shipping.offer.remainingBefore": { en: "Add", ar: "كمّل الطلب بإضافة" },
  "shipping.offer.remainingAfter": { en: "more to unlock free shipping.", ar: "ليصبح الشحن مجانيًا" },
  "shipping.offer.free": { en: "Shipping is now FREE", ar: "الشحن أصبح مجاني" },
  "shipping.offer.readFailed": { en: "Could not load delivery options. Try again.", ar: "تعذّر تحميل خيارات التوصيل. حاول مرة أخرى." },
  "shipping.choices.group": { en: "Delivery options", ar: "خيارات التوصيل" },
  "shipping.choices.nextDay": { en: "Next Day", ar: "التوصيل في اليوم التالي" },
  "shipping.choices.standard": { en: "Standard delivery", ar: "التوصيل العادي" },
  "shipping.choices.sameDay": { en: "Same Day", ar: "التوصيل في نفس اليوم" },
  "shipping.choices.sameDayBefore": { en: "Same Day · before {time} Kuwait time", ar: "التوصيل في نفس اليوم قبل {time} بتوقيت الكويت" },
  "shipping.choices.closed": { en: "Same Day closed at {time} Kuwait time. Next Day is selected.", ar: "انتهى وقت التوصيل في نفس اليوم الساعة {time} بتوقيت الكويت. اخترنا التوصيل في اليوم التالي." },
  "shipping.choices.dayExcluded": { en: "Same Day is unavailable today. Next Day is selected.", ar: "التوصيل في نفس اليوم غير متاح اليوم. اخترنا التوصيل في اليوم التالي." },
  "shipping.choices.far": { en: "Standard rate applies. Delivery to this area takes extra time. Same Day is unavailable.", ar: "تُطبّق التعرفة العادية. التوصيل لهذه المنطقة يستغرق وقتًا إضافيًا، والتوصيل في نفس اليوم غير متاح." },
  "shipping.choices.changed": { en: "Delivery options changed. Review the total and confirm again.", ar: "تغيّرت خيارات التوصيل. راجع الإجمالي وأكّد الطلب من جديد." },
  "shipping.cart.net": { en: "Products after discount", ar: "المنتجات بعد الخصم" },
  "shipping.cart.choose": { en: "Choose delivery at checkout", ar: "اختر التوصيل عند إتمام الطلب" },
  "shipping.checkout.speed": { en: "Delivery", ar: "التوصيل" },
  "shipping.checkout.fee": { en: "Delivery fee", ar: "رسوم التوصيل" },
  "shipping.checkout.resume": { en: "Continue the payment you started for this order.", ar: "أكمل الدفع الذي بدأت به لهذا الطلب." },
  "shipping.checkout.resumeFailed": { en: "This order can no longer be paid. Start a new order instead.", ar: "لا يمكن دفع هذا الطلب بعد الآن. ابدأ طلبًا جديدًا." },
  "cart.checkout": { en: "Proceed to checkout", ar: "إتمام الشراء" },
  "cart.clear": { en: "Clear cart", ar: "إفراغ السلة" },
  "cart.empty.title": { en: "Your cart is empty", ar: "سلتك فارغة" },
  "cart.empty.body": { en: "Browse our products and add items to your cart.", ar: "تصفح منتجاتنا وأضف العناصر إلى سلتك." },
  "cart.empty.cta": { en: "Browse products", ar: "تصفح المنتجات" },

  "shop.hold.title": { en: "Online ordering paused", ar: "الطلب عبر الموقع متوقف" },
  "shop.hold.enquiryTitle": { en: "Ordering by enquiry", ar: "الطلب عبر التواصل" },
  "shop.hold.checkoutClosed": {
    en: "Orders cannot be placed right now.",
    ar: "لا يمكن إتمام الطلبات في الوقت الحالي.",
  },

  "checkout.title": { en: "Checkout", ar: "إتمام الشراء" },
  "checkout.contact": { en: "Contact information", ar: "معلومات التواصل" },
  "checkout.fullName": { en: "Full name", ar: "الاسم الكامل" },
  "checkout.email": { en: "Email", ar: "البريد الإلكتروني" },
  "checkout.phone": { en: "Phone", ar: "رقم الهاتف" },
  "checkout.address": { en: "Delivery address", ar: "عنوان التوصيل" },
  "checkout.country": { en: "Country", ar: "الدولة" },
  "checkout.countrySelect": { en: "Select country", ar: "اختر الدولة" },
  "checkout.governorate": { en: "Governorate", ar: "المحافظة" },
  "checkout.governorateSelect": { en: "Select governorate", ar: "اختر المحافظة" },
  "checkout.city": { en: "City", ar: "المدينة" },
  "checkout.area": { en: "Area", ar: "المنطقة" },
  "checkout.areaSelect": { en: "Select area", ar: "اختر المنطقة" },
  "checkout.block": { en: "Block", ar: "قطعة" },
  "checkout.street": { en: "Street", ar: "شارع" },
  "checkout.building": { en: "Building / House", ar: "مبنى / منزل" },
  "checkout.addressLine": { en: "Additional details", ar: "تفاصيل إضافية" },
  "checkout.addressLinePh": { en: "Floor, apartment, landmark…", ar: "الدور، الشقة، علامة مميزة…" },
  "checkout.notes": { en: "Order notes (optional)", ar: "ملاحظات الطلب (اختياري)" },
  "checkout.payment": { en: "Payment", ar: "الدفع" },
  // One hosted MyFatoorah page: the shopper picks the method there.
  "checkout.paymentDesc": {
    en: "Pay on MyFatoorah's secure page. You pick the method there: KNET or Visa / Mastercard.",
    ar: "ادفع على صفحة ماي فاتورة الآمنة وتختار طريقة الدفع هناك: كي نت أو فيزا / ماستر كارد.",
  },
  "checkout.payment.walletDesc": {
    en: "Pay on MyFatoorah's secure page. You pick the method there: KNET, Visa / Mastercard, Apple Pay or Google Pay.",
    ar: "ادفع على صفحة ماي فاتورة الآمنة وتختار طريقة الدفع هناك: كي نت أو فيزا / ماستر كارد أو أبل باي أو جوجل باي.",
  },
  "checkout.payByLink": { en: "Pay by link", ar: "الدفع برابط" },
  "checkout.payByLinkDesc": { en: "We'll send you a secure payment link.", ar: "سنرسل لك رابط دفع آمن." },
  "checkout.method.knet": { en: "KNET", ar: "كي نت" },
  "checkout.method.card": { en: "Visa / MasterCard", ar: "فيزا / ماستر كارد" },
  "checkout.method.applePay": { en: "Apple Pay", ar: "أبل باي" },
  "checkout.method.googlePay": { en: "Google Pay", ar: "جوجل باي" },
  "checkout.currency": { en: "KWD", ar: "د.ك" },
  "checkout.payNow": { en: "Pay Now", ar: "ادفع الآن" },
  "checkout.creatingPayment": { en: "Creating payment…", ar: "جارٍ إنشاء الدفع…" },
  "checkout.redirecting": { en: "Redirecting to payment page…", ar: "جارٍ التحويل إلى صفحة الدفع…" },
  "checkout.paymentFailed": { en: "Could not start payment. Please try again.", ar: "تعذّر بدء الدفع. حاول مرة أخرى." },
  "checkout.payment.gatewayUnreachable": { en: "Payment gateway unreachable", ar: "بوابة الدفع غير متاحة" },
  "checkout.payment.gatewayUnreachableDesc": { en: "We couldn't reach the payment provider. If the problem persists, our team has been notified — please try again shortly.", ar: "تعذّر الوصول إلى مزوّد الدفع. تم إبلاغ فريقنا — يرجى المحاولة مرة أخرى بعد قليل." },
  "checkout.payment.inProgress": { en: "Payment setup is already in progress. Please try again in a minute.", ar: "إعداد الدفع جارٍ بالفعل. يرجى المحاولة بعد دقيقة." },
  "checkout.payment.unresolved": { en: "We could not confirm the payment setup for this order. Please contact support.", ar: "تعذّر تأكيد إعداد الدفع لهذا الطلب. يرجى التواصل مع الدعم." },
  "checkout.payment.orderCancelled": {
    en: "This order was cancelled. Place it again to get a new payment link.",
    ar: "تم إلغاء هذا الطلب. أكّده مرة أخرى للحصول على رابط دفع جديد.",
  },
  "checkout.payment.superseded": { en: "This checkout was replaced by a newer one. Please place the order again.", ar: "تم استبدال عملية الشراء هذه بأخرى أحدث. يرجى تأكيد الطلب مرة أخرى." },
  "checkout.payment.couponNoLongerValid": { en: "The coupon is no longer valid. Please review your order and confirm the new total.", ar: "لم يعد كود الخصم صالحاً. يرجى مراجعة طلبك وتأكيد المبلغ الجديد." },
  "checkout.confirmNewTotal": { en: "Confirm new total and pay", ar: "تأكيد المبلغ الجديد والدفع" },
  "checkout.quote.priceChanged": {
    en: "Prices changed since this cart was built. The totals were updated — please review them before you pay.",
    ar: "تغيّرت الأسعار منذ تجهيز هذه السلة. تم تحديث المبالغ — يرجى مراجعتها قبل الدفع.",
  },
  "checkout.quote.couponChanged": {
    en: "This coupon is no longer valid, so it was removed. Please review the new total.",
    ar: "لم يعد كود الخصم صالحاً وتمت إزالته. يرجى مراجعة المبلغ الجديد.",
  },
  "checkout.quote.priceAndCouponChanged": {
    en: "Prices changed since this cart was built, and the coupon no longer applies, so it was removed. The totals were updated — please review them before you pay.",
    ar: "تغيّرت الأسعار منذ تجهيز هذه السلة ولم يعد كود الخصم صالحاً، فتمت إزالته. تم تحديث المبالغ — يرجى مراجعتها قبل الدفع.",
  },
  "checkout.pendingOrder": {
    en: "You already have an unpaid order for this cart. \"Pay now\" continues that order instead of placing a new one.",
    ar: "لديك طلب غير مدفوع لهذه السلة. «ادفع الآن» يُكمل نفس الطلب بدلاً من إنشاء طلب جديد.",
  },
  "checkout.zeroTotal": {
    en: "The discount covers the whole order, so there is nothing to pay online. Contact us to complete this order.",
    ar: "الخصم يغطي قيمة الطلب بالكامل، فلا يوجد مبلغ للدفع عبر الموقع. تواصل معنا لإتمام هذا الطلب.",
  },
  "checkout.cod": { en: "Cash on delivery", ar: "الدفع عند الاستلام" },

  
  "payment.verifying": { en: "Verifying your payment…", ar: "جارٍ التحقق من الدفع…" },
  "payment.successTitle": { en: "Payment successful", ar: "تم الدفع بنجاح" },
  "payment.successDesc": { en: "Your order is confirmed. Thank you!", ar: "تم تأكيد طلبك. شكراً لك!" },
  "payment.failedTitle": { en: "Payment not completed", ar: "لم يكتمل الدفع" },
  "payment.failedDesc": { en: "Your payment was not completed. You can try again.", ar: "لم يكتمل دفعك. يمكنك المحاولة مرة أخرى." },
  "payment.pendingTitle": { en: "Payment pending", ar: "الدفع قيد المعالجة" },
  "payment.pendingDesc": { en: "We're still confirming your payment. We'll update your order shortly.", ar: "ما زلنا نؤكد دفعك. سنحدّث طلبك قريباً." },
  "payment.viewOrder": { en: "View order", ar: "عرض الطلب" },
  "payment.retry": { en: "Retry payment", ar: "إعادة محاولة الدفع" },
  "payment.continueShopping": { en: "Continue shopping", ar: "متابعة التسوق" },
  "payment.orderNumber": { en: "Order number", ar: "رقم الطلب" },
  "checkout.placeOrder": { en: "Place order", ar: "تأكيد الطلب" },
  "checkout.success": { en: "Order placed successfully!", ar: "تم تقديم الطلب بنجاح!" },
  "checkout.error.required": { en: "Please fill in all required fields.", ar: "يرجى تعبئة الحقول المطلوبة." },
  "checkout.error.address": { en: "Please complete your delivery address.", ar: "يرجى إكمال عنوان التوصيل." },
  "checkout.error.kuwaitArea": { en: "Please select an area in your chosen governorate.", ar: "يرجى اختيار منطقة تابعة للمحافظة المحددة." },
  "checkout.error.kuwaitBuilding": { en: "Please enter your building or house number.", ar: "يرجى إدخال رقم المبنى أو المنزل." },
  "checkout.error.country": { en: "Please select country and governorate.", ar: "يرجى اختيار الدولة والمحافظة." },
  "checkout.editCart": { en: "Edit your cart", ar: "تعديل سلتك" },
  "checkout.continueShopping": { en: "Continue shopping", ar: "متابعة التسوق" },
  "cart.decrease": { en: "Decrease", ar: "إنقاص" },
  "cart.increase": { en: "Increase", ar: "زيادة" },
  "cart.remove": { en: "Remove", ar: "إزالة" },
  "checkout.error.generic": { en: "Something went wrong. Please try again.", ar: "حدث خطأ. يرجى المحاولة مرة أخرى." },
  "checkout.error.zeroTotal": { en: "There is nothing to pay online for this order.", ar: "لا يوجد مبلغ للدفع عبر الموقع لهذا الطلب." },
  "checkout.error.productUnavailable": { en: "An item in your cart is no longer available. Please review your cart.", ar: "أحد منتجات سلتك لم يعد متوفراً. يرجى مراجعة السلة." },
  "checkout.error.sessionChanged": {
    en: "This checkout changed or expired. Please review your order and place it again.",
    ar: "تغيّرت عملية الشراء أو انتهت صلاحيتها. يرجى مراجعة الطلب وتأكيده مرة أخرى.",
  },
  "checkout.previousOrder.paid": { en: "This cart was already ordered and paid. No new order was placed.", ar: "تم طلب هذه السلة ودفعها من قبل. لم يُنشأ طلب جديد." },
  "checkout.previousOrder.pending": {
    en: "This cart was already ordered and its payment is being confirmed. No new order was placed.",
    ar: "تم طلب هذه السلة من قبل ويجري تأكيد دفعها. لم يُنشأ طلب جديد.",
  },

  "order.thanks": { en: "Thank you for your order!", ar: "شكراً لطلبك!" },
  "order.received": { en: "We've received your order and will contact you soon.", ar: "لقد استلمنا طلبك وسنتواصل معك قريباً." },
  "order.number": { en: "Order number", ar: "رقم الطلب" },
  "order.continueShopping": { en: "Continue shopping", ar: "متابعة التسوق" },
  "order.subtotal": { en: "Subtotal", ar: "المجموع الفرعي" },
  "order.payment.paid": { en: "Payment confirmed", ar: "تم تأكيد الدفع" },
  "order.payment.pending": { en: "Payment pending", ar: "الدفع قيد الانتظار" },
  "order.payment.notCompleted": { en: "Payment not completed", ar: "لم يكتمل الدفع" },
  "order.payment.refunded": { en: "Refunded", ar: "تم استرداد المبلغ" },
  "order.notFound": {
    en: "We couldn't load this order. Sign in with the account that placed it, or open the payment link in the browser you paid from.",
    ar: "تعذّر تحميل هذا الطلب. سجّل الدخول بالحساب الذي أجراه، أو افتح رابط الدفع من المتصفح الذي دفعت منه.",
  },

  "hero.title": { en: "Your trusted partner in healthcare solutions", ar: "شريكك الموثوق في حلول الرعاية الصحية" },
  "hero.subtitle": {
    en: "Curemed brings together a curated portfolio of world-class pharmaceutical, dermatological and wellness brands — distributed with care across Kuwait.",
    ar: "تجمع كيورميد بين باقة مختارة من أفضل العلامات الدوائية والجلدية والعافية في العالم — يتم توزيعها بعناية في جميع أنحاء الكويت.",
  },
  "hero.exploreBrands": { en: "Explore our brands", ar: "تصفح علاماتنا" },

  "brands.title": { en: "Our brands", ar: "علاماتنا" },
  "brands.subtitle": { en: "Four trusted brands, one curated portfolio.", ar: "أربع علامات موثوقة، باقة واحدة منتقاة." },

  "spotlight.title": { en: "Featured products", ar: "منتجات مميزة" },

  "about.title": { en: "About Curemed", ar: "عن كيورميد" },
  "about.body": {
    en: "Curemed is a Kuwait-based pharmaceuticals and medical supplies company. We carefully select partner brands and product portfolios based on quality, efficacy and safety — supported by experienced medical and sales representatives.",
    ar: "كيورميد شركة كويتية متخصصة في توزيع الأدوية والمستلزمات الطبية. نختار شركاءنا ومنتجاتنا بعناية وفقاً لمعايير الجودة والفعالية والسلامة، يدعمنا فريق محترف من المندوبين الطبيين وذوي الخبرة.",
  },

  "pillars.title": { en: "What we do", ar: "ماذا نقدم" },
 "pillars.eyebrow": { en: "Our Expertise", ar: "خبراتنا" },
 "pillars.subtitle": {
   en: "Four pillars that define how we care for every Kuwaiti home.",
   ar: "أربع ركائز تحدد كيف نعتني بكل بيت كويتي.",
 },
  "pillars.pharma.title": { en: "Pharmaceuticals", ar: "الأدوية" },
  "pillars.pharma.body": { en: "Trusted medicines and OTC solutions.", ar: "أدوية موثوقة وحلول صحية متاحة دون وصفة." },
  "pillars.skincare.title": { en: "Skincare", ar: "العناية بالبشرة" },
  "pillars.skincare.body": { en: "Dermatologically tested daily care.", ar: "عناية يومية مختبرة جلدياً." },
  "pillars.wellness.title": { en: "Food Supplement", ar: "المكملات الغذائية" },
  "pillars.wellness.body": { en: "Natural supplements for daily nutrition and vitality.", ar: "مكملات طبيعية للتغذية اليومية والحيوية." },
  "pillars.medical.title": { en: "Medical supplies", ar: "المستلزمات الطبية" },
  "pillars.medical.body": { en: "Equipment for clinics and homes.", ar: "معدات للعيادات والمنازل." },

  "testimonials.title": { en: "What people say", ar: "آراء عملائنا" },
  "testimonials.verifiedReview": { en: "Verified review", ar: "مراجعة موثقة" },
  "faq.title": { en: "Frequently asked questions", ar: "الأسئلة الشائعة" },

  "contact.title": { en: "Get in touch", ar: "تواصل معنا" },
  "contact.subtitle": { en: "Send us a message — we usually reply within one business day.", ar: "أرسل لنا رسالة — نرد عادةً خلال يوم عمل واحد." },
  "contact.name": { en: "Your name", ar: "الاسم" },
  "contact.email": { en: "Email", ar: "البريد الإلكتروني" },
  "contact.phone": { en: "Phone (optional)", ar: "الهاتف (اختياري)" },
  "contact.subject": { en: "Subject", ar: "الموضوع" },
  "contact.message": { en: "Message", ar: "الرسالة" },
  "contact.send": { en: "Send message", ar: "إرسال" },
  "contact.success": { en: "Thanks! Your message has been received.", ar: "شكراً! تم استلام رسالتك." },
  "contact.error": { en: "Please fill out all required fields.", ar: "يرجى تعبئة جميع الحقول المطلوبة." },

  "newsletter.title": { en: "Stay in the loop", ar: "ابقَ على اطلاع" },
  "newsletter.subtitle": { en: "New products, offers and brand news — straight to your inbox.", ar: "منتجات جديدة وعروض وأخبار العلامات مباشرة إلى بريدك." },
  "newsletter.placeholder": { en: "your@email.com", ar: "بريدك@example.com" },
  "newsletter.subscribe": { en: "Subscribe", ar: "اشترك" },
  "newsletter.success": { en: "Subscribed! Welcome aboard.", ar: "تم الاشتراك! أهلاً بك." },

  "footer.rights": { en: "All rights reserved.", ar: "جميع الحقوق محفوظة." },
  "footer.mohLicense": {
    en: "Licensed by the Ministry of Health under license number COS-2026-0010.",
    ar: "مرخّصة من وزارة الصحة تحت رقم COS-2026-0010.",
  },

  "loader.tagline": { en: "Trusted healthcare solutions", ar: "حلول الرعاية الصحية الموثوقة" },

  "product.ingredients": { en: "Ingredients", ar: "المكونات" },
  "product.benefits": { en: "Benefits", ar: "الفوائد" },
  "product.usage": { en: "How to use", ar: "طريقة الاستخدام" },
  "product.size": { en: "Size", ar: "الحجم" },
  "product.sku": { en: "SKU", ar: "رمز المنتج" },
  "product.description": { en: "Description", ar: "الوصف" },
  "product.inquire": { en: "Inquire about this product", ar: "استفسر عن هذا المنتج" },
  "product.brand": { en: "Brand", ar: "العلامة" },
  "product.category": { en: "Category", ar: "الفئة" },

  "admin.login.title": { en: "Admin sign in", ar: "تسجيل دخول الإدارة" },
  "admin.login.password": { en: "Password", ar: "كلمة المرور" },
  "admin.login.submit": { en: "Sign in", ar: "تسجيل الدخول" },
  "admin.login.invalid": { en: "Incorrect password.", ar: "كلمة المرور غير صحيحة." },

  "categories.title": { en: "Shop by category", ar: "تسوّق حسب الفئة" },
  "categories.subtitle": { en: "Find what you need, by area of care.", ar: "اعثر على ما تحتاجه حسب مجال العناية." },
  "categories.product": { en: "product", ar: "منتج" },
  "categories.products": { en: "products", ar: "منتجات" },
  "category.allProducts": { en: "All products", ar: "جميع المنتجات" },
  "products.loadError": { en: "We couldn't load the products. Please try again shortly.", ar: "تعذّر تحميل المنتجات. يرجى إعادة المحاولة بعد قليل." },
  "brand.noProducts": { en: "No products for this brand yet.", ar: "لا توجد منتجات لهذه العلامة التجارية بعد." },
  "category.noProducts": { en: "No products in this category yet.", ar: "لا توجد منتجات في هذه الفئة بعد." },
  "category.noMatches": { en: "No products match your filters.", ar: "لا توجد منتجات تطابق التصفية." },
  "category.searchPh": { en: "Search products…", ar: "ابحث عن المنتجات…" },
  "category.sortBy": { en: "Sort by", ar: "ترتيب حسب" },
  "category.sort.newest": { en: "Newest", ar: "الأحدث" },
  "category.sort.priceAsc": { en: "Price: Low → High", ar: "السعر: من الأقل" },
  "category.sort.priceDesc": { en: "Price: High → Low", ar: "السعر: من الأعلى" },
  "category.sort.nameAsc": { en: "Name: A → Z", ar: "الاسم: أ → ي" },
  "category.sort.nameDesc": { en: "Name: Z → A", ar: "الاسم: ي → أ" },
  "filter.title": { en: "Filter by", ar: "تصفية حسب" },
  "filter.areas": { en: "Areas", ar: "المجالات" },
  "filter.clear": { en: "Clear filters", ar: "إزالة التصفية" },

  "discount.was": { en: "Was", ar: "كان" },
  "discount.now": { en: "Now", ar: "الآن" },
  "discount.badge": { en: "OFF", ar: "خصم" },
  "discount.title": { en: "Special offers", ar: "عروض خاصة" },
  "discount.subtitle": { en: "Save more on these limited-time deals.", ar: "وفّر أكثر مع هذه العروض لفترة محدودة." },
  "filter.discounted": { en: "Discounted only", ar: "العروض فقط" },
  "filter.discount": { en: "Discount", ar: "الخصم" },
  "filter.discount.any": { en: "Any", ar: "الكل" },
  "filter.discount.onSale": { en: "On sale", ar: "عليها خصم" },
  "filter.discount.10": { en: "10% or more", ar: "10٪ أو أكثر" },
  "filter.discount.20": { en: "20% or more", ar: "20٪ أو أكثر" },
  "filter.discount.30": { en: "30% or more", ar: "30٪ أو أكثر" },
  "filter.discount.50": { en: "50% or more", ar: "50٪ أو أكثر" },
  "discount.save": { en: "You save", ar: "توفّر" },
  "discount.off": { en: "OFF", ar: "خصم" },
  "category.subcategories": { en: "Subcategories", ar: "الفئات الفرعية" },
  "viewing.now": { en: "viewing now", ar: "يتصفحون الآن" },

  // About Us page
  "about.hero.eyebrow": { en: "About Curemed", ar: "عن كيورميد" },
  "about.hero.title": {
    en: "Your trusted healthcare partner in Kuwait",
    ar: "شريكك الموثوق في الرعاية الصحية في الكويت",
  },
  "about.hero.subtitle": {
    en: "Curemed is a Kuwait-based pharmaceutical and medical supplies distribution company, bringing the world's most trusted health, wellness and beauty brands to the Kuwaiti market — backed by a highly trained medical and sales team.",
    ar: "كيورميد شركة كويتية متخصصة في توزيع المستحضرات الصيدلانية والمستلزمات الطبية، تقدم أفضل العلامات العالمية في الصحة والعافية والجمال للسوق الكويتي — بدعم من فريق طبي ومبيعات مؤهل تأهيلاً عالياً.",
  },

  "about.story.title": { en: "Our Story", ar: "قصتنا" },
  "about.story.body": {
    en: "Curemed was built on a simple but powerful belief: that people in Kuwait deserve access to the same world-class health, skincare, and wellness innovations that are changing lives globally.\n\nWe started by identifying a gap in the Kuwaiti market — a lack of specialized, trustworthy distributors who could not only supply premium international brands but also educate, support, and serve the healthcare professionals and consumers who rely on them every day.\n\nFrom that foundation, Curemed has grown into a multi-brand distribution partner spanning dermatology, skincare, natural personal care, Ayurvedic nutrition, ENT and respiratory care, immune health supplements, and modern lifestyle wellness — all under one trusted Kuwaiti company.",
    ar: "تأسست كيورميد على قناعة بسيطة وقوية: أن أهل الكويت يستحقون الوصول إلى نفس ابتكارات الصحة والعناية بالبشرة والعافية العالمية التي تغيّر حياة الناس حول العالم.\n\nبدأنا برصد فجوة في السوق الكويتي — نقص الموزعين المتخصصين الموثوقين القادرين ليس فقط على توفير العلامات العالمية المتميزة، بل أيضاً على تثقيف ودعم وخدمة المهنيين الصحيين والمستهلكين الذين يعتمدون عليها يومياً.\n\nمن هذا الأساس، نمت كيورميد لتصبح شريك توزيع متعدد العلامات يشمل الأمراض الجلدية والعناية بالبشرة والعناية الشخصية الطبيعية والتغذية الأيورفيدية وعناية الأنف والأذن والتنفس ومكملات المناعة وعافية نمط الحياة الحديث — كل ذلك تحت مظلة شركة كويتية موثوقة واحدة.",
  },

  "about.mission.title": { en: "Our Mission", ar: "مهمتنا" },
  "about.mission.body": {
    en: "To improve the quality of life of people in Kuwait by connecting them with the world's most trusted and effective health, wellness, and personal care solutions — supported by a professional, knowledgeable, and caring team.",
    ar: "تحسين جودة حياة الناس في الكويت من خلال ربطهم بأكثر حلول الصحة والعافية والعناية الشخصية موثوقية وفعالية في العالم — بدعم من فريق محترف وعلى دراية ومهتم.",
  },

  "about.vision.title": { en: "Our Vision", ar: "رؤيتنا" },
  "about.vision.body": {
    en: "To be Kuwait's most trusted multi-specialty health and wellness distribution company — recognized for the quality of our portfolio, the depth of our expertise, and the lasting impact we make on the health of the communities we serve.",
    ar: "أن نكون أكثر شركات توزيع الصحة والعافية متعددة التخصصات موثوقية في الكويت — معترفاً بنا لجودة محفظتنا وعمق خبرتنا والأثر الدائم الذي نُحدثه في صحة المجتمعات التي نخدمها.",
  },

  "about.pillars.title": { en: "Our Three Pillars", ar: "ركائزنا الثلاث" },
  "about.pillars.subtitle": {
    en: "How we deliver on our promise — every day.",
    ar: "كيف نلتزم بوعدنا — كل يوم.",
  },
  "about.pillars.quality.title": { en: "Quality", ar: "الجودة" },
  "about.pillars.quality.body": {
    en: "Every brand and product we carry is held to the highest standards of efficacy, safety, and scientific credibility — products we'd recommend to our own families.",
    ar: "كل علامة ومنتج نقدمه يخضع لأعلى معايير الفعالية والسلامة والمصداقية العلمية — منتجات نوصي بها لعائلاتنا أنفسنا.",
  },
  "about.pillars.partnership.title": { en: "Partnership", ar: "الشراكة" },
  "about.pillars.partnership.body": {
    en: "Great distribution is built on genuine relationships — with our brand principals, healthcare partners, and customers. We offer expertise, responsiveness, and a team that stands behind every product.",
    ar: "يُبنى التوزيع الناجح على علاقات حقيقية — مع شركائنا في العلامات والصحة وعملائنا. نقدم الخبرة وسرعة الاستجابة وفريقاً يقف خلف كل منتج.",
  },
  "about.pillars.accessibility.title": { en: "Accessibility", ar: "إتاحة الوصول" },
  "about.pillars.accessibility.body": {
    en: "World-class health innovation should not be out of reach. We make our portfolio available to pharmacies, clinics, and consumers across Kuwait with fair pricing and reliable supply.",
    ar: "يجب ألا تكون ابتكارات الصحة العالمية بعيدة المنال. نتيح محفظتنا للصيدليات والعيادات والمستهلكين في الكويت بأسعار عادلة وإمداد موثوق.",
  },

  "about.why.title": { en: "Why Choose Curemed", ar: "لماذا كيورميد" },
  "about.why.subtitle": {
    en: "What we offer, and what it means for you.",
    ar: "ما نقدمه وما يعنيه لك.",
  },
  "about.why.portfolio.title": { en: "Curated international portfolio", ar: "محفظة عالمية منتقاة" },
  "about.why.portfolio.body": {
    en: "Access to proven, globally recognized brands selected with care.",
    ar: "وصول إلى علامات عالمية مُثبتة ومعروفة، مُختارة بعناية.",
  },
  "about.why.team.title": { en: "Highly trained team", ar: "فريق مُدرّب باحترافية" },
  "about.why.team.body": {
    en: "Expert medical and sales representatives who guide and educate at every step.",
    ar: "مندوبون طبيون ومبيعات خبراء يرشدونك ويوعّون في كل خطوة.",
  },
  "about.why.logistics.title": { en: "Reliable supply", ar: "إمداد موثوق" },
  "about.why.logistics.body": {
    en: "Consistent product availability — no disruption to your service.",
    ar: "توفر دائم للمنتجات — دون انقطاع في خدمتك.",
  },
  "about.why.expertise.title": { en: "Multi-category expertise", ar: "خبرة متعددة الفئات" },
  "about.why.expertise.body": {
    en: "One trusted partner for skincare, supplements, ENT, nutrition and more.",
    ar: "شريك موثوق واحد للعناية بالبشرة والمكملات والأنف والأذن والتغذية والمزيد.",
  },
  "about.why.presence.title": { en: "Local presence, global standards", ar: "حضور محلي بمعايير عالمية" },
  "about.why.presence.body": {
    en: "Fast, responsive service backed by international brand credibility.",
    ar: "خدمة سريعة ومتجاوبة مدعومة بمصداقية العلامات العالمية.",
  },
  "about.why.support.title": { en: "Full distributor support", ar: "دعم توزيع كامل" },
  "about.why.support.body": {
    en: "Training, marketing materials and after-sales service included.",
    ar: "يشمل التدريب والمواد التسويقية وخدمة ما بعد البيع.",
  },

  "about.values.title": { en: "Our Values", ar: "قيمنا" },
  "about.values.integrity.title": { en: "Integrity", ar: "النزاهة" },
  "about.values.integrity.body": {
    en: "Transparent about what products can and cannot do.",
    ar: "شفافية تامة بشأن ما تستطيع المنتجات وما لا تستطيع تقديمه.",
  },
  "about.values.excellence.title": { en: "Excellence", ar: "التميّز" },
  "about.values.excellence.body": {
    en: "High standards for ourselves and our brand partners.",
    ar: "معايير عالية لأنفسنا ولشركائنا في العلامات.",
  },
  "about.values.care.title": { en: "Care", ar: "الاهتمام" },
  "about.values.care.body": {
    en: "Behind every product is a person who needs help.",
    ar: "وراء كل منتج إنسان يحتاج إلى المساعدة.",
  },
  "about.values.innovation.title": { en: "Innovation", ar: "الابتكار" },
  "about.values.innovation.body": {
    en: "Seeking out brands offering genuine solutions to unmet needs.",
    ar: "البحث عن علامات تقدم حلولاً حقيقية لاحتياجات لم تُلبَّ.",
  },
  "about.values.partnership.title": { en: "Partnership", ar: "الشراكة" },
  "about.values.partnership.body": {
    en: "We succeed when our clients and partners succeed.",
    ar: "ننجح عندما ينجح عملاؤنا وشركاؤنا.",
  },

  // Contact page additions
  "contact.address.title": { en: "Address", ar: "العنوان" },
  "contact.address.body": {
    en: "Kuwait – Hawally – Tunis St – Grand Hyper Complex, Floor 2, Office 2",
    ar: "الكويت – حولي – شارع تونس – مجمع جراند هايبر، الدور الثاني، مكتب 2",
  },
  "contact.phone.title": { en: "Phone", ar: "الهاتف" },
  "contact.email.title": { en: "Email", ar: "البريد الإلكتروني" },
  "contact.hours.title": { en: "Working Hours", ar: "ساعات العمل" },
  "contact.hours.weekdays": {
    en: "Sunday – Thursday: 8:00 AM – 4:00 PM",
    ar: "الأحد – الخميس: 8:00 صباحاً – 4:00 مساءً",
  },
  "contact.hours.weekend": {
    en: "Friday & Saturday: Closed",
    ar: "الجمعة والسبت: مغلق",
  },
  "contact.location.title": { en: "Find us on the map", ar: "موقعنا على الخريطة" },
};

// Account / auth keys
TRANSLATIONS["nav.account"] = { en: "Account", ar: "حسابي" };
TRANSLATIONS["nav.signin"] = { en: "Sign in", ar: "تسجيل الدخول" };
TRANSLATIONS["nav.signup"] = { en: "Sign up", ar: "إنشاء حساب" };
TRANSLATIONS["nav.signout"] = { en: "Sign out", ar: "تسجيل الخروج" };
TRANSLATIONS["nav.myOrders"] = { en: "My orders", ar: "طلباتي" };
TRANSLATIONS["nav.notifications"] = { en: "Notifications", ar: "الإشعارات" };
TRANSLATIONS["nav.partners"] = { en: "Partners", ar: "شركاؤنا" };

TRANSLATIONS["auth.email"] = { en: "Email", ar: "البريد الإلكتروني" };
TRANSLATIONS["auth.password"] = { en: "Password", ar: "كلمة المرور" };
TRANSLATIONS["auth.fullName"] = { en: "Full name", ar: "الاسم الكامل" };
TRANSLATIONS["auth.phone"] = { en: "Phone", ar: "رقم الهاتف" };
TRANSLATIONS["auth.signin.title"] = { en: "Welcome back", ar: "مرحباً بعودتك" };
TRANSLATIONS["auth.signup.title"] = { en: "Create your account", ar: "إنشاء حسابك" };
TRANSLATIONS["auth.signin.cta"] = { en: "Sign in", ar: "تسجيل الدخول" };
TRANSLATIONS["auth.signup.cta"] = { en: "Create account", ar: "إنشاء الحساب" };
TRANSLATIONS["auth.forgot"] = { en: "Forgot password?", ar: "نسيت كلمة المرور؟" };
TRANSLATIONS["auth.haveAccount"] = { en: "Have an account?", ar: "لديك حساب؟" };
TRANSLATIONS["auth.noAccount"] = { en: "Need an account?", ar: "ليس لديك حساب؟" };
TRANSLATIONS["auth.continueGoogle"] = { en: "Continue with Google", ar: "المتابعة مع جوجل" };
TRANSLATIONS["auth.or"] = { en: "or", ar: "أو" };
TRANSLATIONS["auth.reset.title"] = { en: "Reset your password", ar: "إعادة تعيين كلمة المرور" };
TRANSLATIONS["auth.reset.cta"] = { en: "Send reset link", ar: "إرسال رابط الاستعادة" };
TRANSLATIONS["auth.reset.body"] = { en: "Enter your email and we'll send you a link to reset your password.", ar: "أدخل بريدك الإلكتروني وسنرسل لك رابطًا لإعادة تعيين كلمة المرور." };
TRANSLATIONS["auth.newPassword"] = { en: "New password", ar: "كلمة المرور الجديدة" };
TRANSLATIONS["auth.updatePassword"] = { en: "Update password", ar: "تحديث كلمة المرور" };
TRANSLATIONS["auth.checkEmail"] = { en: "Check your inbox for a confirmation link.", ar: "تحقق من بريدك للحصول على رابط التأكيد." };

TRANSLATIONS["account.title"] = { en: "My account", ar: "حسابي" };
TRANSLATIONS["account.tabs.profile"] = { en: "Profile", ar: "الملف الشخصي" };
TRANSLATIONS["account.tabs.orders"] = { en: "Orders", ar: "الطلبات" };
TRANSLATIONS["account.tabs.notifications"] = { en: "Notifications", ar: "الإشعارات" };
TRANSLATIONS["account.tabs.security"] = { en: "Security", ar: "الأمان" };
TRANSLATIONS["account.save"] = { en: "Save changes", ar: "حفظ التغييرات" };
TRANSLATIONS["account.uploadAvatar"] = { en: "Upload photo", ar: "رفع صورة" };
TRANSLATIONS["account.changePassword"] = { en: "Change password", ar: "تغيير كلمة المرور" };
TRANSLATIONS["account.setPassword"] = { en: "Set a password", ar: "تعيين كلمة مرور" };
TRANSLATIONS["account.setPasswordHint"] = {
  en: "You signed in with Google. Set a password to also enable email & password login with the same account.",
  ar: "لقد سجّلت الدخول عبر Google. عيّن كلمة مرور لتتمكن أيضًا من تسجيل الدخول بالبريد الإلكتروني وكلمة المرور لنفس الحساب.",
};
TRANSLATIONS["account.noOrders"] = { en: "You haven't placed any orders yet.", ar: "لم تقم بأي طلب بعد." };
TRANSLATIONS["account.noNotifications"] = { en: "No notifications yet.", ar: "لا توجد إشعارات." };
TRANSLATIONS["account.markAllRead"] = { en: "Mark all as read", ar: "تعيين الكل كمقروء" };

TRANSLATIONS["coupon.label"] = { en: "Promo code", ar: "كود الخصم" };
TRANSLATIONS["coupon.apply"] = { en: "Apply", ar: "تطبيق" };
TRANSLATIONS["coupon.applied"] = { en: "Coupon applied", ar: "تم تطبيق الكوبون" };
TRANSLATIONS["coupon.remove"] = { en: "Remove", ar: "إزالة" };
TRANSLATIONS["coupon.discount"] = { en: "Discount", ar: "الخصم" };

// ============= Reviews =============
TRANSLATIONS["reviews.title"] = { en: "Customer reviews", ar: "آراء العملاء" };
TRANSLATIONS["reviews.empty"] = { en: "No reviews yet. Be the first to share your experience!", ar: "لا توجد مراجعات بعد. كن أول من يشارك تجربته!" };
TRANSLATIONS["reviews.write"] = { en: "Write a review", ar: "اكتب مراجعة" };
TRANSLATIONS["reviews.disclaimer"] = { en: "Reviews are visible after approval. Email is optional and never shown publicly.", ar: "تظهر المراجعات بعد الموافقة عليها. البريد الإلكتروني اختياري ولن يُعرض علنياً." };
TRANSLATIONS["reviews.name"] = { en: "Your name *", ar: "الاسم *" };
TRANSLATIONS["reviews.email"] = { en: "Email (optional)", ar: "البريد الإلكتروني (اختياري)" };
TRANSLATIONS["reviews.rating"] = { en: "Rating *", ar: "التقييم *" };
TRANSLATIONS["reviews.comment"] = { en: "Your review *", ar: "مراجعتك *" };
TRANSLATIONS["reviews.commentPh"] = { en: "What did you like? How did it work for you?", ar: "ما الذي أعجبك؟ كيف كانت تجربتك معه؟" };
TRANSLATIONS["reviews.submit"] = { en: "Submit review", ar: "إرسال المراجعة" };
TRANSLATIONS["reviews.error.name"] = { en: "Please enter your name", ar: "يرجى إدخال اسمك" };
TRANSLATIONS["reviews.error.rating"] = { en: "Please pick a rating", ar: "يرجى اختيار تقييم" };
TRANSLATIONS["reviews.error.comment"] = { en: "Please write a short review", ar: "يرجى كتابة مراجعة قصيرة" };
TRANSLATIONS["reviews.success"] = { en: "Thanks! Your review will appear once approved.", ar: "شكراً! ستظهر مراجعتك بعد الموافقة عليها." };
TRANSLATIONS["reviews.submitFail"] = { en: "Failed to submit", ar: "تعذر الإرسال" };
TRANSLATIONS["reviews.starsAria"] = { en: "stars", ar: "نجوم" };

// ============= Cart aria labels =============
TRANSLATIONS["cart.decrease"] = { en: "Decrease quantity", ar: "إنقاص الكمية" };
TRANSLATIONS["cart.increase"] = { en: "Increase quantity", ar: "زيادة الكمية" };
TRANSLATIONS["cart.remove"] = { en: "Remove item", ar: "إزالة المنتج" };

// ============= Brand "Why" badges =============
TRANSLATIONS["brand.why.title"] = { en: "Why {brand}", ar: "لماذا {brand}" };
TRANSLATIONS["brand.why.clinical"] = { en: "Clinically tested", ar: "مختبر سريرياً" };
TRANSLATIONS["brand.why.trusted"] = { en: "Trusted quality", ar: "جودة موثوقة" };
TRANSLATIONS["brand.why.skinFriendly"] = { en: "Skin-friendly", ar: "لطيف على البشرة" };
TRANSLATIONS["brand.why.awardWinning"] = { en: "Award-winning", ar: "حائز على جوائز" };

// ============= 404 page =============
TRANSLATIONS["notfound.title"] = { en: "Page not found", ar: "الصفحة غير موجودة" };
TRANSLATIONS["notfound.subtitle"] = { en: "The page you're looking for doesn't exist or has been moved.", ar: "الصفحة التي تبحث عنها غير موجودة أو تم نقلها." };
TRANSLATIONS["notfound.cta"] = { en: "Return to Home", ar: "العودة إلى الرئيسية" };

// ============= Account extras =============
TRANSLATIONS["account.viewOrder"] = { en: "View", ar: "عرض" };
TRANSLATIONS["account.uploadOk"] = { en: "Photo updated", ar: "تم تحديث الصورة" };
TRANSLATIONS["account.uploadFail"] = { en: "Upload failed", ar: "فشل الرفع" };
TRANSLATIONS["account.profileSaved"] = { en: "Profile saved", ar: "تم حفظ الملف الشخصي" };
TRANSLATIONS["account.saveFail"] = { en: "Save failed", ar: "فشل الحفظ" };
TRANSLATIONS["account.passwordOk"] = { en: "Password updated", ar: "تم تحديث كلمة المرور" };
TRANSLATIONS["account.passwordFail"] = { en: "Failed to update password", ar: "تعذر تحديث كلمة المرور" };
TRANSLATIONS["account.passwordMin"] = { en: "Password must be at least 6 characters", ar: "يجب أن تتكون كلمة المرور من 6 أحرف على الأقل" };

// ============= Header / nav extras =============
TRANSLATIONS["header.toggleLang"] = { en: "Toggle language", ar: "تغيير اللغة" };
TRANSLATIONS["header.toggleTheme"] = { en: "Toggle theme", ar: "تغيير السمة" };
TRANSLATIONS["header.menu"] = { en: "Menu", ar: "القائمة" };
TRANSLATIONS["header.notifications"] = { en: "Notifications", ar: "الإشعارات" };
TRANSLATIONS["header.account"] = { en: "Account", ar: "الحساب" };
TRANSLATIONS["header.viewLink"] = { en: "View", ar: "عرض" };

// ============= WhatsApp =============
TRANSLATIONS["whatsapp.label"] = { en: "Chat on WhatsApp", ar: "تواصل عبر واتساب" };

// ============= Category page extras =============
TRANSLATIONS["category.productSingular"] = { en: "product", ar: "منتج" };
TRANSLATIONS["category.productPlural"] = { en: "products", ar: "منتجات" };

// ============= Product detail =============
TRANSLATIONS["product.viewArrow"] = { en: "View →", ar: "عرض ←" };

// ============= Landing-page themes (src/lib/landingThemes.ts) =============
// Section chrome only. Every substantive claim on a landing page comes from the
// product row, so one theme can be applied to any product without asserting
// something that is only true of another.
TRANSLATIONS["landing.nav.overview"] = { en: "Overview", ar: "نظرة عامة" };
TRANSLATIONS["landing.nav.benefits"] = { en: "Benefits", ar: "الفوائد" };
TRANSLATIONS["landing.nav.ingredients"] = { en: "Ingredients", ar: "المكونات" };
TRANSLATIONS["landing.nav.reviews"] = { en: "Reviews", ar: "المراجعات" };

TRANSLATIONS["landing.highlights.eyebrow"] = { en: "Why it stands out", ar: "لماذا يتميّز" };
TRANSLATIONS["landing.highlights.title"] = { en: "Key highlights", ar: "أبرز المميزات" };

TRANSLATIONS["landing.benefits.eyebrow"] = { en: "Why customers choose it", ar: "لماذا يختاره العملاء" };
TRANSLATIONS["landing.benefits.title"] = { en: "Benefits that build over time", ar: "فوائد تتراكم مع الوقت" };

TRANSLATIONS["landing.ingredients.eyebrow"] = { en: "What's inside", ar: "ماذا يحتوي" };

TRANSLATIONS["landing.howto.eyebrow"] = { en: "Getting started", ar: "كيف تبدأ" };

TRANSLATIONS["landing.reviews.eyebrow"] = { en: "From our customers", ar: "من عملائنا" };

TRANSLATIONS["landing.cta.title"] = { en: "Ready to order?", ar: "جاهز للطلب؟" };
TRANSLATIONS["landing.cta.subtitle"] = { en: "Delivered across Kuwait.", ar: "توصيل لجميع مناطق الكويت." };

interface Ctx {
  lang: Lang;
  setLang: (l: Lang) => void;
  t: (key: string) => string;
  dir: "ltr" | "rtl";
}

const I18nContext = React.createContext<Ctx | null>(null);

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = React.useState<Lang>(() => {
    if (typeof window === "undefined") return "en";
    return (localStorage.getItem("curemed.lang") as Lang) || "en";
  });

  const setLang = React.useCallback((l: Lang) => {
    setLangState(l);
    localStorage.setItem("curemed.lang", l);
  }, []);

  const dir: "ltr" | "rtl" = lang === "ar" ? "rtl" : "ltr";

  React.useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = dir;
  }, [lang, dir]);

  const t = React.useCallback(
    (key: string) => TRANSLATIONS[key]?.[lang] ?? key,
    [lang],
  );

  return (
    <I18nContext.Provider value={{ lang, setLang, t, dir }}>
      {children}
    </I18nContext.Provider>
  );
}

export function I18nPreview({ lang, setLang, children }: {
  lang: Lang; setLang: (lang: Lang) => void; children: React.ReactNode;
}) {
  return (
    <I18nContext.Provider value={{
      lang, setLang, dir: lang === "ar" ? "rtl" : "ltr", t: (key) => TRANSLATIONS[key]?.[lang] ?? key,
    }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n() {
  const ctx = React.useContext(I18nContext);
  if (!ctx) {
    // Fallback prevents a blank screen if a stale HMR module copy is loaded
    // before the provider re-mounts. Returns identity translations.
    return {
      lang: "en" as Lang,
      setLang: () => {},
      t: (key: string) => TRANSLATIONS[key]?.en ?? key,
      dir: "ltr" as const,
    };
  }
  return ctx;
}
