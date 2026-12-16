import { isPlainObject } from "./evolution-pairing.ts";

function line(value: unknown): string {
  if (typeof value !== "string" && typeof value !== "number") return "";
  return String(value).replace(/[\u202a-\u202e\u2066-\u2069]/g, "").replace(/\s+/gu, " ").trim().slice(0, 400);
}

/** Staff details never enter a customer-editable template. Keep contact and total ahead of long carts. */
export function staffAlert(job: Record<string, unknown>): string {
  const address = [line(job.country), line(job.governorate), line(job.city), line(job.area),
    job.block && `قطعة ${line(job.block)}`, job.street && `شارع ${line(job.street)}`,
    job.building && `مبنى ${line(job.building)}`, line(job.address_line)].filter(Boolean);
  const currency = line(job.currency) || "KWD";
  const items = Array.isArray(job.items) ? job.items.filter(isPlainObject).map((item) =>
    `• ${line(item.name)} ×${line(item.quantity)} — ${Number(item.total).toFixed(3)} ${currency}`) : [];
  const body = [
    `طلب مؤكد #${line(job.order_number)}`,
    job.cod === true ? "الدفع عند الاستلام" : "مدفوع إلكترونياً",
    `الإجمالي: ${line(job.total)} ${currency}`,
    `العميل: ${line(job.customer_name)}`,
    `الموبايل: ${line(job.customer_phone)}`,
    `العنوان: ${[...new Set(address)].join("، ") || "غير متوفر"}`,
    "الأصناف:", ...items,
  ].join("\n");
  const points = Array.from(body);
  return points.length <= 4096 ? body : points.slice(0, 4030).join("") + "\n… باقي التفاصيل في لوحة الطلبات";
}
