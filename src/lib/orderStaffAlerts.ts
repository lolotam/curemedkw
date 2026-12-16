export const ORDER_STAFF_WHATSAPP_SETTINGS_KEY = "order_staff_whatsapp";
export const MAX_STAFF_RECIPIENTS = 20;
export const MAX_STAFF_LABEL_LENGTH = 60;
export const STAFF_NEEDS_RECIPIENT_MESSAGE = "Add at least one recipient before turning team alerts on.";

/** One staff member. `phone` is canonical international digits (no "+") once saved. */
export interface StaffRecipient {
  label: string;
  phone: string;
}

/** site_settings.order_staff_whatsapp, read by the confirmed-order staff alert dispatcher. */
export interface OrderStaffWhatsAppSettings {
  enabled: boolean;
  recipients: StaffRecipient[];
}

export const DEFAULT_ORDER_STAFF_WHATSAPP: OrderStaffWhatsAppSettings = { enabled: false, recipients: [] };

const KUWAIT = /^965[1-9][0-9]{7}$/;
const INTERNATIONAL = /^[1-9][0-9]{8,14}$/;

function toAsciiDigits(value: string): string {
  return value
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

/**
 * Canonical international digits for a phone typed by staff, or null when it is malformed.
 * Spaces, hyphens and parentheses are ignored and Arabic digits are accepted. A leading "+" or "00" marks
 * an international number; otherwise 8 digits are a Kuwait local number and 9–15 digits are international.
 */
export function normalizeStaffPhone(raw: string): string | null {
  const compact = toAsciiDigits(raw).replace(/[\s()-]/g, "");
  let digits: string;
  if (compact.startsWith("+")) digits = compact.slice(1);
  else if (compact.startsWith("00")) digits = compact.slice(2);
  else digits = /^[0-9]{8}$/.test(compact) ? `965${compact}` : compact;
  if (!INTERNATIONAL.test(digits)) return null;
  if (digits.startsWith("965") && !KUWAIT.test(digits)) return null;
  return digits;
}

/** Readable form of a phone for the form: Kuwait numbers are grouped, others are shown as +digits. */
export function formatStaffPhone(phone: string): string {
  const digits = phone.replace(/^\+/, "");
  return KUWAIT.test(digits) ? `+965 ${digits.slice(3, 7)} ${digits.slice(7)}` : `+${digits}`;
}

/** Hides all but the last four digits so the log never shows a full staff number. */
export function maskStaffPhone(phone: string | null | undefined): string {
  const digits = toAsciiDigits(phone ?? "").replace(/\D/g, "");
  if (!digits) return "—";
  if (digits.length <= 4) return `+${"•".repeat(digits.length)}`;
  return `+${"•".repeat(digits.length - 4)}${digits.slice(-4)}`;
}

function readablePhone(raw: string): string {
  const canonical = normalizeStaffPhone(raw);
  return canonical ? formatStaffPhone(canonical) : raw;
}

/** Read stored settings defensively and format valid phones for editing. */
export function hydrateOrderStaffWhatsApp(raw: unknown): OrderStaffWhatsAppSettings {
  const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const recipients = Array.isArray(source.recipients) ? source.recipients : [];
  return {
    enabled: source.enabled === true,
    recipients: recipients
      .filter((r): r is Record<string, unknown> => !!r && typeof r === "object" && typeof (r as Record<string, unknown>).phone === "string")
      .slice(0, MAX_STAFF_RECIPIENTS)
      .map((r) => ({
        label: typeof r.label === "string" ? r.label : "",
        phone: readablePhone(r.phone as string),
      })),
  };
}

export type StaffValidation =
  | { ok: true; value: OrderStaffWhatsAppSettings }
  | { ok: false; errors: string[] };

/** Checks a draft the way the dispatcher expects it and returns the canonical payload to save. */
export function validateStaffSettings(draft: OrderStaffWhatsAppSettings): StaffValidation {
  if (draft.recipients.length > MAX_STAFF_RECIPIENTS) {
    return { ok: false, errors: [`Add at most ${MAX_STAFF_RECIPIENTS} recipients.`] };
  }
  const errors: string[] = [];
  const seen = new Set<string>();
  const recipients: StaffRecipient[] = [];
  draft.recipients.forEach((recipient, index) => {
    const row = `Recipient ${index + 1}`;
    const label = recipient.label.trim();
    const phone = normalizeStaffPhone(recipient.phone);
    if (label.length > MAX_STAFF_LABEL_LENGTH) errors.push(`${row}: the label can be at most ${MAX_STAFF_LABEL_LENGTH} characters.`);
    if (!phone) errors.push(`${row}: enter a valid phone number.`);
    else if (seen.has(phone)) errors.push(`${row}: this phone number is already in the list.`);
    else {
      seen.add(phone);
      recipients.push({ label, phone });
    }
  });
  if (draft.enabled && draft.recipients.length === 0) errors.push(STAFF_NEEDS_RECIPIENT_MESSAGE);
  return errors.length ? { ok: false, errors } : { ok: true, value: { enabled: draft.enabled, recipients } };
}
