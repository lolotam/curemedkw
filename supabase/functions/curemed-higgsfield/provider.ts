import { isDeepStrictEqual } from "node:util";
import {
  catalogRetry,
  catalogToolAllowlist,
  discoveryMaxPages,
  discoveryMaxTools,
  exploreGetArguments,
  exploreItems,
  exploreNextToken,
  findCatalogModel,
  modelsExploreListArgs,
  modelsExploreMaxPages,
  modelsExploreTool,
  normalizeExplorePage,
} from "./catalog-discovery.ts";

const issuer = "https://mcp.higgsfield.ai";
const resource = issuer + "/mcp";
const authHosts = ["mcp.higgsfield.ai", "fnf-device-auth.higgsfield.ai"];
const clerkIssuer = "https://higgsfield.ai/_clerk";
const clerkDiscovery = "https://higgsfield.ai/.well-known/oauth-authorization-server/_clerk";
const clerkAuthorize = clerkIssuer + "/oauth/authorize";
export const clerkToken = clerkIssuer + "/oauth/token";
const clerkRegister = clerkIssuer + "/oauth/register";
const clerkUserinfo = clerkIssuer + "/oauth/userinfo";
const scope = "openid email offline_access";
const encoder = new TextEncoder();
// Fixed messages for generic tool-call failures; the handler maps them to fixed log reasons.
export const providerFailures = {
  http: "Higgsfield request failed",
  response: "Invalid Higgsfield response",
  tool: "Higgsfield tool failed",
  payload: "Higgsfield tool returned no usable result",
} as const;

export const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

export function https(value: unknown): URL | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.port ? url : null;
  } catch {
    return null;
  }
}

export function referenceHosts(internalUrl: unknown, publicUrl: unknown, explicitHosts: string): string[] {
  const explicit = explicitHosts.split(",").map((host) => host.trim().toLowerCase()).filter((host) =>
    host.length <= 253 && host.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  );
  return [...new Set([https(internalUrl)?.hostname, https(publicUrl)?.hostname, ...explicit]
    .filter((host): host is string => host !== undefined))];
}

function authUrl(value: unknown) {
  const url = https(value);
  if (!url || !authHosts.includes(url.hostname)) throw new Error("Invalid authorization endpoint");
  return url;
}

async function request(fetcher: typeof fetch, url: URL | string, init?: RequestInit, onStatus?: (status: number) => void) {
  const response = await fetcher(url, { ...init, redirect: "error", signal: AbortSignal.timeout(20_000) });
  onStatus?.(response.status);
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(providerFailures.http);
  }
  return response;
}

export function randomString() {
  return base64(crypto.getRandomValues(new Uint8Array(32))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64(bytes: Uint8Array) {
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
}

function bytes(value: string) {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}

export async function vault(encodedKey: string) {
  const raw = bytes(encodedKey);
  if (raw.length !== 32) throw new Error("Invalid encryption key");
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
  return {
    async seal(value: unknown, context: string) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(context) }, key, encoder.encode(JSON.stringify(value)));
      return base64(iv) + "." + base64(new Uint8Array(encrypted));
    },
    async open<T>(value: string, context: string): Promise<T> {
      const [iv, encrypted] = value.split(".");
      const clear = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes(iv), additionalData: encoder.encode(context) }, key, bytes(encrypted));
      return JSON.parse(new TextDecoder().decode(clear)) as T;
    },
  };
}

export type OAuthClient = { id: string; secret: string | null; tokenEndpoint: string };
export type Tokens = { access: string; refresh: string | null; expires: number };
type ConnectionIdentity =
  | { identity: { source: "clerk_userinfo"; id: string }; profileId?: never }
  | { identity?: never; profileId?: string };
export type Connection = { client: OAuthClient; tokens: Tokens } & ConnectionIdentity;

export async function startOAuth(fetcher: typeof fetch, callback: string, state: string, verifier: string) {
  const protectedResource = await (async () => {
    try {
      return record(await (await request(fetcher, issuer + "/.well-known/oauth-protected-resource")).json());
    } catch {
      // Some MCP deployments only advertise the authorization server metadata.
      return {};
    }
  })();
  const advertised = Array.isArray(protectedResource.authorization_servers) ? protectedResource.authorization_servers[0] : issuer;
  const clerk = advertised === clerkIssuer;
  const discovery = clerk
    ? clerkDiscovery
    : authUrl(advertised ?? issuer).origin + "/.well-known/oauth-authorization-server";
  const metadata = record(await (await request(fetcher, discovery)).json());
  if (clerk && (
    metadata.issuer !== clerkIssuer ||
    metadata.authorization_endpoint !== clerkAuthorize ||
    metadata.token_endpoint !== clerkToken ||
    metadata.registration_endpoint !== clerkRegister
  )) throw new Error("Invalid Clerk authorization server metadata");

  const authorize = clerk ? new URL(clerkAuthorize) : authUrl(metadata.authorization_endpoint);
  const tokenEndpoint = clerk ? clerkToken : authUrl(metadata.token_endpoint).href;
  const registrationEndpoint = clerk ? clerkRegister : authUrl(metadata.registration_endpoint);
  const registration = record(await (await request(fetcher, registrationEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: "CureMed Kuwait",
      client_uri: new URL(callback).origin,
      redirect_uris: [callback],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "client_secret_post",
      scope,
    }),
  })).json());
  if (typeof registration.client_id !== "string" || !registration.client_id) throw new Error("Registration failed");
  const client = { id: registration.client_id, secret: typeof registration.client_secret === "string" ? registration.client_secret : null, tokenEndpoint };
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(verifier));
  const challenge = base64(new Uint8Array(digest)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  for (const [key, value] of Object.entries({
    response_type: "code", client_id: client.id, redirect_uri: callback, state,
    code_challenge: challenge, code_challenge_method: "S256", scope, resource,
  })) authorize.searchParams.set(key, value);
  return { client, url: authorize.href };
}

export async function exchange(
  fetcher: typeof fetch, client: OAuthClient, args: Record<string, string>,
  { previous, onStatus }: { previous?: string; onStatus?: (status: number) => void } = {},
): Promise<Tokens> {
  const body = new URLSearchParams({ ...args, resource, client_id: client.id });
  if (client.secret) body.set("client_secret", client.secret);
  const tokenEndpoint = client.tokenEndpoint === clerkToken ? clerkToken : authUrl(client.tokenEndpoint);
  const result = record(await (await request(fetcher, tokenEndpoint, { method: "POST", body }, onStatus)).json());
  if (typeof result.access_token !== "string" || !result.access_token) throw new Error("Token exchange failed");
  const lifetime = Number(result.expires_in ?? 300);
  if (!Number.isFinite(lifetime) || lifetime <= 0) throw new Error("Invalid token lifetime");
  return {
    access: result.access_token,
    refresh: typeof result.refresh_token === "string" ? result.refresh_token : previous ?? null,
    expires: Date.now() + lifetime * 1000,
  };
}

export async function readClerkSubject(fetcher: typeof fetch, access: string, onStatus: (status: number) => void) {
  const response = await request(fetcher, clerkUserinfo, {
    method: "GET",
    headers: { Authorization: `Bearer ${access}` },
  }, onStatus);
  const claims = record(await response.json());
  if (Object.hasOwn(claims, "error") || (Object.hasOwn(claims, "iss") && claims.iss !== clerkIssuer)) return null;
  return typeof claims.sub === "string" && claims.sub.trim() ? claims.sub : null;
}

type Params = Record<string, unknown>;
type Tools = {
  get_profile: Record<string, never>;
  models_list: { type: "image"; limit: number; after?: string };
  models_get: { model_id: string };
  media_import_url: { url: string; type: "image" };
  estimate_image_cost: { params: Params };
  generate_image: { params: { ref: string } };
  jobs_wait: { jobs: { index: number; job_id: string }[]; timeout_seconds: 0 };
};

type McpMethod = "initialize" | "notifications/initialized" | "tools/list" | "tools/call";
// Catalog fallback calls report their own stage so a failed models_explore or alias retry is not blamed on models_list/models_get.
export type McpStage = McpMethod | "catalog_explore" | "catalog_alias";

type McpFailureReason =
  | "transport" | "method_not_found" | "invalid_params" | "rpc_error" | "tool_error"
  | "malformed_envelope" | "malformed_payload";

export type CatalogFailureReason =
  | McpFailureReason | "conflicting_payload"
  | "tool_absent" | "incompatible_input_schema" | "unchanged_arguments" | "model_not_found"
  | "discovery_transport" | "discovery_method_not_found" | "discovery_invalid_params"
  | "discovery_rpc_error" | "discovery_tool_error" | "discovery_malformed_envelope"
  | "discovery_malformed_payload" | "discovery_conflicting_payload" | "discovery_limit_reached";

export class ProfileResponseError extends Error {
  constructor(readonly reason: McpFailureReason | "conflicting_identity") {
    super("Invalid Higgsfield profile response");
  }
}

export class CatalogResponseError extends Error {
  constructor(readonly reason: CatalogFailureReason) {
    super("Invalid Higgsfield catalog response");
  }
}

type ResponseError = typeof ProfileResponseError | typeof CatalogResponseError;

function strictRpcResult(messages: string[], id: number, Failure: ResponseError) {
  let matched: Params | undefined;
  for (const message of messages) {
    let reply: Params;
    try { reply = record(JSON.parse(message)); } catch { continue; }
    if (reply.id !== id) continue;
    if (matched) throw new Failure("malformed_envelope");
    matched = reply;
  }
  if (!matched || matched.jsonrpc !== "2.0" || Object.hasOwn(matched, "method")) {
    throw new Failure("malformed_envelope");
  }
  if (Object.hasOwn(matched, "error")) {
    const error = record(matched.error);
    if (Object.hasOwn(matched, "result") || !Number.isInteger(error.code) || typeof error.message !== "string") {
      throw new Failure("malformed_envelope");
    }
    throw new Failure(
      error.code === -32601 ? "method_not_found"
        : Failure === CatalogResponseError && error.code === -32602 ? "invalid_params"
        : "rpc_error",
    );
  }
  if (!matched.result || typeof matched.result !== "object" || Array.isArray(matched.result)) {
    throw new Failure("malformed_envelope");
  }
  return record(matched.result);
}

function toolPayload(value: unknown, Failure: ResponseError) {
  if (Failure === CatalogResponseError && Array.isArray(value)) return { items: value };
  let payload = record(value);
  if (Object.hasOwn(payload, "result")) {
    if (Object.keys(payload).length !== 1) throw new Failure("malformed_payload");
    payload = record(payload.result);
  }
  if (Object.hasOwn(payload, "error") || payload.isError === true) throw new Failure("tool_error");
  if (!Object.keys(payload).length || Object.hasOwn(payload, "result") ||
      Object.hasOwn(payload, "structuredContent") || Object.hasOwn(payload, "content") ||
      (Object.hasOwn(payload, "isError") && payload.isError !== false)) {
    throw new Failure("malformed_payload");
  }
  return payload;
}

function toolPayloads(result: Params, Failure: ResponseError) {
  if (result.isError === true || Object.hasOwn(result, "error")) throw new Failure("tool_error");
  if (Object.hasOwn(result, "isError") && result.isError !== false) throw new Failure("malformed_envelope");
  const hasStructured = Object.hasOwn(result, "structuredContent");
  const hasContent = Object.hasOwn(result, "content");
  if (!hasStructured && !hasContent) {
    return [toolPayload(result, Failure)];
  }

  if (Object.hasOwn(result, "result")) throw new Failure("malformed_envelope");
  const payloads: Params[] = [];
  if (hasStructured && !(Failure === CatalogResponseError && result.structuredContent == null)) {
    const structured = result.structuredContent;
    if (!structured || typeof structured !== "object" ||
        (Array.isArray(structured) && Failure !== CatalogResponseError)) {
      throw new Failure("malformed_payload");
    }
    if (Array.isArray(structured)) payloads.push(toolPayload(structured, Failure));
    else if (Object.keys(structured).length) payloads.push(toolPayload(structured, Failure));
  }
  if (hasContent) {
    if (!Array.isArray(result.content)) throw new Failure("malformed_envelope");
    for (const item of result.content) {
      const part = record(item);
      if (typeof part.type !== "string") throw new Failure("malformed_envelope");
      if (part.type !== "text") continue;
      if (typeof part.text !== "string") throw new Failure("malformed_envelope");
      let value: unknown;
      try {
        value = JSON.parse(part.text);
      } catch {
        if (/^\s*[\[{]/.test(part.text)) throw new Failure("malformed_payload");
        continue;
      }
      // Scalar text annotations cannot supply a tool payload.
      if (value === null || typeof value !== "object") continue;
      payloads.push(toolPayload(value, Failure));
    }
  }

  return payloads;
}

function readProfile(result: Params) {
  const payloads = toolPayloads(result, ProfileResponseError);
  const payload = payloads.find((candidate) => Object.hasOwn(candidate, "id")) ?? payloads[0];
  if (!payload) throw new ProfileResponseError("malformed_payload");
  if (!Object.hasOwn(result, "structuredContent") && !Object.hasOwn(result, "content")) {
    if (!Object.hasOwn(payload, "id")) throw new ProfileResponseError("malformed_payload");
    return payload;
  }
  // Every explicit identity must agree. The envelope itself cannot establish identity.
  if ([result, ...payloads].some((candidate) => Object.hasOwn(candidate, "id") && candidate.id !== payload.id)) {
    throw new ProfileResponseError("conflicting_identity");
  }
  return payload;
}

function readCatalog(result: Params) {
  const payloads = toolPayloads(result, CatalogResponseError);
  const [payload, ...copies] = payloads;
  if (!payload) throw new CatalogResponseError("malformed_payload");
  if ((Object.hasOwn(result, "structuredContent") || Object.hasOwn(result, "content")) &&
      ["items", "next_page_token", "id", "output_type", "parameters"].some((key) => Object.hasOwn(result, key))) {
    throw new CatalogResponseError("malformed_envelope");
  }
  if (copies.some((copy) => !isDeepStrictEqual(payload, copy))) {
    throw new CatalogResponseError("conflicting_payload");
  }
  return payload;
}

export function mcp(fetcher: typeof fetch, token: string, observe?: (method: McpStage, status: number | null) => void) {
  let session: string | null = null;
  let protocol = "2025-06-18";
  let initialized = false;
  let counter = 0;
  async function post(method: McpMethod, params?: unknown, id?: number, Failure?: ResponseError, stage: McpStage = method) {
    observe?.(stage, null);
    const headers = new Headers({
      Authorization: "Bearer " + token, "Content-Type": "application/json",
      Accept: "application/json, text/event-stream", "MCP-Protocol-Version": protocol,
    });
    if (session) headers.set("Mcp-Session-Id", session);
    const response = await request(fetcher, resource, {
      method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", method, params, id }),
    }, observe && ((status) => observe(stage, status)));
    session = response.headers.get("mcp-session-id") ?? session;
    if (id === undefined) {
      await response.body?.cancel();
      return {};
    }
    const raw = await response.text();
    const messages = response.headers.get("content-type")?.includes("text/event-stream")
      ? raw.split(/\r?\n\r?\n/).map((event) => event.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5)).join("\n")).filter(Boolean)
      : [raw];
    if (Failure) return strictRpcResult(messages, id, Failure);
    for (const message of messages) {
      let reply: Record<string, unknown>;
      try { reply = record(JSON.parse(message)); } catch { continue; }
      if (reply.id !== id) continue;
      if (!reply.result || reply.error) break;
      return record(reply.result);
    }
    throw new Error(providerFailures.response);
  }

  async function initialize(Failure?: ResponseError) {
    if (!initialized) {
      const result = await post("initialize", { protocolVersion: protocol, capabilities: {}, clientInfo: { name: "CureMed", version: "1.0.0" } }, ++counter, Failure);
      if (typeof result.protocolVersion === "string") protocol = result.protocolVersion;
      await post("notifications/initialized");
      initialized = true;
    }
  }

  function asCatalogError(error: unknown) {
    return error instanceof CatalogResponseError ? error : new CatalogResponseError("transport");
  }

  function discoveryFailure(reason: CatalogFailureReason): CatalogFailureReason {
    const mapped: Partial<Record<CatalogFailureReason, CatalogFailureReason>> = {
      transport: "discovery_transport",
      method_not_found: "discovery_method_not_found",
      invalid_params: "discovery_invalid_params",
      rpc_error: "discovery_rpc_error",
      tool_error: "discovery_tool_error",
      malformed_envelope: "discovery_malformed_envelope",
      malformed_payload: "discovery_malformed_payload",
      conflicting_payload: "discovery_conflicting_payload",
    };
    return mapped[reason] ?? reason;
  }

  const rpcFailures = new Set<CatalogFailureReason>(["method_not_found", "invalid_params", "rpc_error"]);

  async function exploreCall(args: Record<string, unknown>) {
    return readCatalog(await post("tools/call", { name: modelsExploreTool, arguments: args }, ++counter, CatalogResponseError, "catalog_explore"));
  }

  async function discoverTools() {
    const schemas = new Map<string, unknown>();
    const seen = new Set<string>();
    let cursor: string | null = null;
    let incomplete = false;
    for (let page = 0; page < discoveryMaxPages; page++) {
      let result: Params;
      try {
        result = await post("tools/list", cursor ? { cursor } : {}, ++counter, CatalogResponseError);
      } catch (error) {
        throw new CatalogResponseError(discoveryFailure(asCatalogError(error).reason));
      }
      if (!Array.isArray(result.tools)) throw new CatalogResponseError("discovery_malformed_payload");
      if (result.tools.length > discoveryMaxTools) throw new CatalogResponseError("discovery_limit_reached");
      for (const entry of result.tools) {
        const tool = record(entry);
        if (typeof tool.name !== "string" || !tool.name) throw new CatalogResponseError("discovery_malformed_payload");
        if (!catalogToolAllowlist.has(tool.name)) continue;
        if (schemas.has(tool.name)) {
          if (!isDeepStrictEqual(schemas.get(tool.name), tool.inputSchema)) {
            throw new CatalogResponseError("discovery_conflicting_payload");
          }
          continue;
        }
        schemas.set(tool.name, tool.inputSchema);
      }
      const next = result.nextCursor;
      if (next === undefined || next === null || next === "") break;
      if (typeof next !== "string" || next.length > 2000 || seen.has(next)) {
        throw new CatalogResponseError("discovery_malformed_payload");
      }
      if (page + 1 >= discoveryMaxPages) {
        incomplete = true;
        break;
      }
      seen.add(next);
      cursor = next;
    }
    return { schemas, incomplete };
  }

  async function recoverList(original: Tools["models_list"]): Promise<Params> {
    const attempted: { name: string; arguments: Record<string, unknown> }[] = [];
    const exploreArgs: Record<string, unknown> = {
      ...modelsExploreListArgs,
      ...(typeof original.after === "string" && original.after ? { after: original.after } : {}),
    };
    attempted.push({ name: modelsExploreTool, arguments: exploreArgs });
    let exploreFailure: CatalogResponseError | undefined;
    try {
      const page = normalizeExplorePage(await exploreCall(exploreArgs), original.after);
      if (!page) throw new CatalogResponseError("malformed_payload");
      return page;
    } catch (error) {
      exploreFailure = asCatalogError(error);
      if (exploreFailure.reason === "transport") throw new CatalogResponseError("discovery_transport");
    }
    const discovery = await discoverTools();
    let lastFailure: CatalogResponseError | undefined;
    for (;;) {
      const retry = catalogRetry("models_list", original, discovery.schemas, attempted);
      if (!("request" in retry)) {
        if (lastFailure) throw lastFailure;
        if (discovery.incomplete) throw new CatalogResponseError("discovery_limit_reached");
        if (exploreFailure && !rpcFailures.has(exploreFailure.reason) && exploreFailure.reason !== "conflicting_payload") {
          throw new CatalogResponseError(discoveryFailure(exploreFailure.reason));
        }
        throw new CatalogResponseError(retry.reason);
      }
      attempted.push(retry.request);
      try {
        return readCatalog(await post("tools/call", retry.request, ++counter, CatalogResponseError, "catalog_alias"));
      } catch (error) {
        const failure = asCatalogError(error);
        if (failure.reason === "transport") throw new CatalogResponseError("discovery_transport");
        lastFailure = failure;
      }
    }
  }

  async function recoverGet(original: Tools["models_get"]): Promise<Params> {
    const attempted: { name: string; arguments: Record<string, unknown> }[] = [];
    let exploreFailure: CatalogResponseError | undefined;
    let pageFailure: CatalogResponseError | undefined;
    let incomplete = false;
    let listCompleted = false;
    let lastToken: string | undefined;
    const seen = new Set<string>();
    for (let page = 0; page < modelsExploreMaxPages; page++) {
      const args: Record<string, unknown> = {
        ...modelsExploreListArgs,
        ...(lastToken ? { after: lastToken } : {}),
      };
      attempted.push({ name: modelsExploreTool, arguments: args });
      let payload: Params;
      try {
        payload = await exploreCall(args);
      } catch (error) {
        const failure = asCatalogError(error);
        if (failure.reason === "transport" && page === 0) throw new CatalogResponseError("discovery_transport");
        if (page === 0) exploreFailure = failure;
        else {
          pageFailure = failure;
          incomplete = true;
        }
        break;
      }
      const items = exploreItems(payload);
      if (!items) {
        const failure = new CatalogResponseError("malformed_payload");
        if (page === 0) exploreFailure = failure;
        else {
          pageFailure = failure;
          incomplete = true;
        }
        break;
      }
      const match = findCatalogModel(items, original.model_id);
      if (match.status === "found") return match.item;
      if (match.status === "conflict") throw new CatalogResponseError("conflicting_payload");
      const next = exploreNextToken(payload, lastToken);
      if (!next) {
        listCompleted = true;
        break;
      }
      if (seen.has(next) || page + 1 >= modelsExploreMaxPages) {
        incomplete = true;
        break;
      }
      seen.add(next);
      lastToken = next;
    }
    if (listCompleted) throw new CatalogResponseError("model_not_found");
    const discovery = await discoverTools();
    let lastFailure: CatalogResponseError | undefined;
    for (;;) {
      const retry = catalogRetry("models_get", original, discovery.schemas, attempted);
      if (!("request" in retry)) {
        const getArgs = exploreGetArguments(discovery.schemas.get(modelsExploreTool), original.model_id);
        if (getArgs && !attempted.some((entry) => entry.name === modelsExploreTool && isDeepStrictEqual(entry.arguments, getArgs))) {
          attempted.push({ name: modelsExploreTool, arguments: getArgs });
          try {
            return readCatalog(await post("tools/call", { name: modelsExploreTool, arguments: getArgs }, ++counter, CatalogResponseError, "catalog_explore"));
          } catch (error) {
            const failure = asCatalogError(error);
            if (failure.reason === "transport") throw new CatalogResponseError("discovery_transport");
            throw failure;
          }
        }
        if (lastFailure) throw lastFailure;
        if (discovery.incomplete) throw new CatalogResponseError("discovery_limit_reached");
        if (pageFailure) throw new CatalogResponseError(discoveryFailure(pageFailure.reason));
        if (incomplete) throw new CatalogResponseError("discovery_limit_reached");
        if (exploreFailure && !rpcFailures.has(exploreFailure.reason) && exploreFailure.reason !== "conflicting_payload") {
          throw new CatalogResponseError(discoveryFailure(exploreFailure.reason));
        }
        if (exploreFailure) throw new CatalogResponseError(retry.reason);
        throw new CatalogResponseError("model_not_found");
      }
      attempted.push(retry.request);
      try {
        return readCatalog(await post("tools/call", retry.request, ++counter, CatalogResponseError, "catalog_alias"));
      } catch (error) {
        const failure = asCatalogError(error);
        if (failure.reason === "transport") throw new CatalogResponseError("discovery_transport");
        lastFailure = failure;
      }
    }
  }

  async function call<Name extends keyof Tools>(name: Name, args: Tools[Name]) {
    if (name === "models_list" || name === "models_get") {
      try {
        await initialize(CatalogResponseError);
      } catch (error) {
        throw asCatalogError(error);
      }
      try {
        return readCatalog(await post("tools/call", { name, arguments: args }, ++counter, CatalogResponseError));
      } catch (error) {
        const failure = asCatalogError(error);
        if (!rpcFailures.has(failure.reason)) throw failure;
        return name === "models_list"
          ? await recoverList(args as Tools["models_list"])
          : await recoverGet(args as Tools["models_get"]);
      }
    }
    await initialize();
    if (name === "get_profile") {
      try {
        return readProfile(await post("tools/call", { name, arguments: args }, ++counter, ProfileResponseError));
      } catch (error) {
        if (error instanceof ProfileResponseError) throw error;
        throw new ProfileResponseError("transport");
      }
    }
    const result = await post("tools/call", { name, arguments: args }, ++counter);
    if (result.isError) throw new Error(providerFailures.tool);
    let payload = record(result.structuredContent);
    if (!Object.keys(payload).length && Array.isArray(result.content)) {
      for (const item of result.content) {
        const part = record(item);
        if (part.type !== "text" || typeof part.text !== "string") continue;
        try { payload = record(JSON.parse(part.text)); break; } catch { /* Ignore non-JSON text. */ }
      }
    }
    if (Object.keys(payload).length === 1 && payload.result && typeof payload.result === "object") payload = record(payload.result);
    if (!Object.keys(payload).length || (payload.error && payload.submitted !== false)) throw new Error(providerFailures.payload);
    return payload;
  }

  return { initialize, call };
}
