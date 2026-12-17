import {
  isIntegrationUuid,
  isPlainRecord,
} from "../_shared/integration-credential-contract.ts";
import type { IntegrationCredentialKeyring } from "../_shared/integration-credentials.ts";
import { constantTimeSecretEquals } from "../_shared/shipa-auth.ts";
import {
  ShipaClient,
  type ShipaFetch,
  type ShipaStoryEntry,
} from "../_shared/shipa-client.ts";
import {
  isValidShipaOrderId,
  isValidShipaReference,
  type ShipaFailureCode,
} from "../_shared/shipa-contract.ts";
import {
  createShipaCredentialLoader,
  type ShipaCredentialRpcClient,
} from "../_shared/shipa-credential-loader.ts";

export const SHIPA_SYNC_TOKEN_HEADER = "x-shipa-sync-token";
const MAX_CANDIDATES = 3;
const PROVIDER_TIMEOUT_MS = 5_000;

interface SyncOptions {
  client: ShipaCredentialRpcClient;
  isAdmin: (actorId: string) => Promise<boolean>;
  schedulerToken: string;
  actorId: string;
  loadKeyring: () => Promise<IntegrationCredentialKeyring>;
  fetchImpl?: ShipaFetch;
}

interface Candidate {
  shipment_id: string;
  lease_id: string;
}

interface Observation {
  shipaRef: string;
  customerRef: string;
  status: string | null;
  story: ShipaStoryEntry[];
  tracking: null;
}

type SyncError =
  | "invalid_tracking_context"
  | "tracking_context_unavailable"
  | "non_sandbox_shipment"
  | "credential_unavailable"
  | "credential_changed"
  | "reference_mismatch"
  | "invalid_observation"
  | "sync_unavailable"
  | `detail_${ShipaFailureCode}`
  | `story_${ShipaFailureCode}`;

type Outcome =
  | { observation: Observation; error: null }
  | { observation: null; error: SyncError };

export function createShipaSyncHandler(options: SyncOptions) {
  return async (request: Request): Promise<Response> => {
    if (request.method !== "POST") {
      return reply({ code: "method_not_allowed" }, 405);
    }
    const supplied = request.headers.get(SHIPA_SYNC_TOKEN_HEADER) ?? "";
    if (!constantTimeSecretEquals(supplied, options.schedulerToken)) {
      return reply({ code: "unauthenticated" }, 401);
    }
    if (!isIntegrationUuid(options.actorId)) {
      return reply({ code: "invalid_configuration" }, 503);
    }

    const actorId = options.actorId.toLowerCase();
    try {
      if (!(await options.isAdmin(actorId))) {
        return reply({ code: "forbidden" }, 403);
      }
      const candidates = await syncRpc(options.client, "shipa_sandbox_due", {
        _actor_id: actorId,
      });
      if (
        !Array.isArray(candidates) || candidates.length > MAX_CANDIDATES ||
        !candidates.every(isCandidate) ||
        new Set(candidates.map((row) => row.shipment_id)).size !==
          candidates.length
      ) {
        return reply({ code: "invalid_candidates" }, 503);
      }

      let keyring: Promise<IntegrationCredentialKeyring> | undefined;
      const loadKeyring = () => keyring ??= options.loadKeyring();
      let synced = 0;
      let failed = 0;
      let unconfirmed = 0;
      for (const candidate of candidates) {
        const outcome = await observe(options, loadKeyring, candidate, actorId)
          .catch(() => failure("sync_unavailable"));
        try {
          const finished = await syncRpc(
            options.client,
            "shipa_sandbox_finish",
            {
              _shipment_id: candidate.shipment_id,
              _lease_id: candidate.lease_id,
              _actor_id: actorId,
              _observation: outcome.observation,
              _error: outcome.error,
            },
          );
          if (finished !== true) unconfirmed++;
          else if (outcome.error === null) synced++;
          else failed++;
        } catch {
          // Continue releasing the remaining leases if one write fails.
          unconfirmed++;
        }
      }
      return reply(
        { claimed: candidates.length, synced, failed, unconfirmed },
        unconfirmed === 0 ? 200 : 503,
      );
    } catch {
      return reply({ code: "sync_unavailable" }, 503);
    }
  };
}

async function observe(
  options: SyncOptions,
  loadKeyring: SyncOptions["loadKeyring"],
  candidate: Candidate,
  actorId: string,
): Promise<Outcome> {
  let context: unknown;
  try {
    context = await syncRpc(options.client, "shipa_read_tracking_context", {
      _shipment_id: candidate.shipment_id,
      _actor_id: actorId,
    });
  } catch {
    return failure("tracking_context_unavailable");
  }
  if (
    !isPlainRecord(context) || context.shipment_id !== candidate.shipment_id
  ) {
    return failure("invalid_tracking_context");
  }
  if (context.environment !== "sandbox") {
    return failure("non_sandbox_shipment");
  }
  const { integration_id, shipa_ref, customer_ref, credential_fingerprint } =
    context;
  if (
    !isIntegrationUuid(integration_id) ||
    typeof shipa_ref !== "string" || !isValidShipaOrderId(shipa_ref) ||
    typeof customer_ref !== "string" || !isValidShipaReference(customer_ref) ||
    typeof credential_fingerprint !== "string" ||
    !/^[0-9a-f]{64}$/.test(credential_fingerprint)
  ) {
    return failure("invalid_tracking_context");
  }

  let credential;
  try {
    const loader = createShipaCredentialLoader({
      client: options.client,
      keyring: await loadKeyring(),
    });
    credential = await loader.readSecret({
      integrationId: integration_id,
      environment: "sandbox",
    });
  } catch {
    return failure("credential_unavailable");
  }
  if (credential.credentialFingerprint !== credential_fingerprint) {
    return failure("credential_changed");
  }

  const { apiKey } = credential;
  const shipa = new ShipaClient({
    environment: "sandbox",
    apiKey,
    deadlineMs: PROVIDER_TIMEOUT_MS,
    fetchImpl: options.fetchImpl,
  });
  const detail = await shipa.getOrderDetail(customer_ref);
  if (!detail.ok) return failure(`detail_${detail.code}`);
  if (
    detail.data.shipaRef !== shipa_ref ||
    detail.data.customerRef !== customer_ref
  ) {
    return failure("reference_mismatch");
  }

  const story = await shipa.getOrderStory(customer_ref);
  if (!story.ok) return failure(`story_${story.code}`);

  const status = detail.data.status;
  if (
    !isTrackingText(status) ||
    story.data.some((entry) =>
      !isTrackingText(entry.status) || !isTrackingText(entry.statusCode)
    )
  ) {
    return failure("invalid_observation");
  }
  return {
    observation: {
      shipaRef: shipa_ref,
      customerRef: customer_ref,
      status,
      story: story.data,
      tracking: null,
    },
    error: null,
  };
}

// The shared provider parser already limits field lengths. Postgres also
// rejects control characters in normalized tracking text.
function isTrackingText(value: string | null): boolean {
  return value === null || !/\p{Cc}/u.test(value);
}

function isCandidate(value: unknown): value is Candidate {
  return isPlainRecord(value) && isIntegrationUuid(value.shipment_id) &&
    isIntegrationUuid(value.lease_id);
}

async function syncRpc(
  client: ShipaCredentialRpcClient,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const result = await client.rpc(name, args);
  if (!isPlainRecord(result) || result.error !== null) {
    throw new Error("sync_storage_unavailable");
  }
  return result.data;
}

function failure(error: SyncError): Outcome {
  return { observation: null, error };
}

function reply(body: Record<string, unknown>, status: number): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}
