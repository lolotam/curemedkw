import type { LandingAssets } from "./landingThemes";

// A slug alone is not a safe match if a product moves between brands.
const campaigns = [
  { brand: "hartington", slug: "lazonail-nail-care-gel", tone: "pearl",
    en: "Nail and cuticle care in a pen", ar: "قلم للعناية بالأظافر والجلد المحيط بها" },
  { brand: "hartington", slug: "nasodren-nasal-spray-50mg", tone: "sky",
    en: "A nasal spray with cyclamen extract", ar: "بخاخ للأنف بخلاصة السيكلامين" },
  { brand: "hartington", slug: "lazo-be-feet", tone: "sand",
    en: "Moisture for dry heels and elbows", ar: "ترطيب للكعبين والمرفقين الجافين" },
  { brand: "hartington", slug: "lazolex", tone: "leaf",
    en: "A topical emollient gel", ar: "جل مطرٍّ للاستخدام الموضعي" },
  { brand: "phytophar", slug: "lyso-syrup-100ml", tone: "amber",
    en: "Lyso in liquid form", ar: "ليسو على هيئة شراب" },
  { brand: "phytophar", slug: "lyso-30mg-30-capsules", tone: "indigo",
    en: "Lyso in a pack of 30 capsules", ar: "ليسو في عبوة تضم ٣٠ كبسولة" },
] as const;

export function productCampaign(brand: string, slug: string) {
  return campaigns.find(item => item.brand === brand && item.slug === slug);
}

export function campaignArtwork(brand: string, slug: string): LandingAssets {
  const campaign = productCampaign(brand, slug);
  if (!campaign) return {};
  const base = `/landing/${campaign.brand}/${campaign.slug}/`;
  return Object.fromEntries(
    ["hero", "highlights", "benefits", "ingredients", "howToUse", "closing"]
      .map(key => [key, [base + key + ".webp"]]),
  );
}

// Some catalogue entries have copy in only one language or only in the
// description. Keep saved translations authoritative. Never extrapolate doses.
export function campaignDetails(brand: string, slug: string, ar: boolean) {
  const item = productCampaign(brand, slug);
  if (!item) return;
  if (item.slug === "nasodren-nasal-spray-50mg") {
    return {
      benefits: ar ? ["يساعد على تصريف المخاط من الأنف والجيوب الأنفية."] : ["Helps clear mucus from the nose and sinuses."],
      ingredients: ar ? ["خلاصة السيكلامين الأوروبي", "ماء للتحضير"] : ["Cyclamen europaeum extract", "Water for reconstitution"],
      usage: ar
        ? "اتبع النشرة المرفقة لتحضير المحلول قبل أول استخدام. لا تستنشق أثناء الرش وتجنب ملامسة العينين."
        : "Follow the enclosed leaflet to prepare the solution before first use. Do not inhale while spraying. Avoid contact with the eyes.",
    };
  }
  if (item.slug === "lyso-syrup-100ml") {
    return {
      usage: ar ? "اتبع النشرة المرفقة واسأل الصيدلي عن الجرعة المناسبة للعمر."
        : "Follow the enclosed leaflet and ask your pharmacist for the appropriate dose for the patient’s age.",
    };
  }
}

const ingredientNames: Record<string, string> = {
  "Unique Hydrating Complex": "مركّب مرطّب",
  "Skin Repair Agents": "مكوّنات لدعم ترميم البشرة",
  "Walnut Extract": "مستخلص الجوز",
  "Walnut extract": "مستخلص الجوز",
  "Cross polymer of cyclomethicone and dimethicone": "بوليمر متشابك من السيكلوميثيكون والديميثيكون",
  "Decamethylcyclopentasiloxane": "ديكاميثيل سيكلوبنتاسيلوكسان",
  "Lauryl PEG/PPG-18/18 meticona": "لوريل PEG/PPG-18/18 ميثيكون",
  "Lysozyme Hydrochloride": "هيدروكلوريد الليزوزيم",
};

/** Preserve each imported bullet as one chip, including wrapped lines. */
export function campaignIngredients(lines: string[], ar: boolean): string[] {
  const list = lines.filter(line => !/^(key ingredients|المكونات الرئيسية)$/i.test(line.trim()));
  const bullets = list[0]?.trim().startsWith("•") && list.some((line, i) => i && line.trim().startsWith("•"));
  const items = bullets ? list.join(" ").split("•").map(text => text.trim()).filter(Boolean) : list;
  return items.map(item => {
    if (!ar) return item;
    const [name, ...rest] = item.split(" — ");
    const translated = Object.prototype.hasOwnProperty.call(ingredientNames, name) ? ingredientNames[name] : name;
    return [translated, ...rest].join(" — ");
  });
}
