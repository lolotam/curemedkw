import {
  deepStrictEqual as assertEquals,
  rejects as assertRejects,
} from "node:assert/strict";
import { exchange, mcp, startOAuth } from "./provider.ts";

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
