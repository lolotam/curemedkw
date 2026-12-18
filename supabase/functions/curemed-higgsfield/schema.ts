import { https, record, uuid } from "./provider.ts";

type Scalar = string | number | boolean;
type TextFormat = "hex_color" | "hex_color_optional_hash" | "hex" | "soul_style_id";
type SettingValue = Scalar | null | SettingValue[] | { [key: string]: SettingValue };
export type Field = {
  name: string;
  type: "string" | "number" | "bool" | "string_array" | "object_array";
  required?: "required" | "optional";
  description?: string;
  options?: Scalar[];
  default?: SettingValue;
  min?: number;
  max?: number;
  format?: TextFormat;
  item_format?: TextFormat;
  nullable?: boolean;
};
type FolderField = Field & {
  name: "folder_id"; type: "string"; required: "optional"; default?: string | null;
};
export type ReferenceRole = {
  role: "image" | "start_image" | "end_image";
  required: boolean;
  min: number;
  max: number;
};
export type Model = {
  id: string; name: string; fields: Field[]; referenceRoles: ReferenceRole[];
  folderField?: FolderField;
  unsupportedReference?: true;
};

export class InvalidModel extends Error {}

export function isQuotableModelId(value: unknown): value is string {
  return typeof value === "string" && value !== "auto" && /^[\w./-]{1,160}$/.test(value);
}

export function modelPage(payload: Record<string, unknown>, after: unknown) {
  if (!Array.isArray(payload.items)) throw new Error("Invalid model catalog");
  const items = payload.items.flatMap((value) => {
    const item = record(value);
    if (item.output_type !== "image" || !isQuotableModelId(item.id)) return [];
    return [{ id: item.id, name: typeof item.name === "string" ? item.name : item.id }];
  });
  const cursor = payload.next_page_token;
  const next = typeof cursor === "string" && cursor.trim() && cursor !== after ? cursor : null;
  return { items, next };
}

const reserved = new Set(["model", "prompt", "medias", "ref", "folder_id", "run_id", "preset_session_id",
  ...Object.getOwnPropertyNames(Object.prototype), "prototype"]);
const types = new Set(["string", "number", "bool", "string_array", "object_array"]);
const maxFields = 100;
const maxString = 4000;
const maxItems = 100;
const maxFolderId = 160;
export const soulStyleId = /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/;

function invalidSetting(): never {
  throw new InvalidModel("Unsupported model setting");
}

function bound(value: unknown, limit?: number): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) ||
      (limit !== undefined && (!Number.isInteger(value) || value < 0 || value > limit))) invalidSetting();
  return value;
}

function textFormat(format: unknown, pattern: unknown): TextFormat | undefined {
  if (format !== undefined && format !== "hex_color") invalidSetting();
  const hexColor = format === "hex_color";
  if (pattern === undefined) return hexColor ? "hex_color" : undefined;

  // These exact provider spellings map to fixed validators. Provider text is never compiled.
  for (const chars of ["0-9a-fA-F", "0-9A-Fa-f", "a-fA-F0-9", "A-Fa-f0-9"]) {
    const hex = `[${chars}]{6}$`;
    if (pattern === `^#${hex}`) return "hex_color";
    if (pattern === `^#?${hex}`) return hexColor ? "hex_color" : "hex_color_optional_hash";
    if (pattern === `^${hex}` && !hexColor) return "hex";
  }
  return invalidSetting();
}

function matches(value: unknown, format?: TextFormat): value is string {
  if (typeof value !== "string") return false;
  if (format === undefined) return true;
  if (format === "soul_style_id") return value.length === 36 && soulStyleId.test(value);
  if (format === "hex" || (format === "hex_color_optional_hash" && !value.startsWith("#"))) {
    return value.length === 6 && /^[0-9a-f]{6}$/i.test(value);
  }
  return value.length === 7 && /^#[0-9a-f]{6}$/i.test(value);
}

function scalarMatches(value: unknown, type: Field["type"], format?: TextFormat): value is Scalar {
  if (type === "string" || type === "string_array") return matches(value, format);
  if (type === "number") return typeof value === "number" && Number.isFinite(value);
  return type === "bool" && typeof value === "boolean";
}

function withinBounds(field: Field, value: unknown) {
  const size = typeof value === "string" || Array.isArray(value) ? value.length : value;
  return typeof size !== "number" || (size >= (field.min ?? -Infinity) && size <= (field.max ?? Infinity));
}

function modelField(source: unknown): Field {
  const entry = record(source);
  const { name, type, required, description, nullable } = entry;
  if (typeof name !== "string" || !/^[a-zA-Z][a-zA-Z0-9_]{0,79}$/.test(name) || reserved.has(name) ||
      typeof type !== "string" || !types.has(type)) invalidSetting();
  const field: Field = { name, type: type as Field["type"] };
  if (required !== undefined) {
    if (required !== "required" && required !== "optional") invalidSetting();
    field.required = required;
  }
  if (nullable !== undefined) {
    if (typeof nullable !== "boolean") invalidSetting();
    field.nullable = nullable;
  }
  if (typeof description === "string") field.description = description.slice(0, 1000);

  const array = type === "string_array" || type === "object_array";
  const limit = array ? maxItems : type === "string" ? maxString : undefined;
  const min = bound(entry.min, limit);
  const max = bound(entry.max, limit);
  if ((type === "bool" && (min !== undefined || max !== undefined)) ||
      (min !== undefined && max !== undefined && min > max)) invalidSetting();
  if (min !== undefined) field.min = min;
  if (max !== undefined) field.max = max;

  const format = name === "style_id" ? styleFormat(entry) : textFormat(entry.format, entry.pattern);
  const itemFormat = textFormat(entry.item_format, entry.item_pattern);
  if ((format && type !== "string") || (itemFormat && type !== "string_array")) invalidSetting();
  if (format) field.format = format;
  if (itemFormat) field.item_format = itemFormat;

  if (entry.options !== undefined) {
    const options = entry.options;
    if (!Array.isArray(options) || options.length === 0 || options.length > maxItems || type === "object_array") invalidSetting();
    field.options = options.map((option: unknown) => {
      if (!safeValue(option) || !scalarMatches(option, field.type, format ?? itemFormat) ||
          (!array && !withinBounds(field, option))) invalidSetting();
      return option;
    });
  }

  if (entry.default === null && !nullable && required !== "required") return field;
  if (entry.default !== undefined) {
    if (!validSettingValue(field, entry.default)) invalidSetting();
    field.default = entry.default;
  }
  return field;
}

function styleFormat(entry: Record<string, unknown>): TextFormat | undefined {
  const { type, format, pattern } = entry;
  if (type !== "string") invalidSetting();
  if (format === undefined && pattern === undefined) return undefined;
  if (format !== "regex" || pattern !== soulStyleId.source) invalidSetting();
  return "soul_style_id";
}

function modelFolderField(entry: Record<string, unknown>): FolderField {
  if (entry.type !== "string" || entry.required !== "optional" ||
      (entry.nullable !== undefined && typeof entry.nullable !== "boolean") ||
      [entry.format, entry.pattern, entry.item_format, entry.item_pattern, entry.options].some((value) => value !== undefined)) {
    invalidSetting();
  }
  const min = Math.max(1, bound(entry.min, maxFolderId) ?? 1);
  const max = bound(entry.max, maxFolderId) ?? maxFolderId;
  if (min > max) invalidSetting();
  const field: FolderField = { name: "folder_id", type: "string", required: "optional", nullable: entry.nullable === true, min, max };
  if (typeof entry.description === "string") field.description = entry.description.slice(0, 1000);
  if (entry.default !== undefined && (entry.default !== null || field.nullable)) {
    field.default = validatedFolderId(field, entry.default);
  }
  return field;
}

export function modelSpec(payload: unknown, id: string): Model {
  const source = record(payload);
  if (!isQuotableModelId(id) || source.id !== id || source.output_type !== "image" ||
      !Array.isArray(source.parameters) || source.parameters.length > maxFields) {
    throw new InvalidModel("Invalid image model");
  }
  const fields = new Map<string, Field>();
  let folderField: FolderField | undefined;
  for (const parameter of source.parameters) {
    const entry = record(parameter);
    if (entry.name === "folder_id") {
      if (folderField) invalidSetting();
      folderField = modelFolderField(entry);
      continue;
    }
    const field = modelField(entry);
    if (fields.has(field.name)) invalidSetting();
    fields.set(field.name, field);
  }
  if (!fields.has("aspect_ratio") && source.aspect_ratios !== undefined) {
    if (!Array.isArray(source.aspect_ratios)) invalidSetting();
    if (source.aspect_ratios.length) {
      fields.set("aspect_ratio", modelField({ name: "aspect_ratio", type: "string", options: source.aspect_ratios }));
    }
  }

  return {
    id, name: typeof source.name === "string" ? source.name.slice(0, 160) : id,
    fields: [...fields.values()], ...(folderField ? { folderField } : {}), ...referenceSpec(source.medias),
  };
}

function isReferenceRole(value: unknown): value is ReferenceRole["role"] {
  return value === "image" || value === "start_image" || value === "end_image";
}

function referenceSpec(medias: unknown): Pick<Model, "referenceRoles" | "unsupportedReference"> {
  const unsupported = { referenceRoles: [], unsupportedReference: true as const };
  if (medias === undefined) return { referenceRoles: [] };
  if (!Array.isArray(medias) || medias.length > maxItems) return unsupported;
  const optional = new Map<ReferenceRole["role"], ReferenceRole>();
  let requiredRoles: Map<ReferenceRole["role"], ReferenceRole> | undefined;
  for (const entry of medias) {
    const media = record(entry);
    const { type, min = 0, max, required = false, roles: candidates = ["image"], description } = media;
    if (typeof type !== "string" || !/^[a-z][a-z0-9_]{0,79}$/.test(type) || typeof required !== "boolean" ||
        !validCount(min) || (max !== undefined && (!validCount(max) || min > max)) ||
        !Array.isArray(candidates) || !candidates.length || candidates.length > maxItems ||
        candidates.some((role) => typeof role !== "string" || !/^[a-z][a-z0-9_]{0,79}$/.test(role))) return unsupported;

    const roles = new Map<ReferenceRole["role"], ReferenceRole>();
    // Catalog descriptions may encode per-role limits even when structured counts are absent.
    const descriptions = new Map<string, string>();
    if (typeof description === "string") {
      for (const text of description.replace(/^Media roles:\s*/i, "").split(/\s+\|\s+/)) {
        const match = text.match(/^([a-z][a-z0-9_]*)\s+[\u2013\u2014-]\s+(.+)$/);
        if (match) descriptions.set(match[1], match[2]);
      }
    }
    let needsMedia = required || min > 0;
    for (const candidate of candidates) {
      const role = candidate === "image_references" ? "image" : candidate;
      const clause = descriptions.get(candidate) ?? "";
      const exactlyOne = /\bexactly one(?: (?:source )?image)?(?:[.;]| (?:is required|whose|to)\b|\)(?=\s*(?:[.;]|$)))/i.test(clause);
      const roleMin = Math.max(min, required || exactlyOne ? 1 : 0);
      needsMedia ||= roleMin > 0;
      if (type !== "image" || !isReferenceRole(role)) continue;
      const limits = [...clause.matchAll(/\(array,\s*max\s+(\d+)\)|(?:\bat most\s+|\(max\s+)(\d+)\b/gi)]
        .map((match) => Number(match[1] ?? match[2]));
      if (limits.some((limit) => !validCount(limit))) return unsupported;
      if (validCount(max)) limits.push(max);
      if (exactlyOne) limits.push(1);
      const roleMax = limits.length ? Math.min(...limits) : Math.max(1, roleMin);
      if (roleMin > roleMax) return unsupported;
      if (roleMax === 0) continue;
      const previous = roles.get(role);
      roles.set(role, {
        role, required: roleMin > 0,
        min: Math.max(roleMin, previous?.min ?? 0),
        max: Math.min(roleMax, previous?.max ?? roleMax),
      });
    }
    if (needsMedia) {
      if (requiredRoles) return unsupported;
      requiredRoles = new Map([...roles].filter(([, role]) => role.required));
      if (!requiredRoles.size || [...requiredRoles.values()].some((role) => role.min > role.max)) return unsupported;
    } else {
      for (const [key, role] of roles) {
        const prior = optional.get(key);
        optional.set(key, prior ? { ...role, max: Math.min(prior.max, role.max) } : role);
      }
    }
  }
  // A descriptor's roles are alternatives for the same media slot.
  return { referenceRoles: [...(requiredRoles ?? optional).values()] };
}

function validCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= maxItems;
}

export function svgRejectsReferences(model: Model): boolean {
  return model.id === "gpt_image_2_6" || model.fields.some((field) =>
    field.name === "output_format" && /\bSVG does not accept reference images\b/i.test(field.description ?? ""));
}

export function settingDefault(field: Field): unknown {
  return field.default === null && !field.nullable && field.required !== "required" ? undefined : field.default;
}

function safeValue(value: unknown, depth = 0, budget = { left: 100_000 }): value is SettingValue {
  if (depth > 5 || --budget.left < 0) return false;
  if (typeof value === "string") {
    budget.left -= value.length;
    return budget.left >= 0 && value.length <= maxString && !/https?:\/\/|(?:sandbox|preset|data):/i.test(value);
  }
  if (value === null || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) return true;
  if (Array.isArray(value)) return value.length <= maxItems && value.every((item) => safeValue(item, depth + 1, budget));
  if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) return false;
  const entries = Object.entries(value);
  return entries.length <= maxItems && entries.every(([key, item]) => {
    budget.left -= key.length;
    return key.length <= maxString && !reserved.has(key) && safeValue(item, depth + 1, budget);
  });
}

function validSettingValue(field: Field, value: unknown): value is SettingValue {
  if (value === null) return field.nullable === true;
  if (!safeValue(value) || !withinBounds(field, value)) return false;
  if (field.name === "batch_size" && field.type === "number" && !Number.isInteger(value)) return false;
  if (field.type === "object_array") {
    return Array.isArray(value) && value.every((item) => item !== null && typeof item === "object" && !Array.isArray(item));
  }
  const accepts = (item: unknown) => scalarMatches(item, field.type, field.format ?? field.item_format) &&
    (field.options === undefined || field.options.includes(item));
  return field.type === "string_array" ? Array.isArray(value) && value.every(accepts) : accepts(value);
}

export function validatedFolderId(field: Model["folderField"], input: unknown): string | null | undefined {
  if (!field && input !== undefined) invalidSetting();
  const value = input === undefined ? field?.default : input;
  if (value === undefined) return undefined;
  if (value === null && field?.nullable) return null;
  if (!field || !matches(value) || !value.trim() || !validSettingValue(field, value)) invalidSetting();
  return value;
}

export function validatedSettings(fields: Field[], input: unknown) {
  if (input !== undefined && (!input || typeof input !== "object" || Array.isArray(input))) throw new Error("Invalid model settings");
  const values = record(input);
  if (Object.keys(values).some((key) => !fields.some((field) => field.name === key))) throw new Error("Unknown setting");
  return Object.fromEntries(fields.flatMap((field) => {
    const value = Object.prototype.hasOwnProperty.call(values, field.name) ? values[field.name] : settingDefault(field);
    if (value === undefined) {
      if (field.required === "required") throw new Error("Missing required setting");
      return [];
    }
    if (!validSettingValue(field, value)) throw new Error("Invalid model setting");
    return [[field.name, value]];
  }));
}

export function quoteDetails(payload: Record<string, unknown>) {
  const ref = payload.quote_ref;
  const { credits, credits_exact: exact } = record(payload.cost);
  if (typeof ref !== "string" || !ref || ref.length > 4000 || record(payload.input_check).required_media_present === false) {
    throw new Error("Invalid generation quote");
  }
  const cost = typeof exact === "number" ? exact : credits;
  return {
    ref,
    credits: typeof cost === "number" && Number.isFinite(cost) && cost >= 0 ? cost : null,
    adjusted: Object.keys(record(payload.adjustments)),
  };
}

export function submittedIds(payload: Record<string, unknown>) {
  if (payload.submitted === false) return [];
  const entries = Array.isArray(payload.results) ? payload.results : [];
  return [...new Set([
    payload.job_id,
    ...(Array.isArray(payload.job_ids) ? payload.job_ids : []),
    ...entries.map((entry) => record(entry).id),
  ].filter((id): id is string => typeof id === "string" && uuid.test(id)))];
}

export function jobOutcome(payload: Record<string, unknown>, ids: string[], outputHosts: string[]) {
  const rows = Array.isArray(payload.jobs) ? payload.jobs.map(record) : [];
  const outputs: string[] = [];
  let pending = false;
  for (const id of ids) {
    const job = rows.find((row) => row.job_id === id);
    if (job?.type && job.type !== "image") continue;
    if (job?.status === "completed") {
      const url = https(job.result_url);
      if (url && outputHosts.includes(url.hostname)) outputs.push(url.href);
    } else if (!job || !["failed", "nsfw", "canceled", "cancelled", "ip_detected"].includes(String(job.status))) {
      if (job?.status !== "lookup_failed" || job.retryable !== false) pending = true;
    }
  }
  return { status: pending ? "running" : outputs.length ? "succeeded" : "failed", outputs };
}
