import { assertEquals } from "jsr:@std/assert@1.0.19";
import {
  createStoredCredentialDocument,
  createSyntheticKeyring,
  SHIPA_TEST_API_CREDENTIAL,
  SHIPA_TEST_FINGERPRINT,
  SHIPA_TEST_INTEGRATION_ID,
} from "./shipa-credential-loader-fixtures.ts";
import { SHIPA_BASE_URLS } from "../../_shared/shipa-contract.ts";
import {
  createShipaSyncHandler,
  SHIPA_SYNC_TOKEN_HEADER,
} from "../../shipa-sync/handler.ts";

const actorId = "87000000-0000-4000-8000-000000000001";
const shipmentId = "87000000-0000-4000-8000-000000000002";
const leaseId = "87000000-0000-4000-8000-000000000003";
const token: string = crypto.randomUUID();

const candidate = { shipment_id: shipmentId, lease_id: leaseId };
const secondCandidate = {
  shipment_id: "87000000-0000-4000-8000-000000000004",
  lease_id: "87000000-0000-4000-8000-000000000005",
};
const detail = {
  shipaRef: "SR-1",
  customerRef: "cm-order-1",
  status: "In Transit",
  destination: null,
};
const story = [{ status: "In Transit", statusCode: "IT", date: 1234567890 }];

interface HarnessOverrides {
  actor?: string;
  admin?: boolean | "error";
  due?: unknown;
  environment?: string;
  fingerprint?: string;
  history?: unknown;
  storyError?: boolean;
  firstFinish?: false | "error";
}

async function harness(overrides: HarnessOverrides = {}) {
  const { keyring } = await createSyntheticKeyring();
  const credential = await createStoredCredentialDocument({ keyring });
  const adminChecks: string[] = [];
  const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const requests: Array<
    { originAndPath: string; method?: string; signal: boolean }
  > = [];
  const handler = createShipaSyncHandler({
    schedulerToken: token,
    actorId: overrides.actor ?? actorId,
    isAdmin(actor) {
      adminChecks.push(actor);
      if (overrides.admin === "error") {
        return Promise.reject(new Error("private DB error"));
      }
      return Promise.resolve(overrides.admin ?? true);
    },
    loadKeyring: () => Promise.resolve(keyring),
    client: {
      rpc(name, args = {}) {
        rpcCalls.push({ name, args });
        const ok = (data: unknown) => Promise.resolve({ data, error: null });
        switch (name) {
          case "shipa_sandbox_due":
            return ok(overrides.due ?? [candidate]);
          case "shipa_read_tracking_context":
            return ok({
              shipment_id: args._shipment_id,
              environment: overrides.environment ?? "sandbox",
              integration_id: SHIPA_TEST_INTEGRATION_ID,
              customer_ref: detail.customerRef,
              shipa_ref: detail.shipaRef,
              credential_fingerprint: overrides.fingerprint ??
                SHIPA_TEST_FINGERPRINT,
            });
          case "shipa_read_credential":
            return ok(credential);
          case "shipa_sandbox_finish":
            if (
              args._shipment_id === shipmentId &&
              overrides.firstFinish === "error"
            ) {
              return Promise.reject(new Error("private DB write error"));
            }
            return ok(
              args._shipment_id !== shipmentId ||
                overrides.firstFinish !== false,
            );
          default:
            return Promise.reject(new Error("unexpected RPC"));
        }
      },
    },
    fetchImpl(url, init) {
      const target = new URL(url);
      requests.push({
        originAndPath: target.origin + target.pathname,
        method: init.method,
        signal: init.signal instanceof AbortSignal,
      });
      if (target.searchParams.get("apikey") !== SHIPA_TEST_API_CREDENTIAL) {
        return Promise.reject(new Error("unexpected credential"));
      }
      if (target.pathname.endsWith("/story")) {
        return Promise.resolve(
          overrides.storyError
            ? new Response("private provider error", { status: 503 })
            : Response.json(overrides.history ?? story),
        );
      }
      throw new Error("unexpected non-Story request");
    },
  });

  return { handler, adminChecks, rpcCalls, requests };
}

function request(schedulerToken: string | null = token, method = "POST") {
  const headers = new Headers({
    Authorization: "Bearer synthetic-auth-header",
  });
  if (schedulerToken !== null) {
    headers.set(SHIPA_SYNC_TOKEN_HEADER, schedulerToken);
  }
  return new Request("https://edge.example.test/shipa-sync", {
    method,
    headers,
    body: method === "POST"
      ? JSON.stringify({ actorId: shipmentId })
      : undefined,
  });
}

Deno.test("sync rejects other methods and missing or incorrect scheduler tokens before DB access", async () => {
  const { handler, adminChecks, rpcCalls } = await harness();
  assertEquals((await handler(request(token, "GET"))).status, 405);
  assertEquals((await handler(request(null))).status, 401);
  assertEquals((await handler(request("incorrect"))).status, 401);
  assertEquals({ adminChecks, rpcCalls }, { adminChecks: [], rpcCalls: [] });
});

Deno.test("sync requires a configured UUID with a verified admin role before claiming", async () => {
  for (
    const [overrides, status, checks] of [
      [{ actor: "invalid" }, 503, []],
      [{ admin: false }, 403, [actorId]],
      [{ admin: "error" }, 503, [actorId]],
    ] as const
  ) {
    const { handler, adminChecks, rpcCalls } = await harness(overrides);
    assertEquals((await handler(request())).status, status);
    assertEquals(adminChecks, [...checks]);
    assertEquals(rpcCalls, []);
  }
});

Deno.test("sync refuses oversized, duplicate and malformed candidate lists before reading context", async () => {
  for (
    const due of [
      [candidate, candidate, candidate, candidate],
      [candidate, candidate],
      [candidate, { ...secondCandidate, lease_id: "invalid" }],
    ]
  ) {
    const { handler, rpcCalls, requests } = await harness({ due });
    assertEquals((await handler(request())).status, 503);
    assertEquals(rpcCalls.map(({ name }) => name), ["shipa_sandbox_due"]);
    assertEquals(requests, []);
  }
});

Deno.test("sync decrypts only the sandbox credential and records Story by immutable Shipa reference with the claimed lease", async () => {
  const { handler, adminChecks, rpcCalls, requests } = await harness();
  const response = await handler(request());
  assertEquals(response.status, 200);
  assertEquals(await response.json(), {
    claimed: 1,
    synced: 1,
    failed: 0,
    unconfirmed: 0,
  });
  assertEquals(adminChecks, [actorId]);
  assertEquals(rpcCalls, [
    { name: "shipa_sandbox_due", args: { _actor_id: actorId } },
    {
      name: "shipa_read_tracking_context",
      args: { _actor_id: actorId, _shipment_id: shipmentId },
    },
    {
      name: "shipa_read_credential",
      args: {
        _integration_id: SHIPA_TEST_INTEGRATION_ID,
        _environment: "sandbox",
      },
    },
    {
      name: "shipa_sandbox_finish",
      args: {
        _actor_id: actorId,
        _shipment_id: shipmentId,
        _lease_id: leaseId,
        _observation: {
          shipaRef: detail.shipaRef,
          customerRef: detail.customerRef,
          status: null,
          story,
          tracking: null,
        },
        _error: null,
      },
    },
  ]);
  assertEquals(requests, [
    {
      originAndPath: `${SHIPA_BASE_URLS.sandbox}/orders/SR-1/story`,
      method: "GET",
      signal: true,
    },
  ]);
});

Deno.test("sync finishes invalid candidates with fixed error codes and no observation", async () => {
  for (
    const [overrides, error, providerCalls, credentialRead] of [
      [{ environment: "live" }, "non_sandbox_shipment", 0, false],
      [{ fingerprint: "b".repeat(64) }, "credential_changed", 0, true],
      [{ storyError: true }, "story_server_error", 1, true],
      [{ history: [{ status: "bad\u0000" }] }, "invalid_observation", 1, true],
      [{ history: [{ statusCode: -1 }] }, "story_invalid_response", 1, true],
    ] as const
  ) {
    const { handler, rpcCalls, requests } = await harness(overrides);
    const response = await handler(request());
    assertEquals(await response.json(), {
      claimed: 1,
      synced: 0,
      failed: 1,
      unconfirmed: 0,
    });
    assertEquals(
      rpcCalls.some(({ name }) => name === "shipa_read_credential"),
      credentialRead,
    );
    assertEquals(requests.length, providerCalls);
    assertEquals(rpcCalls.at(-1), {
      name: "shipa_sandbox_finish",
      args: {
        _actor_id: actorId,
        _shipment_id: shipmentId,
        _lease_id: leaseId,
        _observation: null,
        _error: error,
      },
    });
  }
});

Deno.test("sync continues processing after a stale lease or an unconfirmed finish write", async () => {
  for (const firstFinish of [false, "error"] as const) {
    const { handler, rpcCalls } = await harness({
      due: [candidate, secondCandidate],
      firstFinish,
    });
    const response = await handler(request());
    assertEquals(response.status, 503);
    assertEquals(await response.json(), {
      claimed: 2,
      synced: 1,
      failed: 0,
      unconfirmed: 1,
    });
    assertEquals(
      rpcCalls.filter(({ name }) => name === "shipa_sandbox_finish").map((
        { args },
      ) => args._lease_id),
      [leaseId, secondCandidate.lease_id],
    );
  }
});

Deno.test("Story normalizes numeric codes without assigning meanings to unknown codes", async () => {
  const history = [{ statusCode: 19 }, { statusCode: "019" }, {
    statusCode: "ZZ",
  }];
  const { handler, rpcCalls, requests } = await harness({ history });
  await handler(request());
  assertEquals(requests.length, 1);
  const saved = rpcCalls.at(-1)?.args._observation as {
    story: { statusCode: string }[];
    status: null;
  };
  assertEquals(saved.story.map((s) => s.statusCode), ["19", "19", "ZZ"]);
  assertEquals(saved.status, null);
});
