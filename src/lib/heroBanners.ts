import { copy, type LandingItem, type LandingText } from "./landingBuilder";

function banner(id: string, title: LandingText, description: LandingText, label: LandingText, href: string): LandingItem {
  const art = `https://curemedkw.com/landing/hero/${id}`;
  return { id, title, description, label, href, image: `${art}-desktop.webp`, mobile: { image: `${art}-mobile.webp` } };
}

export const heroBanners = [
  banner("01-serums", copy("Skin serums", "سيرومات البشرة"),
    copy("Five formulas from Australian Bodycare. Find yours.", "اكتشف خمس تركيبات من أستراليان بودي كير واختر ما يناسبك."),
    copy("Explore the range", "تصفّح المجموعة"), "/australian-bodycare"),
  banner("02-spotlight", copy("Flavours of Nada", "نكهات نادا"),
    copy("Honey lemon, raspberry or peppermint? Pick your favourite.", "ليمون بالعسل، توت أو نعناع؟ اختر نكهتك المفضلة."),
    copy("Discover Nada", "اكتشف نادا"), "/nada"),
  banner("03-face-routine", copy("Your daily ritual", "روتين الوجه"),
    copy("From face wash to serum and cream, build your routine in three steps.", "ثلاث خطوات لعنايتك اليومية: غسول للوجه، سيروم وكريم."),
    copy("Explore Australian Bodycare", "تصفّح أستراليان بودي كير"), "/australian-bodycare"),
  banner("04-dry-skin", copy("Dry skin care", "ترطيب البشرة"),
    copy("Explore Flexitol lotions, creams and balms for dry skin.", "اكتشف مجموعة فليكسيتول للعناية بالبشرة الجافة من اللوشن والكريمات والبلسم."),
    copy("Shop Flexitol", "تسوّق فليكسيتول"), "/flexitol"),
  banner("05-eight-brands", copy("Eight global brands", "٨ علامات عالمية"),
    copy("Meet CureMed, home to eight international care brands in Kuwait.", "تعرّف على كيورميد التي تجمع لك ثماني علامات عالمية للعناية في الكويت."),
    copy("About CureMed", "عن كيورميد"), "/about"),
  banner("06-botanical", copy("Daily freshness", "انتعاش يومي"),
    copy("Discover Lafe’s roll-ons and sticks in a choice of scents.", "اختر عطرك المفضّل من مزيلات العرق من ليفز، بالكرة الدوّارة أو القلم."),
    copy("Shop Lafe’s", "تسوّق ليفز"), "/lafes"),
  banner("07-wellness", copy("Kapiva Shilajit", "شيلاجيت كابيفا"),
    copy("Get to know the Kapiva range, from resin to capsules.", "تعرّف على تشكيلة كابيفا من الراتنج والكبسولات."),
    copy("Explore Kapiva", "اكتشف كابيفا"), "/kapiva"),
  banner("08-heat", copy("Warming patches", "لصقات التدفئة"),
    copy("Explore Hualun’s self-heating patches and how to use them.", "اكتشف لصقات هوالون ذاتية التسخين وطريقة استخدامها."),
    copy("View patches", "تصفّح اللصقات"), "/hualunhongli"),
  banner("09-kuwait", copy("Here in Kuwait", "معك في الكويت"),
    copy("Questions about your order or delivery? Contact our team.", "عندك سؤال عن طلبك أو التوصيل؟ تواصل مع فريقنا."),
    copy("Contact us", "تواصل معنا"), "/contact"),
  banner("10-picks", copy("Our care picks", "مختاراتنا للعناية"),
    copy("Start with a closer look at Flexitol Vitamin E Cream.", "ابدأ باستكشاف كريم فيتامين هـ من فليكسيتول."),
    copy("View the cream", "اكتشف الكريم"), "/flexitol/product/vitamin-e-cream"),
];
