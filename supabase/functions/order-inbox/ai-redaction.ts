const marker = "[redacted]";
const namedEntities: Record<string, string> = {
  amp: "&",
  apos: "'",
  colon: ":",
  commat: "@",
  gt: ">",
  lt: "<",
  nbsp: " ",
  newline: "\n",
  period: ".",
  quot: '"',
  tab: "\t",
};

function normalize(text: string): string {
  return text.replace(
    /&(#x[\da-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi,
    (entity, code: string) => {
      if (!code.startsWith("#")) {
        return namedEntities[code.toLowerCase()] ??
          entity;
      }
      const hex = code[1]?.toLowerCase() === "x";
      const point = parseInt(code.slice(hex ? 2 : 1), hex ? 16 : 10);
      return point <= 0x10ffff ? String.fromCodePoint(point) : entity;
    },
  ).normalize("NFKC")
    .replace(/\r\n?|[\u2028\u2029]/g, "\n")
    .replace(
      /(?![\t\n])[\p{Cc}\p{Cf}\u0610-\u061A\u0640\u064B-\u065F\u0670\u06D6-\u06ED]/gu,
      "",
    );
}

function removeHistory(text: string): string {
  const boundary =
    /^(?:\s*[-_]{2,}\s*(?:(?:original|forwarded) message|الرسالة (?:الأصلية|المعاد توجيهها)|رسالة معاد توجيهها)|\s*begin forwarded message\s*:|\s*(?:on\b[^\n]{0,500}\bwrote|في[ \t]+[^\n]{0,500}كتب(?:ت)?)\s*:|\s*(?:from|sent|subject|to|من|المرسل|تاريخ الإرسال|الموضوع|إلى)\s*[:：])/imu;
  const start = text.search(boundary);
  const current = start === -1 ? text : text.slice(0, start) + marker;
  return current.replace(/^\s*>[^\n]*(?:\n[ \t]*>[^\n]*)*/gmu, marker);
}

// A clinical sentence often identifies a person even without an explicit
// name label. Drop the entire line before any preview can be approved.
const clinical = /\b(?:patient|diagnos\w*|prescri\w*|lab(?:oratory)?|test results?|blood tests?|symptoms?|treatment|disease|medical|medication|allerg\w*|dosage|pregnan\w*|diabet\w*|cancer|hospital|health record)\b|مريض|مرضى|تشخيص|روشت|وصف[ةه] طبي|نتائج? الفحص|نتيج[ةه] الفحص|تحاليل|تحليل|أعراض|اعراض|علاج|جرع[ةه]|حساسي[ةه]|دواء|السكري|السرطان|حامل|الحمل|عملي[ةه] جراحي|تقرير طبي|طبي[ةه]|مستشفى/iu;

function redactContext(line: string): string {
  if (clinical.test(line)) return marker;
  return line
    .replace(/\b[A-Z][a-z]{1,40}(?:[-'][A-Z]?[a-z]+)?(?:[ \t]+[A-Z][a-z]{1,40}){1,3}\b/g, marker)
    .replace(/(?:^|[ \t])(?:[\p{Script=Arabic}]{2,24}[ \t]+){2,4}(?=محتاج|طلبت?\b|تحتاج|يحتاج|عايز|عاوز|استلم|تسأل|يسأل|عندها|عنده|حجز)/gu, " " + marker + " ");
}

export function redactMail(source: string, sensitive: string[]): string {
  let text = normalize(source);
  // HTML email can contain quoted messages in blockquotes and hidden contact links.
  text = text.replace(/<blockquote\b[\s\S]*$/i, marker)
    .replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)\s*>/gi, "")
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
    .replace(/<\/?(?:br|p|div|tr|li|hr)\b[^>]*>/gi, "\n")
    .replace(/<\/?[a-z][^<>]*>/gi, "");
  text = removeHistory(text).split("\n").map(redactContext).join("\n");

  const knownValues = [
    ...new Set(
      sensitive.map((value) => normalize(value).trim()).filter(Boolean),
    ),
  ]
    .sort((a, b) => b.length - a.length);
  for (const value of knownValues) {
    const pattern = value.split(/\s+/u)
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
    text = text.replace(new RegExp(pattern, "giu"), marker);
  }

  return text
    .replace(
      /(?:https?:\/\/|ftp:\/\/|www\.|mailto:|tel:)[^\s<>"\]]+/giu,
      marker,
    )
    .replace(
      /(?<![\p{L}\p{N}.!#$%&'*+/=?^_\x60{|}~+-])[\p{L}\p{N}.!#$%&'*+/=?^_\x60{|}~+-]+@[\p{L}\p{N}\p{M}.-]+/gu,
      marker,
    )
    .replace(
      /(?<![\p{L}\p{N}-])(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+[\p{L}]{2,}(?:[/?#][^\s<>"\]]*)?/gu,
      marker,
    )
    .replace(
      /(?:\b(?:name|(?:customer|recipient|full|first|last) name|(?:shipping|delivery|billing) address|address|street|block|building|floor|apartment|postal code|zip(?: code)?|phone(?: number)?|mobile|e-?mail|(?:order|tracking|invoice|reference|customer|civil)\s*(?:id|number|no\.?|#)|civil id|passport|account number|api key|password)\b|(?:اسم(?: العميل| المستلم| الكامل)?|الاسم|العنوان|عنوان (?:الشحن|التوصيل)|المنطقة|القطعة|الشارع|المبنى|الدور|الشقة|رقم (?:الطلب|الهاتف|الجوال|التتبع|المدني|الفاتورة|الحساب)|الرقم المدني|البريد الإلكتروني|كلمة المرور))\s*[:：=#]\s*[^\n]*/gimu,
      marker,
    )
    .replace(
      /^(?:[ \t]*(?:[-–—]{2,}[ \t]*$|(?:kind regards|best regards|regards|sincerely|مع التحية|مع خالص التحية|تحياتي)\s*[,،]?[ \t]*$))[\s\S]*/gimu,
      marker,
    )
    .replace(
      /^(?:[ \t]*(?:dear|hello|hi|mr\.?|mrs\.?|ms\.?|dr\.?|عزيزي|عزيزتي|السيد|السيدة|مرحبا(?: بك)?|أهلا(?: بك)?)\s+)[^,\n،!]{1,100}(?=[,\n،!]|$)/gimu,
      marker,
    )
    .replace(
      /(?:\b(?:mr|mrs|ms|dr)\.?\s+|(?:السيد|السيدة|الدكتور|الدكتورة|الأستاذ|الأستاذة)\s+)[\p{L}\p{M}]+(?:[ \t]+[\p{L}\p{M}]+){0,2}/giu,
      marker,
    )
    .replace(
      /\p{Nd}{1,6}[ \t]+[\p{L} .'-]{1,50}\b(?:street|st\.?|road|rd\.?|avenue|ave\.?|lane|ln\.?|drive|dr\.?|boulevard|blvd\.?|court|ct\.?)\b[^\n]*/giu,
      marker,
    )
    .replace(
      /(?:قطعة|شارع|جادة|منزل|عمارة|مبنى|شقة|قسيمة)\s+\p{Nd}+[^\n]*/gu,
      marker,
    )
    .replace(
      /(?:\bmy name is|اسمي|إسمي)\s+[^\n,.،!]{1,120}/giu,
      marker,
    )
    .replace(/\+?\p{Nd}(?:[ \t()./–-]*\p{Nd}){6,}/gu, marker)
    .replace(
      /\b(?:order|tracking|invoice|ref(?:erence)?|id)\s*(?:#|no\.?\s+)[\p{L}\p{N}_-]+|(?:طلب|تتبع|فاتورة)\s*#\s*[\p{L}\p{N}_-]+/giu,
      marker,
    )
    .replace(
      /[\p{L}\p{N}_-]+/gu,
      (word) =>
        /\p{Nd}{4,}/u.test(word) ||
          (/\p{Nd}/u.test(word) && /[\p{L}_-]/u.test(word))
          ? marker
          : word,
    )
    .replace(/(?:\[redacted\][ \t]*){2,}/g, marker)
    .trim();
}
