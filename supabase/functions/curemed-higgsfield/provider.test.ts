import {
  deepStrictEqual as assertEquals,
  rejects as assertRejects,
} from "node:assert/strict";
import { CatalogResponseError, exchange, mcp, startOAuth } from "./provider.ts";

const resourceOrigin = "https://mcp.higgsfield.ai";
const resourceDiscovery = resourceOrigin +
  "/.well-known/oauth-protected-resource";
const clerkIssuer = "https://higgsfield.ai/_clerk";
const clerkDiscovery =
  "https://higgsfield.ai/.well-known/oauth-authorization-server/_clerk";
const clerkMetadata = {
  issuer: clerkIssuer,
  authorization_endpoint: clerkIssuer + "/oauth/authorize",
  token_endpoint: clerkIssuer + "/oauth/token",
  registration_endpoint: clerkIssuer + "/oauth/register",
};
const callback = "https://curemed.example/admin/models";
const state = "test-state";
const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

function mockFetch(
  respond: (input: RequestInfo | URL, init?: RequestInit) => Response,
): typeof fetch {
  return (input, init) => Promise.resolve().then(() => respond(input, init));
}

Deno.test("catalog MCP calls carry the negotiated protocol and session", async () => {
  const methods: string[] = [];
  const provider = mcp(mockFetch((input, init) => {
    assertEquals(String(input), resourceOrigin + "/mcp");
    const headers = new Headers(init?.headers);
    const { id, jsonrpc, method, params } = JSON.parse(String(init?.body));
    methods.push(method);
    assertEquals(jsonrpc, "2.0");
    if (method === "initialize") {
      assertEquals(id, 1);
      assertEquals(params.protocolVersion, "2025-06-18");
      assertEquals(headers.get("MCP-Protocol-Version"), "2025-06-18");
      return Response.json({ jsonrpc, id, result: { protocolVersion: "2025-03-26" } }, {
        headers: { "Mcp-Session-Id": "test-session" },
      });
    }
    assertEquals(headers.get("Mcp-Protocol-Version"), "2025-03-26");
    assertEquals(headers.get("Mcp-Session-Id"), "test-session");
    if (method === "notifications/initialized") {
      assertEquals(id, undefined);
      return new Response(null, { status: 202 });
    }
    assertEquals(id, 2);
    assertEquals(params, { name: "models_list", arguments: { type: "image", limit: 40 } });
    return Response.json({ jsonrpc, id, result: { items: [] } });
  }), "test-access");
  assertEquals(await provider.call("models_list", { type: "image", limit: 40 }), { items: [] });
  assertEquals(methods, ["initialize", "notifications/initialized", "tools/call"]);
});

Deno.test("Clerk discovery, registration, PKCE, code exchange and refresh use pinned endpoints", async () => {
  const calls: [string, string][] = [];
  const fetcher = mockFetch((input, init) => {
    const url = String(input);
    calls.push([url, init?.method ?? "GET"]);
    assertEquals(init?.redirect, "error");
    switch (url) {
      case resourceDiscovery:
        return Response.json({ authorization_servers: [clerkIssuer] });
      case clerkDiscovery:
        return Response.json(clerkMetadata);
      case clerkMetadata.registration_endpoint: {
        const request = JSON.parse(String(init?.body));
        assertEquals(request.redirect_uris, [callback]);
        assertEquals(request.grant_types, [
          "authorization_code",
          "refresh_token",
        ]);
        assertEquals(request.token_endpoint_auth_method, "client_secret_post");
        return Response.json({
          client_id: "test-client",
          client_secret: "test-secret",
        });
      }
      case clerkMetadata.token_endpoint: {
        const form = Object.fromEntries(
          new URLSearchParams(String(init?.body)),
        );
        const clientFields = {
          client_id: "test-client",
          client_secret: "test-secret",
          resource: resourceOrigin + "/mcp",
        };
        if (form.grant_type === "authorization_code") {
          assertEquals(form, {
            ...clientFields,
            grant_type: "authorization_code",
            code: "test-code",
            code_verifier: verifier,
            redirect_uri: callback,
          });
          return Response.json({
            access_token: "access",
            refresh_token: "refresh",
          });
        }
        assertEquals(form, {
          ...clientFields,
          grant_type: "refresh_token",
          refresh_token: "refresh",
        });
        return Response.json({ access_token: "new-access" });
      }
      default:
        throw new Error("Unexpected URL " + url);
    }
  });
  const { client, url } = await startOAuth(fetcher, callback, state, verifier);
  assertEquals(client.tokenEndpoint, clerkMetadata.token_endpoint);
  const authorize = new URL(url);
  assertEquals(
    authorize.origin + authorize.pathname,
    clerkMetadata.authorization_endpoint,
  );
  assertEquals(Object.fromEntries(authorize.searchParams), {
    response_type: "code",
    client_id: "test-client",
    redirect_uri: callback,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    scope: "openid email offline_access",
    resource: resourceOrigin + "/mcp",
  });
  const tokens = await exchange(fetcher, client, {
    grant_type: "authorization_code",
    code: "test-code",
    code_verifier: verifier,
    redirect_uri: callback,
  });
  assertEquals(tokens.access, "access");
  assertEquals(tokens.refresh, "refresh");
  const refreshed = await exchange(fetcher, client, {
    grant_type: "refresh_token",
    refresh_token: "refresh",
  }, { previous: "refresh" });
  assertEquals(refreshed.access, "new-access");
  assertEquals(refreshed.refresh, "refresh");
  assertEquals(calls, [
    [resourceDiscovery, "GET"],
    [clerkDiscovery, "GET"],
    [clerkMetadata.registration_endpoint, "POST"],
    [clerkMetadata.token_endpoint, "POST"],
    [clerkMetadata.token_endpoint, "POST"],
  ]);
});

for (
  const [label, changes] of Object.entries({
    "missing issuer": { issuer: undefined },
    "wrong issuer": { issuer: resourceOrigin },
    "issuer with trailing slash": { issuer: clerkIssuer + "/" },
    "wrong authorization path": {
      authorization_endpoint: clerkIssuer + "/authorize",
    },
    "wrong token path": { token_endpoint: "https://higgsfield.ai/oauth/token" },
    "token query": { token_endpoint: clerkMetadata.token_endpoint + "?x=1" },
    "registration fragment": {
      registration_endpoint: clerkMetadata.registration_endpoint + "#",
    },
    "normalized registration path": {
      registration_endpoint: clerkIssuer + "/oauth/../oauth/register",
    },
    "legacy authorization endpoint": {
      authorization_endpoint: resourceOrigin + "/authorize",
    },
    "legacy token endpoint": {
      token_endpoint: "https://fnf-device-auth.higgsfield.ai/token",
    },
    "legacy registration endpoint": {
      registration_endpoint: resourceOrigin + "/register",
    },
  })
) {
  Deno.test("Clerk refuses " + label + " before registration", async () => {
    const calls: string[] = [];
    const fetcher = mockFetch((input) => {
      const url = String(input);
      calls.push(url);
      if (url === resourceDiscovery) {
        return Response.json({ authorization_servers: [clerkIssuer] });
      }
      if (url === clerkDiscovery) {
        return Response.json({ ...clerkMetadata, ...changes });
      }
      throw new Error("Unexpected URL " + url);
    });
    await assertRejects(
      () => startOAuth(fetcher, callback, state, verifier),
      { message: "Invalid Clerk authorization server metadata" },
    );
    assertEquals(calls, [resourceDiscovery, clerkDiscovery]);
  });
}

Deno.test("Clerk issuer must be advertised exactly", async () => {
  for (
    const advertised of [
      "https://higgsfield.ai",
      clerkIssuer + "/",
      clerkIssuer + "?x=1",
      clerkIssuer + "#",
    ]
  ) {
    const calls: string[] = [];
    const fetcher = mockFetch((input) => {
      calls.push(String(input));
      return Response.json({ authorization_servers: [advertised] });
    });
    await assertRejects(
      () => startOAuth(fetcher, callback, state, verifier),
      { message: "Invalid authorization endpoint" },
    );
    assertEquals(calls, [resourceDiscovery]);
  }
});

Deno.test("Code exchange and refresh refuse every other Clerk URL before fetching", async () => {
  const calls: string[] = [];
  const fetcher = mockFetch((input) => {
    calls.push(String(input));
    return Response.json({});
  });
  for (
    const tokenEndpoint of [
      clerkDiscovery,
      clerkMetadata.authorization_endpoint,
      clerkMetadata.registration_endpoint,
      clerkMetadata.token_endpoint + "/",
      clerkMetadata.token_endpoint + "?",
      clerkMetadata.token_endpoint + "#",
      clerkIssuer + "/oauth/../oauth/token",
      "https://higgsfield.ai:443/_clerk/oauth/token",
      "https://other.example/_clerk/oauth/token",
    ]
  ) {
    for (const grant_type of ["authorization_code", "refresh_token"]) {
      await assertRejects(
        () =>
          exchange(fetcher, {
            id: "test-client",
            secret: "test-secret",
            tokenEndpoint,
          }, { grant_type }),
        { message: "Invalid authorization endpoint" },
      );
    }
  }
  assertEquals(calls, []);
});

for (
  const origin of [resourceOrigin, "https://fnf-device-auth.higgsfield.ai"]
) {
  Deno.test(
    "Legacy OAuth discovery and exchange work for " + origin,
    async () => {
      const discovery = origin + "/.well-known/oauth-authorization-server";
      const registration = origin + "/register";
      const tokenEndpoint = origin + "/token";
      const calls: string[] = [];
      const fetcher = mockFetch((input, init) => {
        const url = String(input);
        calls.push(url);
        assertEquals(init?.redirect, "error");
        if (url === resourceDiscovery) {
          return origin === resourceOrigin
            ? new Response(null, { status: 404 })
            : Response.json({ authorization_servers: [origin] });
        }
        if (url === discovery) {
          return Response.json({
            authorization_endpoint: origin + "/authorize",
            token_endpoint: tokenEndpoint,
            registration_endpoint: registration,
          });
        }
        if (url === registration) {
          return Response.json({
            client_id: "test-client",
          });
        }
        if (url === tokenEndpoint) {
          return Response.json({
            access_token: "access",
          });
        }
        throw new Error("Unexpected URL " + url);
      });
      const { client, url } = await startOAuth(
        fetcher,
        callback,
        state,
        verifier,
      );
      assertEquals(new URL(url).origin, origin);
      assertEquals(client.tokenEndpoint, tokenEndpoint);
      assertEquals(
        (await exchange(fetcher, client, {
          grant_type: "refresh_token",
          refresh_token: "refresh",
        })).access,
        "access",
      );
      assertEquals(calls, [
        resourceDiscovery,
        discovery,
        registration,
        tokenEndpoint,
      ]);
    },
  );
}

Deno.test("Legacy discovery refuses a Clerk endpoint before registration", async () => {
  const calls: string[] = [];
  const fetcher = mockFetch((input) => {
    const url = String(input);
    calls.push(url);
    if (url === resourceDiscovery) {
      return Response.json({ authorization_servers: [resourceOrigin] });
    }
    return Response.json({
      authorization_endpoint: resourceOrigin + "/authorize",
      token_endpoint: clerkMetadata.token_endpoint,
      registration_endpoint: resourceOrigin + "/register",
    });
  });
  await assertRejects(
    () => startOAuth(fetcher, callback, state, verifier),
    { message: "Invalid authorization endpoint" },
  );
  assertEquals(calls, [
    resourceDiscovery,
    resourceOrigin + "/.well-known/oauth-authorization-server",
  ]);
});

type ObservedCall = { id: number; method: string; params: any; headers: Headers };

function rpcError(id: number, code: number): Response {
  return Response.json({ jsonrpc: "2.0", id, error: { code, message: "private provider detail" } });
}

function rpcResult(id: number, result: unknown): Response {
  return Response.json({ jsonrpc: "2.0", id, result });
}

function toolReply(id: number, payload: unknown): Response {
  return rpcResult(id, { content: [{ type: "text", text: JSON.stringify(payload) }] });
}

function rpcProvider(respond: (call: ObservedCall) => Response) {
  const calls: ObservedCall[] = [];
  const fetcher = mockFetch((input, init) => {
    assertEquals(String(input), resourceOrigin + "/mcp");
    const headers = new Headers(init?.headers);
    const rpc = JSON.parse(String(init?.body));
    const call = { id: rpc.id, method: rpc.method, params: rpc.params, headers };
    calls.push(call);
    if (rpc.method === "initialize") {
      return Response.json({ jsonrpc: "2.0", id: rpc.id, result: { protocolVersion: "2025-03-26" } }, {
        headers: { "Mcp-Session-Id": "fallback-session" },
      });
    }
    if (rpc.method === "notifications/initialized") return new Response(null, { status: 202 });
    return respond(call);
  });
  return { provider: mcp(fetcher, "test-access"), calls };
}

async function catalogFailure(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof CatalogResponseError) return error.reason;
    throw error;
  }
  throw new Error("Expected a catalog failure");
}

function inputSchema(properties: Record<string, unknown>, required: string[] = []) {
  return {
    type: "object",
    properties,
    additionalProperties: false,
    ...(required.length ? { required } : {}),
  };
}

function toolDefinition(name: string, schema: unknown) {
  return { name, inputSchema: schema };
}

function assertFallbackSession(calls: ObservedCall[]) {
  for (const call of calls.slice(2)) {
    assertEquals(call.headers.get("Mcp-Session-Id"), "fallback-session");
    assertEquals(call.headers.get("MCP-Protocol-Version"), "2025-03-26");
  }
}

const fallbackModel = { id: "model-1", name: "Model One", output_type: "image", parameters: [] };

Deno.test("catalog RPC failures recover through models_explore list without tools/list", async () => {
  for (const code of [-32601, -32602, -32000]) {
    const server = rpcProvider(({ id, method, params }) => {
      if (method === "tools/call" && params.name === "models_list") return rpcError(id, code);
      if (method === "tools/call" && params.name === "models_explore") {
        assertEquals(params.arguments, { action: "list", type: "image", limit: 100 });
        return toolReply(id, { items: [fallbackModel], next_page_token: "page-2", has_more: true });
      }
      throw new Error("Unexpected provider method " + method + " " + params?.name);
    });
    assertEquals(await server.provider.call("models_list", { type: "image", limit: 40 }), {
      items: [fallbackModel],
      next_page_token: "page-2",
    });
    assertEquals(server.calls.map(({ method }) => method), [
      "initialize",
      "notifications/initialized",
      "tools/call",
      "tools/call",
    ]);
    assertEquals(server.calls[2].params, { name: "models_list", arguments: { type: "image", limit: 40 } });
    assertEquals(server.calls[3].params, {
      name: "models_explore",
      arguments: { action: "list", type: "image", limit: 100 },
    });
    assertFallbackSession(server.calls);
  }
});

Deno.test("models_explore fallback accepts array payloads and forwards requested pagination", async () => {
  const arrayServer = rpcProvider(({ id, method, params }) => {
    if (method === "tools/call" && params.name === "models_list") return rpcError(id, -32601);
    if (method === "tools/call" && params.name === "models_explore") {
      assertEquals(params.arguments, { action: "list", type: "image", limit: 100 });
      return toolReply(id, [fallbackModel]);
    }
    throw new Error("Unexpected provider method");
  });
  assertEquals(await arrayServer.provider.call("models_list", { type: "image", limit: 40 }), {
    items: [fallbackModel],
  });

  const pagedServer = rpcProvider(({ id, method, params }) => {
    if (method === "tools/call" && params.name === "models_list") return rpcError(id, -32000);
    if (method === "tools/call" && params.name === "models_explore") {
      assertEquals(params.arguments, { action: "list", type: "image", limit: 100, after: "page-2" });
      return toolReply(id, { items: [fallbackModel], has_more: false });
    }
    throw new Error("Unexpected provider method");
  });
  assertEquals(await pagedServer.provider.call("models_list", { type: "image", limit: 40, after: "page-2" }), {
    items: [fallbackModel],
  });
});

Deno.test("catalog detail keeps the fast path and recovers exact descriptors from models_explore", async () => {
  const fast = rpcProvider(({ id, method, params }) => {
    if (method === "tools/call" && params.name === "models_get") return toolReply(id, fallbackModel);
    throw new Error("Unexpected provider method");
  });
  assertEquals(await fast.provider.call("models_get", { model_id: "model-1" }), fallbackModel);
  assertEquals(fast.calls.map(({ method }) => method), ["initialize", "notifications/initialized", "tools/call"]);
  assertEquals(fast.calls[2].params, { name: "models_get", arguments: { model_id: "model-1" } });

  const paged = rpcProvider(({ id, method, params }) => {
    if (method === "tools/call" && params.name === "models_get") return rpcError(id, -32601);
    if (method === "tools/call" && params.name === "models_explore") {
      if (params.arguments.after === "page-2") {
        assertEquals(params.arguments, { action: "list", type: "image", limit: 100, after: "page-2" });
        return toolReply(id, { items: [fallbackModel], has_more: false });
      }
      assertEquals(params.arguments, { action: "list", type: "image", limit: 100 });
      return toolReply(id, {
        items: [{ id: "other", name: "Other", output_type: "image", parameters: [] }],
        next_page_token: "page-2",
        has_more: true,
      });
    }
    throw new Error("Unexpected provider method");
  });
  assertEquals(await paged.provider.call("models_get", { model_id: "model-1" }), fallbackModel);
  assertEquals(paged.calls.slice(2).map(({ method, params }) => method === "tools/call" ? params.name : method), [
    "models_get",
    "models_explore",
    "models_explore",
  ]);
  assertFallbackSession(paged.calls);

  const missing = rpcProvider(({ id, method, params }) => {
    if (method === "tools/call" && params.name === "models_get") return rpcError(id, -32601);
    if (method === "tools/call" && params.name === "models_explore") {
      return toolReply(id, { items: [], has_more: false });
    }
    throw new Error("Unexpected provider method");
  });
  assertEquals(await catalogFailure(missing.provider.call("models_get", { model_id: "model-1" })), "model_not_found");
  assertEquals(missing.calls.filter(({ method }) => method === "tools/list").length, 0);
});

Deno.test("models_explore detail pagination is bounded and reports a limit reason", async () => {
  let listCalls = 0;
  const server = rpcProvider(({ id, method, params }) => {
    if (method === "tools/call" && params.name === "models_get") return rpcError(id, -32601);
    if (method === "tools/call" && params.name === "models_explore") {
      listCalls++;
      return toolReply(id, {
        items: [{ id: "other-" + listCalls, output_type: "image", parameters: [] }],
        next_page_token: "page-" + (listCalls + 1),
        has_more: true,
      });
    }
    if (method === "tools/list") return rpcResult(id, { tools: [] });
    throw new Error("Unexpected provider method");
  });
  assertEquals(await catalogFailure(server.provider.call("models_get", { model_id: "model-1" })), "discovery_limit_reached");
  assertEquals(listCalls, 3);
  assertEquals(server.calls.filter(({ method }) => method === "tools/list").length, 1);
});

Deno.test("tools/list discovery retries allowlisted aliases with schema-derived arguments", async () => {
  const listServer = rpcProvider(({ id, method, params }) => {
    if (method === "tools/call" && params.name === "models_list") return rpcError(id, -32601);
    if (method === "tools/call" && params.name === "models_explore") return rpcError(id, -32601);
    if (method === "tools/list") {
      if (params?.cursor === "tools-2") {
        return rpcResult(id, {
          tools: [toolDefinition("models.list", inputSchema({
            output_type: { type: "string", enum: ["image"] },
            limit: { type: "integer", minimum: 1, maximum: 25 },
            cursor: { type: "string" },
            context: { type: "string" },
          }, ["context"]))],
        });
      }
      assertEquals(params, {});
      return rpcResult(id, {
        tools: [toolDefinition("generate_image", inputSchema({ prompt: { type: "string" } }))],
        nextCursor: "tools-2",
      });
    }
    if (method === "tools/call" && params.name === "models.list") {
      assertEquals(params.arguments, {
        output_type: "image",
        limit: 25,
        cursor: "page-2",
        context: "Browse available image models",
      });
      return toolReply(id, { items: [fallbackModel] });
    }
    throw new Error("Unexpected provider method " + params?.name);
  });
  assertEquals(await listServer.provider.call("models_list", { type: "image", limit: 40, after: "page-2" }), {
    items: [fallbackModel],
  });
  assertEquals(listServer.calls.slice(2).map(({ method, params }) => method === "tools/call" ? params.name : method), [
    "models_list",
    "models_explore",
    "tools/list",
    "tools/list",
    "models.list",
  ]);
  assertEquals(listServer.calls.slice(2).map(({ method, params }) => method === "tools/list" ? params : undefined), [
    undefined,
    undefined,
    {},
    { cursor: "tools-2" },
    undefined,
  ]);
  assertFallbackSession(listServer.calls);

  const getServer = rpcProvider(({ id, method, params }) => {
    if (method === "tools/call" && params.name === "models_get") return rpcError(id, -32601);
    if (method === "tools/call" && params.name === "models_explore") {
      if (params.arguments.action === "get") {
        return toolReply(id, fallbackModel);
      }
      return rpcError(id, -32601);
    }
    if (method === "tools/list") {
      return rpcResult(id, {
        tools: [toolDefinition("get_model", inputSchema({
          id: { type: "string", minLength: 1 },
          context: { type: "string" },
        }, ["id", "context"]))],
      });
    }
    if (method === "tools/call" && params.name === "get_model") {
      assertEquals(params.arguments, { id: "model-1", context: "Browse available image models" });
      return toolReply(id, fallbackModel);
    }
    throw new Error("Unexpected provider method " + params?.name);
  });
  assertEquals(await getServer.provider.call("models_get", { model_id: "model-1" }), fallbackModel);
  assertFallbackSession(getServer.calls);

  const exploreGet = rpcProvider(({ id, method, params }) => {
    if (method === "tools/call" && params.name === "models_get") return rpcError(id, -32601);
    if (method === "tools/call" && params.name === "models_explore") {
      if (params.arguments.action === "get") {
        assertEquals(params.arguments, {
          action: "get",
          model_id: "model-1",
          context: "Browse available image models",
        });
        return toolReply(id, fallbackModel);
      }
      return rpcError(id, -32601);
    }
    if (method === "tools/list") {
      return rpcResult(id, {
        tools: [toolDefinition("models_explore", inputSchema({
          action: { type: "string", enum: ["list", "get"] },
          model_id: { type: "string", minLength: 1 },
          context: { type: "string" },
        }, ["action", "model_id", "context"]))],
      });
    }
    throw new Error("Unexpected provider method " + params?.name);
  });
  assertEquals(await exploreGet.provider.call("models_get", { model_id: "model-1" }), fallbackModel);
  assertFallbackSession(exploreGet.calls);
});

Deno.test("catalog discovery does not repeat identical calls and rejects incompatible schemas", async () => {
  const identical = rpcProvider(({ id, method, params }) => {
    if (method === "tools/call" && params.name === "models_list") return rpcError(id, -32602);
    if (method === "tools/call" && params.name === "models_explore") return rpcError(id, -32601);
    if (method === "tools/list") {
      return rpcResult(id, {
        tools: [toolDefinition("models_list", inputSchema({
          type: { type: "string", enum: ["image"] },
          limit: { type: "integer", minimum: 1, maximum: 100 },
        }, ["type", "limit"]))],
      });
    }
    throw new Error("Unexpected provider method");
  });
  assertEquals(await catalogFailure(identical.provider.call("models_list", { type: "image", limit: 40 })), "unchanged_arguments");
  assertEquals(identical.calls.filter(({ method, params }) => method === "tools/call" && params.name === "models_list").length, 1);
  assertEquals(identical.calls.filter(({ method, params }) => method === "tools/call" && params.name === "models_explore").length, 1);

  const incompatible = rpcProvider(({ id, method, params }) => {
    if (method === "tools/call" && params.name === "models_list") return rpcError(id, -32601);
    if (method === "tools/call" && params.name === "models_explore") return rpcError(id, -32601);
    if (method === "tools/list") {
      return rpcResult(id, {
        tools: [toolDefinition("models.list", inputSchema({
          type: { type: "string" },
          limit: { type: "integer", multipleOf: 5 },
        }, ["type", "limit"]))],
      });
    }
    throw new Error("Unexpected provider method");
  });
  assertEquals(await catalogFailure(incompatible.provider.call("models_list", { type: "image", limit: 40 })), "incompatible_input_schema");
  assertEquals(incompatible.calls.filter(({ method, params }) => method === "tools/call" && params.name === "models.list").length, 0);

  const absent = rpcProvider(({ id, method, params }) => {
    if (method === "tools/call" && params.name === "models_list") return rpcError(id, -32601);
    if (method === "tools/call" && params.name === "models_explore") return rpcError(id, -32601);
    if (method === "tools/list") {
      return rpcResult(id, {
        tools: [toolDefinition("generate_image", inputSchema({ prompt: { type: "string" } }))],
      });
    }
    throw new Error("Unexpected provider method");
  });
  assertEquals(await catalogFailure(absent.provider.call("models_list", { type: "image", limit: 40 })), "tool_absent");
  assertEquals(absent.calls.filter(({ method, params }) => method === "tools/call" && params.name === "generate_image").length, 0);
});

Deno.test("catalog retry failures and discovery failures keep distinct fixed reasons", async () => {
  const retryCase = async (code: number) => {
    const server = rpcProvider(({ id, method, params }) => {
      if (method === "tools/call" && params.name === "models_list") return rpcError(id, -32601);
      if (method === "tools/call" && params.name === "models_explore") return rpcError(id, -32601);
      if (method === "tools/list") {
        return rpcResult(id, {
          tools: [toolDefinition("models.list", inputSchema({
            type: { type: "string", enum: ["image"] },
            limit: { type: "integer", minimum: 1, maximum: 100 },
          }, ["type", "limit"]))],
        });
      }
      if (method === "tools/call" && params.name === "models.list") {
        assertEquals(params.arguments, { type: "image", limit: 40 });
        return rpcError(id, code);
      }
      throw new Error("Unexpected provider method");
    });
    assertEquals(await catalogFailure(server.provider.call("models_list", { type: "image", limit: 40 })),
      code === -32602 ? "invalid_params" : "rpc_error");
    assertEquals(server.calls.filter(({ method, params }) => method === "tools/call" && params.name === "models.list").length, 1);
  };
  await retryCase(-32602);
  await retryCase(-32000);

  const discoveryCases: [string, (call: ObservedCall) => Response][] = [
    ["discovery_method_not_found", ({ id }) => rpcError(id, -32601)],
    ["discovery_invalid_params", ({ id }) => rpcError(id, -32602)],
    ["discovery_rpc_error", ({ id }) => rpcError(id, -32000)],
    ["discovery_transport", () => new Response("private provider detail", { status: 503 })],
    ["discovery_malformed_payload", ({ id }) => rpcResult(id, { tools: "not-a-list" })],
    ["discovery_conflicting_payload", ({ id }) => rpcResult(id, {
      tools: [
        toolDefinition("models.list", inputSchema({ type: { type: "string", enum: ["image"] }, limit: { type: "integer" } })),
        toolDefinition("models.list", inputSchema({ type: { type: "string", enum: ["video"] }, limit: { type: "integer" } })),
      ],
    })],
  ];
  for (const [expected, toolsReply] of discoveryCases) {
    const server = rpcProvider(({ id, method, params, headers }) => {
      if (method === "tools/call" && params.name === "models_list") return rpcError(id, -32601);
      if (method === "tools/call" && params.name === "models_explore") return rpcError(id, -32601);
      if (method === "tools/list") return toolsReply({ id, method, params, headers });
      throw new Error("Unexpected provider method");
    });
    assertEquals(await catalogFailure(server.provider.call("models_list", { type: "image", limit: 40 })), expected);
  }

  const exploreTransport = rpcProvider(({ id, method, params }) => {
    if (method === "tools/call" && params.name === "models_list") return rpcError(id, -32601);
    if (method === "tools/call" && params.name === "models_explore") {
      return new Response("private provider detail", { status: 503 });
    }
    throw new Error("Unexpected provider method");
  });
  assertEquals(await catalogFailure(exploreTransport.provider.call("models_list", { type: "image", limit: 40 })), "discovery_transport");
  assertEquals(exploreTransport.calls.filter(({ method }) => method === "tools/list").length, 0);

  const malformedExplore = rpcProvider(({ id, method, params }) => {
    if (method === "tools/call" && params.name === "models_list") return rpcError(id, -32601);
    if (method === "tools/call" && params.name === "models_explore") return toolReply(id, { notice: "no items" });
    if (method === "tools/list") return rpcResult(id, { tools: [] });
    throw new Error("Unexpected provider method");
  });
  assertEquals(await catalogFailure(malformedExplore.provider.call("models_list", { type: "image", limit: 40 })), "discovery_malformed_payload");

  const toolErrorExplore = rpcProvider(({ id, method, params }) => {
    if (method === "tools/call" && params.name === "models_list") return rpcError(id, -32601);
    if (method === "tools/call" && params.name === "models_explore") return rpcResult(id, { isError: true });
    if (method === "tools/list") return rpcResult(id, { tools: [] });
    throw new Error("Unexpected provider method");
  });
  assertEquals(await catalogFailure(toolErrorExplore.provider.call("models_list", { type: "image", limit: 40 })), "discovery_tool_error");

  let page = 0;
  const boundedTools = rpcProvider(({ id, method, params }) => {
    if (method === "tools/call" && params.name === "models_list") return rpcError(id, -32601);
    if (method === "tools/call" && params.name === "models_explore") return rpcError(id, -32601);
    if (method === "tools/list") {
      page++;
      return rpcResult(id, { tools: [], nextCursor: "cursor-" + page });
    }
    throw new Error("Unexpected provider method");
  });
  assertEquals(await catalogFailure(boundedTools.provider.call("models_list", { type: "image", limit: 40 })), "discovery_limit_reached");
  assertEquals(boundedTools.calls.filter(({ method }) => method === "tools/list").length, 3);
});
