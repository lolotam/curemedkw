import type { Model, ReferenceRole } from "../curemed-higgsfield/schema.ts";
import { https, record, uuid } from "../curemed-higgsfield/provider.ts";

export class Refusal extends Error {}

const imageRole = { role: "image", required: true, min: 1, max: 10 } satisfies ReferenceRole;
const fields: Model["fields"] = [
  { name: "size", type: "string", options: ["1024x1024", "1536x1024", "1024x1536"], default: "1024x1024" },
  { name: "quality", type: "string", options: ["low", "medium", "high"], default: "medium" },
  { name: "output_format", type: "string", options: ["jpeg", "png"], default: "png" },
];

export const modelCatalog: Model[] = [
  { id: "openai/gpt-image-2/edit", name: "GPT Image 2 Edit", fields, referenceRoles: [imageRole] },
  { id: "openai/gpt-image-2/text-to-image", name: "GPT Image 2 Text-to-Image", fields, referenceRoles: [] },
];

export function requireId(value: unknown) {
  if (typeof value !== "string" || !uuid.test(value)) throw new Refusal("invalid_request");
  return value;
}

export function requireModel(id: unknown) {
  const model = modelCatalog.find((entry) => entry.id === id);
  if (!model) throw new Refusal("invalid_model");
  return model;
}

export type Params = {
  model: string;
  prompt: string;
  settings: Record<string, string>;
  references: string[];
};

export function trustedReference(input: unknown, hosts: string[]) {
  const url = typeof input === "string" && input.length <= 2048 ? https(input) : null;
  return url && hosts.includes(url.hostname) && !/[?#]/.test(url.href) ? url.href : null;
}

export function validateQuote(body: Record<string, unknown>, hosts: string[]): Params {
  const model = requireModel(body.model);
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt || prompt.length > 8000) throw new Refusal("invalid_prompt");
  if (body.folderId != null) throw new Refusal("invalid_settings");

  const input = record(body.settings);
  if (body.settings !== undefined && input !== body.settings) throw new Refusal("invalid_settings");
  const settings: Record<string, string> = {};
  for (const key of Object.keys(input)) {
    const field = model.fields.find((entry) => entry.name === key);
    const value = input[key];
    if (!field || typeof value !== "string" || !field.options?.includes(value)) {
      throw new Refusal("invalid_settings");
    }
    settings[key] = value;
  }
  for (const field of model.fields) {
    if (!Object.hasOwn(settings, field.name) && typeof field.default === "string") settings[field.name] = field.default;
  }

  const raw = body.references === undefined ? [] : body.references;
  const [role] = model.referenceRoles;
  if (body.reference !== undefined || !Array.isArray(raw) ||
    (role ? body.role !== role.role || raw.length < imageRole.min || raw.length > imageRole.max :
      body.role !== undefined || raw.length !== 0)) {
    throw new Refusal("invalid_reference");
  }
  const references = raw.map((url) => {
    const trusted = trustedReference(url, hosts);
    if (!trusted) throw new Refusal("invalid_reference");
    return trusted;
  });
  if (new Set(references).size !== references.length) throw new Refusal("invalid_reference");
  return { model: model.id, prompt, settings, references };
}
