import type { LandingAssets } from "./landingThemes";
import { lafesCampaigns } from "./lafesCampaigns";

export const HUALUN_PATCH = "hualun-self-heating-fir-theraplast-last-12-hours-4pcs";

// A slug alone is not a safe match if a product moves between brands.
const campaigns = [
  ...lafesCampaigns,
  { brand: "hualunhongli", slug: HUALUN_PATCH, tone: "thermal",
    en: "Targeted warmth in a flexible patch", ar: "دفء موضعي في لاصقة مرنة" },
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
  "Helianthus Annuus (Sunflower) Seed Oil": "زيت بذور دوار الشمس",
  "Cocos Nucifera (Coconut) Oil": "زيت جوز الهند",
  "Zea Mays (Corn) Starch": "نشا الذرة",
  "Euphorbia Cerifera (Candelilla) Wax": "شمع الكاندليلا",
  "Butyrospermum Parkii (Shea) Butter": "زبدة الشيا",
  "Copernicia Cerifera (Carnauba) Wax": "شمع الكرنوبا",
  "Citrus Aurantifolia (Lime) Oil": "زيت الليمون الأخضر",
  "Santalum Album (Sandalwood) Oil": "زيت خشب الصندل",
  "Citrus Aurantium Bergamia (Bergamot) Fruit Oil": "زيت ثمار البرغموت",
  "Juniperus Virginiana Oil": "زيت العرعر الفرجيني",
  "Rosmarinus Officinalis (Rosemary) Leaf Extract": "مستخلص أوراق إكليل الجبل",
  "Jojoba Esters": "إسترات الجوجوبا",
  "Oryza Sativa (Rice) Bran Extract": "مستخلص نخالة الأرز",
  "Helianthus Annuus (Sunflower) Extract": "مستخلص دوار الشمس",
  "Aloe Barbadensis Flower Extract": "مستخلص أزهار الألوفيرا",
  "Glycine Soja (Soybean) Oil": "زيت فول الصويا",
  "Tocopherol": "توكوفيرول",
  "Zinc Ricinoleate": "ريسينوليات الزنك",
  "Fragrance": "عطر",
  "Jasminum Officinale (Jasmine) Flower/Leaf Extract": "مستخلص أزهار وأوراق الياسمين",
  "Rosa Damascena Flower Extract": "مستخلص أزهار الورد الدمشقي",
  "Lavandula Angustifolia (Lavender) Oil": "زيت اللافندر",
  "Lavandula Hybrida (Lavender) Oil": "زيت اللافندر الهجين",
  "ZeaMays (Corn) Starch": "نشا الذرة",
  "Rosa Damascena Flower Oil": "زيت أزهار الورد الدمشقي",
  "Rosa Damascena Extract": "مستخلص الورد الدمشقي",
  "Pelargonium Graveolens Flower Oil": "زيت أزهار إبرة الراعي العطرية",
  "Caprylic/Capric Triglyceride": "ثلاثي الغليسريد الكابريليك والكابريك",
  "Iron powder": "مسحوق الحديد",
  "Activated carbon": "الكربون المنشّط",
  "Water": "ماء",
  "Wormwood powder": "مسحوق الشيح",
  "Potassium Alum (Natural Mineral Salts)": "شبّ البوتاسيوم (أملاح معدنية طبيعية)",
  "Deionized Water (Aqua)": "ماء منزوع الأيونات",
  "Mineral Salts (Potassium Alum)": "أملاح معدنية (شبّ البوتاسيوم)",
  "Cellulose (Hydroxyethyl Cellulose)": "هيدروكسي إيثيل السليلوز",
  "Preservative (Geogard Ultra)": "مادة حافظة (Geogard Ultra)",
  "Solubilizer (Polysorbate 20)": "مادة مساعدة على الذوبان (بوليسوربات 20)",
  "Fragrance (Parfum)": "عطر",
  "Organic Aloe Vera (Aloe Vera Barbadensis) Leaf Extract": "مستخلص أوراق الألوفيرا العضوية",
  "Sage (Salvia Officinalis) Extract": "مستخلص المريمية",
  "Coriander (Coriandrum Sativum) Seed Oil": "زيت بذور الكزبرة",
  "Witch Hazel (Hamamelis Virginiana)": "بندق الساحرة",
  "Cardamom (Elettaria Cardamomum) Oil": "زيت الهيل",
  "Lime (Citrus Aurantifolia) Oil": "زيت الليمون الأخضر",
  "Orris Root (Root Iris Florentina) Oil": "زيت جذور السوسن",
  "Cedar (Cedrus Libani) Oil": "زيت الأرز اللبناني",
  "Vanilla (Vanilla Planifolia) Oil": "زيت الفانيليا",
  "Geogard Ultra": "جيوغارد ألترا",
  "Polysorbate 20": "بوليسوربات 20",
  "Organic Tea Tree Leaf Oil": "زيت أوراق شجرة الشاي العضوي",
  "Organic Aloe Vera Leaf Extract": "مستخلص أوراق الألوفيرا العضوية",
  "Calendula Oil": "زيت الآذريون",
  "Coriander Seed Oil": "زيت بذور الكزبرة",
  "Witch Hazel": "بندق الساحرة",
  "rose essential oil": "زيت الورد العطري",
  "coriander essential oil": "زيت الكزبرة العطري",
  "Aloe Vera (Aloe Vera Barbadensis) Leaf Extract*": "مستخلص أوراق الألوفيرا*",
  "Aloe Vera (Aloe Vera Barbadensis) Leaf Extract* (Certified Organic)": "مستخلص أوراق الألوفيرا* (عضوي معتمد)",
  "Aloe Vera (Aloe Vera Barbadensis) Leaf Extract (Certified Organic)": "مستخلص أوراق الألوفيرا (عضوي معتمد)",
  "cedar essential oil": "زيت خشب الأرز العطري",
  "lime essential oil": "زيت الليمون الأخضر العطري",
  "aloe vera": "ألوفيرا",
  "Glycerin": "غليسرين",
  "Propanediol": "بروبانديول",
  "Sodium Stearate": "ستيرات الصوديوم",
  "Saccharomyces Ferment": "خميرة السكاروميسيس المخمّرة",
  "Silica": "سيليكا",
  "Polyglyceryl-3 Caprate": "كابرات بولي غليسيريل-3",
  "Aloe Barbedensis Leaf Juice": "عصير أوراق الألوفيرا",
  "Allantoin": "ألانتوين",
  "Alcohol (Certified Organic)": "كحول (عضوي معتمد)",
  "Citrus Paradisi (Grapefruit) Seed Extract": "مستخلص بذور الجريب فروت",
  "Hamamelis Virginiana (Witch Hazel) Water (Certified Organic)": "ماء بندق الساحرة (عضوي معتمد)",
  "Coriandrum Sativum (Coriander) Seed Extract (Certified Organic)": "مستخلص بذور الكزبرة (عضوي معتمد)",
  "Lavender essential oil": "زيت اللافندر العطري",
  "Aloe vera": "ألوفيرا",
  "iris essential oil": "زيت السوسن العطري",
  "Lavender (Lavandula Angustifolia) Oil*": "زيت اللافندر*",
  "Sodium Citrate": "سترات الصوديوم",
  "Sodium Hydroxide": "هيدروكسيد الصوديوم",
  "Calendula (Calendina Officinalis) Oil": "زيت الآذريون",
  "Hyssop (Hyssopus Officinalis) Oil": "زيت الزوفا",
  "Mandarin Orange (Citrus Reticulata) Oil": "زيت اليوسفي",
  "Bergamot (Citrus Aurantium) Oil": "زيت البرغموت",
  "Jasmine (Jasminum Grandiflorum) Oil": "زيت الياسمين",
  "Vetiver (Vetiveria Zizanioides) Root Oil": "زيت جذور نجيل الهند",
  "Sucralose": "سكرالوز",
  "Lemon And Honey Flavor 28.18%": "نكهة الليمون والعسل 28.18%",
  "Soya Lecithin": "ليسيثين الصويا",
  "Vegetable Oil": "زيت نباتي",
  "Maltitol": "مالتيتول",
  "Starch": "نشا",
  "White Bean Extract": "مستخلص الفاصوليا البيضاء",
  "Perilla Oil": "زيت البريلا",
  "Soy Isoflavone": "إيزوفلافون الصويا",
  "Licorice Extract": "مستخلص العرقسوس",
  "Potassium Citrate": "سترات البوتاسيوم",
  "Acesulfame Potassium": "أسيسلفام البوتاسيوم",
  "Aspartame": "أسبارتام",
  "Gelatin": "جيلاتين",
  "Colorant E102": "ملوّن E102",
  "Colorant E133": "ملوّن E133",
  "Flavour": "نكهة",
  "Peppermint Flavor": "نكهة النعناع الفلفلي",
  "D-sorbitol": "دي سوربيتول",
  "Soy Lecithin": "ليسيثين الصويا",
  "Colorant E143": "ملوّن E143",
  "D-Sorbitol": "دي سوربيتول",
  "Raspberry Flavor": "نكهة توت العليق",
  "Colorant E129": "ملوّن E129",
  "Potassium Alum (أملاح معدنية طبيعية)": "شبّ البوتاسيوم (أملاح معدنية طبيعية)",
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
  const list = lines.filter(line => typeof line === "string").map(line => line.trim())
    .filter(line => line && !/^(key ingredients|المكونات الرئيسية)[:：]?$/i.test(line));
  const bullets = list[0]?.startsWith("•");
  const items = bullets ? list.join(" ").split("•").map(text => text.trim()).filter(Boolean) : list;
  return items.map(item => {
    if (!ar) return item;
    const [name, ...rest] = item.split(" — ");
    const translated = Object.prototype.hasOwnProperty.call(ingredientNames, name) ? ingredientNames[name] : name;
    return [translated, ...rest].join(" — ");
  });
}
