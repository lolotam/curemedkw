// This module is also bundled into the admin app through schema.ts, so it must not
// import Node built-ins. The values compared here are parsed JSON.
export function sameJson(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length &&
      left.every((value, index) => sameJson(value, right[index]));
  }
  if (!left || !right || typeof left !== "object" || typeof right !== "object") return false;
  const leftKeys = Object.keys(left);
  const rightRecord = right as Record<string, unknown>;
  return leftKeys.length === Object.keys(right).length && leftKeys.every((key) =>
    Object.prototype.hasOwnProperty.call(right, key) && sameJson((left as Record<string, unknown>)[key], rightRecord[key]));
}

type Arguments = Record<string, unknown>;
type InputValue = string | number;

export const catalogToolNames = {
  models_list: ["models_list", "models.list", "list_models", "models_explore"],
  models_get: ["models_get", "models.get", "get_model"],
} as const;

export type CatalogTool = keyof typeof catalogToolNames;

export const modelsExploreTool = "models_explore";
export const modelsExploreListArgs: Readonly<Arguments> = Object.freeze({
  action: "list",
  type: "image",
  limit: 100,
});
export const modelsExploreMaxPages = 3;
export const discoveryMaxPages = 3;
export const discoveryMaxTools = 500;
export const catalogToolAllowlist: ReadonlySet<string> = new Set([
  ...catalogToolNames.models_list,
  ...catalogToolNames.models_get,
]);

const context = "Browse available image models";
const annotations = ["title", "description", "default", "examples", "$comment", "deprecated", "readOnly", "writeOnly"];
const schemaAnnotations = ["$schema"];

type ObjectSchema = {
  properties: Arguments;
  required: string[];
};

type ToolRequest = { name: string; arguments: Arguments };

export type CatalogRetry =
  | { request: ToolRequest }
  | { reason: "tool_absent" | "incompatible_input_schema" | "unchanged_arguments" };

function object(value: unknown): Arguments | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Arguments : undefined;
}

function onlyKeys(value: Arguments, supported: string[]) {
  return Object.keys(value).every((key) => supported.includes(key) || annotations.includes(key));
}

// Validate a narrow JSON Schema subset for the scalar arguments we can construct.
// An unknown constraint on a supplied argument makes the advertised tool incompatible.
function accepts(schema: unknown, value: InputValue, allowUnion = true): boolean {
  const rule = object(schema);
  if (!rule) return false;
  if (Object.hasOwn(rule, "anyOf")) {
    if (!allowUnion || !onlyKeys(rule, ["anyOf"]) || !Array.isArray(rule.anyOf) || rule.anyOf.length !== 2) return false;
    const nonNull = rule.anyOf.filter((item) => {
      const branch = object(item);
      return !(branch?.type === "null" && onlyKeys(branch, ["type"]));
    });
    return nonNull.length === 1 && accepts(nonNull[0], value, false);
  }

  const hasType = Object.hasOwn(rule, "type");
  const types = Array.isArray(rule.type) ? rule.type : [rule.type];
  if (hasType && (types.length > 2 || new Set(types).size !== types.length ||
      (types.length === 2 && !types.includes("null")))) return false;
  if (!hasType && !Object.hasOwn(rule, "const") && !Object.hasOwn(rule, "enum")) return false;
  if (Object.hasOwn(rule, "const") && rule.const !== value) return false;
  if (Object.hasOwn(rule, "enum") && (!Array.isArray(rule.enum) || !rule.enum.includes(value))) return false;

  const text = typeof value === "string";
  const bounds = text ? ["minLength", "maxLength"] : ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum"];
  if (!onlyKeys(rule, ["type", "const", "enum", ...bounds])) return false;
  if (hasType && (text ? !types.includes("string") : !types.includes("integer") && !types.includes("number"))) return false;
  const lengthOrNumber = text ? [...value].length : value;
  return bounds.every((key) => {
    if (!Object.hasOwn(rule, key)) return true;
    const bound = rule[key];
    if (typeof bound !== "number" || !Number.isFinite(bound) || (text && (!Number.isInteger(bound) || bound < 0))) return false;
    if (key === "exclusiveMinimum") return lengthOrNumber > bound;
    if (key === "exclusiveMaximum") return lengthOrNumber < bound;
    return key === "minimum" || key === "minLength" ? lengthOrNumber >= bound : lengthOrNumber <= bound;
  });
}

function objectSchema(inputSchema: unknown): ObjectSchema | undefined {
  const schema = object(inputSchema);
  const properties = object(schema?.properties);
  if (!schema || schema.type !== "object" || !properties ||
      !onlyKeys(schema, ["type", "properties", "required", "additionalProperties", ...schemaAnnotations]) ||
      (Object.hasOwn(schema, "additionalProperties") && typeof schema.additionalProperties !== "boolean") ||
      (Object.hasOwn(schema, "$schema") && ![
        "http://json-schema.org/draft-07/schema#", "https://json-schema.org/draft-07/schema#",
        "https://json-schema.org/draft/2020-12/schema",
      ].includes(schema.$schema as string))) return undefined;
  const required = Object.hasOwn(schema, "required") ? schema.required : [];
  if (!Array.isArray(required) || new Set(required).size !== required.length ||
      !required.every((key) => typeof key === "string" && Object.hasOwn(properties, key))) return undefined;
  return { properties, required };
}

function limitValue(properties: Arguments, requested: number): [string, number] | undefined {
  const keys = ["limit", "page_size"];
  const capped = Math.min(Math.max(requested, 1), 100);
  const values: number[] = [];
  for (let value = capped; value >= 1; value--) values.push(value);
  for (let value = capped + 1; value <= 100; value++) values.push(value);
  for (const value of values) {
    for (const key of keys) {
      if (Object.hasOwn(properties, key) && accepts(properties[key], value)) return [key, value];
    }
  }
  return undefined;
}

function compatibleArguments(tool: CatalogTool, name: string, inputSchema: unknown, original: Arguments) {
  const schema = objectSchema(inputSchema);
  if (!schema) return undefined;
  const { properties, required } = schema;
  const args: Arguments = {};
  function set(keys: string[], value: InputValue) {
    const key = keys.find((key) => Object.hasOwn(properties, key) && accepts(properties[key], value));
    if (!key) return false;
    args[key] = value;
    return true;
  }

  if (tool === "models_list") {
    if (name === modelsExploreTool && !set(["action"], "list")) return undefined;
    if (!set(["type", "output_type"], "image")) return undefined;
    const requested = original.limit;
    if (typeof requested !== "number" || !Number.isInteger(requested) || requested < 1) return undefined;
    const limit = limitValue(properties, requested);
    if (!limit) return undefined;
    args[limit[0]] = limit[1];
    if (original.after !== undefined) {
      if (typeof original.after !== "string") return undefined;
      if (original.after && !set(["after", "cursor", "page_token"], original.after)) return undefined;
    }
  } else if (typeof original.model_id !== "string" || !set(["model_id", "id"], original.model_id)) return undefined;

  if (required.includes("context") && !set(["context"], context)) return undefined;
  if (!required.every((key) => Object.hasOwn(args, key))) return undefined;
  return args;
}

function attemptedRequest(request: ToolRequest, attempted: ReadonlyArray<ToolRequest>) {
  return attempted.some((entry) => entry.name === request.name && sameJson(entry.arguments, request.arguments));
}

export function catalogRetry(
  tool: CatalogTool,
  original: Arguments,
  schemas: ReadonlyMap<string, unknown>,
  attempted: ReadonlyArray<ToolRequest> = [],
): CatalogRetry {
  let advertised = false;
  let skipped = false;
  for (const name of catalogToolNames[tool]) {
    if (!schemas.has(name)) continue;
    advertised = true;
    const args = compatibleArguments(tool, name, schemas.get(name), original);
    if (!args) continue;
    const request = { name, arguments: args };
    if ((name === tool && sameJson(args, original)) || attemptedRequest(request, attempted)) {
      skipped = true;
      continue;
    }
    return { request };
  }
  const reason = !advertised ? "tool_absent" : skipped ? "unchanged_arguments" : "incompatible_input_schema";
  return { reason } as const;
}

// Only call a speculative models_explore get action when its advertised schema
// explicitly permits "get" and the scalar arguments we can build.
export function exploreGetArguments(inputSchema: unknown, modelId: string): Arguments | undefined {
  if (typeof modelId !== "string" || !modelId) return undefined;
  const schema = objectSchema(inputSchema);
  if (!schema) return undefined;
  const { properties, required } = schema;
  const actionSchema = object(properties.action);
  const explicitlyGet = actionSchema?.const === "get" ||
    (Array.isArray(actionSchema?.enum) && actionSchema.enum.includes("get"));
  if (!Object.hasOwn(properties, "action") || !explicitlyGet || !accepts(properties.action, "get")) {
    return undefined;
  }
  const args: Arguments = { action: "get" };
  function set(keys: string[], value: InputValue) {
    const key = keys.find((key) => Object.hasOwn(properties, key) && accepts(properties[key], value));
    if (!key) return false;
    args[key] = value;
    return true;
  }
  if (Object.hasOwn(properties, "type") && accepts(properties.type, "image")) args.type = "image";
  else if (Object.hasOwn(properties, "output_type") && accepts(properties.output_type, "image")) args.output_type = "image";
  if (!set(["model_id", "id"], modelId)) return undefined;
  if (required.includes("context") && !set(["context"], context)) return undefined;
  if (!required.every((key) => Object.hasOwn(args, key))) return undefined;
  return args;
}

export function exploreItems(payload: Record<string, unknown>): unknown[] | undefined {
  return Array.isArray(payload.items) ? payload.items : undefined;
}

export function exploreNextToken(payload: Record<string, unknown>, previous?: string): string | null {
  if (payload.has_more === false) return null;
  for (const key of ["next_page_token", "next_page", "next_cursor", "nextCursor", "page_token"]) {
    if (!Object.hasOwn(payload, key)) continue;
    const value = payload[key];
    if (typeof value !== "string" || !value.trim() || value.length > 2000 || value === previous) return null;
    return value;
  }
  return null;
}

export function normalizeExplorePage(payload: Record<string, unknown>, previous?: string): Record<string, unknown> | undefined {
  const items = exploreItems(payload);
  if (!items) return undefined;
  const next = exploreNextToken(payload, previous);
  return next ? { items, next_page_token: next } : { items };
}

export function findCatalogModel(items: unknown[], modelId: string):
  | { status: "found"; item: Record<string, unknown> }
  | { status: "missing" }
  | { status: "conflict" } {
  const matches: Record<string, unknown>[] = [];
  for (const value of items) {
    const item = object(value);
    if (item && item.id === modelId) matches.push(item);
  }
  if (!matches.length) return { status: "missing" };
  if (matches.some((match) => !sameJson(match, matches[0]))) return { status: "conflict" };
  return { status: "found", item: matches[0] };
}
