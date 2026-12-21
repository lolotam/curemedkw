import type { Product } from "./db";
import { campaignDetails, campaignIngredients, HUALUN_PATCH } from "./productCampaigns";

// Only replace the original import. Future edits in the catalogue win.
const arabicTitles: Record<string, readonly [string, string]> = {
  "aluminum-free-stick-deodorant-in-paper-barrel-for-men-women-cedar-lime-2-25-oz":
    ["مزيل عرق خالي من الألومنيوم في أنبوب ورقي للرجال والنساء (خشب الأرز والليمون) 2.25 أوقية", "مزيل عرق ستيك من لافز برائحة خشب الأرز والليمون الأخضر في عبوة ورقية"],
  "aluminum-free-stick-deodorant-in-paper-barrel-for-men-women-citrus-bergamot-2-25-oz":
    ["مزيل عرق خالٍ من الألومنيوم في أنبوب ورقي للرجال والنساء (حمضيات وبرغموت) 2.25 أونصة", "مزيل عرق ستيك من لافز برائحة الحمضيات والبرغموت في عبوة ورقية"],
  "aluminum-free-stick-deodorant-in-paper-barrel-for-men-women-lavender-aloe-2-25-oz":
    ["مزيل رائحة العرق خالٍ من الألومنيوم في عبوة ورقية للرجال والنساء (لافندر وصبار الألوفيرا) 2.25 أونصة", "مزيل عرق ستيك من لافز برائحة اللافندر والألوفيرا في عبوة ورقية"],
  "aluminum-free-stick-deodorant-in-paper-barrel-for-men-women-rose-coriander-2-25-oz":
    ["مزيل عرق خالٍ من الألومنيوم للرجال والنساء (الورد والكزبرة) 2.25 أونصة", "مزيل عرق ستيك من لافز برائحة الورد والكزبرة في عبوة ورقية"],
  "lafe-s-crystal-rock-salt-aluminum-free-deodorant":
    ["مزيل العرق من Lafe", "مزيل عرق لافز بالكريستال المعدني"],
  "lafe-s-crystal-rock-salt-aluminum-free-deodorant-mini-travel-size":
    ["مزيل العرق بمزيج أملاح الكريستال الصخرية من Lafe’s - صغير (حجم مناسب للسفر)", "مزيل عرق لافز بالكريستال المعدني للسفر"],
  "lafe-s-deodorant-roll-on-cedar-lime-fresh":
    ["مزيل العرق الدوار من Lafe's - خشب الأرز والليمون (منعش)", "مزيل عرق لافز رول أون بخشب الأرز والليمون الأخضر"],
  "lafe-s-deodorant-roll-on-extra-strength-coriander-tea-tree":
    ["مُزيل العرق الدوار من Lafe's - قوة إضافية (كزبرة + شجرة الشاي)", "مزيل عرق لافز رول أون بالكزبرة وشجرة الشاي"],
  "lafe-s-deodorant-roll-on-rose-coriander-bliss":
    ["مُزيل العرق الدوار من Lafe's - الورد + الكزبرة (Bliss)", "مزيل عرق لافز رول أون بالورد والكزبرة"],
  "lafe-s-deodorant-roll-on-unscented-fragrance-free":
    ["Lafe's مزيل عرق رول أون - بدون رائحة", "مزيل عرق لافز رول أون بدون عطر"],
  "lafe-s-deodorant-spray-unscented-fragrance-free-4-oz":
    ["Lafe's Deodorant Spray Unscented (خالٍ من العطر) - 4 أوقية.", "مزيل عرق لافز بخاخ بدون عطر، 4 أونصات"],
  "lafe-s-deodorant-spray-unscented-fragrance-free-8-oz":
    ["بخاخ مزيل العرق من Lafe's بدون رائحة - 8 أوقية", "مزيل عرق لافز بخاخ بدون عطر، 8 أونصات"],
  "lafe-s-deodorant-stick-cedar-lime-fresh":
    ["Lafe's مزيل العرق - خشب الأرز والليمون ( منعش )", "مزيل عرق لافز ستيك بخشب الأرز والليمون الأخضر"],
  "lafe-s-deodorant-stick-citrus-bergamot-active":
    ["Lafe's مزيل العرق - حمضيات + برغموت (فعال)", "مزيل عرق لافز ستيك بالحمضيات والبرغموت"],
  "lafe-s-deodorant-stick-extra-strength-tea-tree":
    ["لصاق مزيل العرق من Lafe's - قوة إضافية (شجرة الشاي)", "مزيل عرق لافز ستيك بقوة إضافية بزيت شجرة الشاي"],
  "lafe-s-deodorant-stick-lavender-aloe-soothe":
    ["\"", "مزيل عرق لافز ستيك باللافندر والألوفيرا"],
  "lafe-s-deodorant-stick-rose-coriander-bliss":
    ["لصقة مزيل عرق Lafe's - الورد + الكزبرة (Bliss)", "مزيل عرق لافز ستيك بالورد والكزبرة"],
  "lafe-s-lavender-aloe-deodorant-spray-4-oz":
    ["مزيل العرق من Lafe's باللافندر والألوفيرا - بخاخ 4 أونصة", "مزيل عرق لافز بخاخ باللافندر والألوفيرا"],
  "lafe-s-lavender-aloe-roll-on-deodorant":
    ["مزيل العرق الدوار باللافندر والصبار من Lafe's", "مزيل عرق لافز رول أون باللافندر والألوفيرا"],
  "lafe-s-roll-on-deodorant-citrus-bergamot-active":
    ["مُزيل العرق رول أون سيتريس + برغموت (Active) من Lafe's", "مزيل عرق لافز رول أون بالحمضيات والبرغموت"],
  "lazo-be-feet": ["Lazo Be-Feet®", "كريم لازو بي فيت للقدمين والمرفقين"],
  "lazolex": ["Lazolex®", "جل لازوليكس الموضعي"],
  "nada-breath-belly-freshener-sugar-free-30cap-raspberry":
    ["Nada Breath & Belly Freshener Sugar Free 30Cap Raspberry", "كبسولات نادا لإنعاش النفس بتوت العليق بدون سكر، 30 كبسولة"],
};

export function storefrontIdentity(brand: string, slug: string, name: string, nameAr: string, size: string, mainImage: string) {
  const lafes = brand === "lafes";
  const patch = brand === "hualunhongli" && slug === HUALUN_PATCH;
  if (patch) {
    return {
      name: name === "HUALUN SELF HEATING FIR THERAPLAST LAST 12 HOURS 4PCS"
        ? "Hualun Self-Heating FIR Theraplast (4 Patches)" : name,
      nameAr: nameAr === "HUALUN لاصقات تسخين ذاتي بالأشعة تحت الحمراء البعيدة تدوم 12 ساعة 4 قطع"
        ? "لاصقات هوالون ذاتية التسخين بالأشعة تحت الحمراء البعيدة (4 قطع)" : nameAr,
      size: size === "19x7cm" ? "19 × 7 cm" : size,
      mainImage,
    };
  }
  const matchesBrand = lafes ? /^(aluminum-free-stick-|lafe-s-)/.test(slug)
    : brand === "hartington" ? slug.startsWith("lazo") : brand === "nada" && slug.startsWith("nada-");
  const replacement = matchesBrand && Object.prototype.hasOwnProperty.call(arabicTitles, slug) ? arabicTitles[slug] : undefined;
  const wrongPack = lafes && slug === "lafe-s-deodorant-stick-citrus-bergamot-active"
    && mainImage?.endsWith("/3f84ea3a-735b-4d4c-8d28-29fe3f0d0680.png");
  return {
    name: lafes && size === "2.25 oz" ? name.replace(/^Aluminum Free Stick Deodorant in PAPER BARREL for Men & Women \(([^)]+)\) 2\.25 oz$/,
      "Lafe's $1 Deodorant Stick in a Paper Tube") : name,
    nameAr: replacement && nameAr === replacement[0] ? replacement[1] : nameAr,
    size: lafes && slug.startsWith("lafe-s-deodorant-stick-") && size === "2.25 OZ/6G" ? "2.25 oz"
      : lafes && size ? size.replace(/oz\.$/i, "oz")
      : brand === "hartington" && slug === "lazonail-nail-care-gel" && size === "gel 10 m" ? "" : size,
    mainImage: wrongPack ? `/landing/lafes/${slug}/pack.webp` : mainImage,
  };
}

export function storefrontGallery(images: string[], brand?: string, slug?: string) {
  // The imported pouch photo says 8 hours, unlike the 12-hour retail carton.
  const patch = brand === "hualunhongli" && slug === HUALUN_PATCH;
  return (Array.isArray(images) ? images : []).filter(src => typeof src === "string" && src && !/^https?:\/\/(?:www\.)?pinterest\.com\/pin\/create\//i.test(src))
    .filter(src => !patch || !src.endsWith("/aab34e72-427d-460b-9f9d-af9151090c1e.png"))
    .map(src => src.replace(/^http:\/\/lafes\.com\//, "https://lafes.com/"));
}

// Keep unrelated wholesale terms and directions for another plaster out of
// the imported Arabic description. Preserve subsequent editorial copy.
function patchDisplay(product: Product) {
  const steps = (text: string) => (text || "").replace(/([.؛]) +(?=\d+\. )/g, "$1\n");
  return {
    longDescriptionAr: (product.longDescriptionAr || "").split(/\r?\n/).filter(line =>
      !/^- (?:يجب وضع لاصقة Gynecologic Moxa Plaster |تساعد على طرد السموم واسترخاء العضلات والأوتار\.|\*\*(?:الحد الأدنى لكمية الطلب|نطاق السعر|وقت التسليم|شروط الدفع|القدرة على التوريد)\*\*:)/.test(line),
    ).join("\n"),
    benefits: (product.benefits || []).filter(text => text !== "Dispels toxins"),
    benefitsAr: (product.benefitsAr || []).filter(text => text !== "طرد السموم"),
    usage: steps(product.usage),
    usageAr: steps(product.usageAr),
  };
}

// Storefront-only presentation. Never write computed copy or art to an editor draft.
export function storefrontProduct(product: Product): Product {
  const { brand, slug, nameAr, size, mainImage } = product;
  const en = campaignDetails(brand, slug, false);
  const ar = campaignDetails(brand, slug, true);
  const ingredients = product.ingredients?.length ? product.ingredients : en?.ingredients ?? [];
  const ingredientsAr = product.ingredientsAr?.length ? product.ingredientsAr : ar?.ingredients ?? ingredients;
  return {
    ...product,
    ...storefrontIdentity(brand, slug, product.name, nameAr, size, mainImage),
    gallery: storefrontGallery(product.gallery, brand, slug),
    benefits: product.benefits?.length ? product.benefits : en?.benefits ?? [],
    benefitsAr: product.benefitsAr?.length ? product.benefitsAr : ar?.benefits ?? [],
    usage: product.usage || en?.usage || "",
    usageAr: product.usageAr || ar?.usage || "",
    ingredients,
    ingredientsAr: campaignIngredients(ingredientsAr, true),
    ...(brand === "hualunhongli" && slug === HUALUN_PATCH && patchDisplay(product)),
  };
}
