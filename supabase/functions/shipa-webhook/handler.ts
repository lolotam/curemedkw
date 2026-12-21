import { constantTimeSecretEquals } from "../_shared/shipa-auth.ts";
import {
  isIntegrationUuid,
  isPlainRecord,
} from "../_shared/integration-credential-contract.ts";
import {
  isValidShipaOrderId,
  isValidShipaReference,
} from "../_shared/shipa-contract.ts";
import { hasDuplicateTopLevelMember } from "../_shared/json-unique-members.ts";
import { readBoundedBytes } from "../_shared/evolution-pairing-io.ts";

// Standard Delivery v2 notifications. A completed return also says "DELIVERED".
const events = new Map<string, number[]>([
  ["order.pickup.initiated", [5]],
  ["order.pickup.completed", [11]],
  ["order.pickup.failed", [8, 81]],
  ["order.dropoff.initiated", [16]],
  ["order.dropoff.completed", [19]],
  ["order.dropoff.failed", [20, 82]],
  ["order.return.initiated", [23]],
  ["order.return.completed", [26]],
  ["order.cancelled", [10]],
]);

export const standardEvents = Object.freeze([...events.keys()]);

interface Options {
  environment: string;
  actorId: string;
  secret: string;
  record: (args: Record<string, unknown>) => Promise<unknown>;
}

function parseEvent(text: string) {
  const json: unknown = JSON.parse(text);
  if (!isPlainRecord(json) || hasDuplicateTopLevelMember(text)) return null;
  const { event, storyStatusId, date, shipaRef, customerRef } = json;
  const code =
    typeof storyStatusId === "string" && /^\d{1,2}$/.test(storyStatusId)
      ? Number(storyStatusId)
      : storyStatusId;
  if (
    typeof event !== "string" || typeof code !== "number" ||
    !events.get(event)?.includes(code) ||
    typeof shipaRef !== "string" || !isValidShipaOrderId(shipaRef) ||
    typeof customerRef !== "string" || !isValidShipaReference(customerRef) ||
    typeof date !== "string" ||
    !/^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?Z$/.test(date)
  ) return null;
  const iso = new Date(date).toISOString();
  if (
    iso.slice(0, 19) !== date.slice(0, 19) ||
    Date.parse(iso) > Date.now() + 300_000
  ) return null;
  return {
    _event: event,
    _code: code,
    // Preserve the original instant for the PostgreSQL microsecond receipt key.
    _at: date,
    _shipa_ref: shipaRef,
    _customer_ref: customerRef,
  };
}

export function createShipaWebhookHandler(
  { environment, actorId, secret, record }: Options,
) {
  return async (request: Request): Promise<Response> => {
    const reply = (status: number) =>
      Response.json({ ok: status === 200 }, {
        status,
        headers: { "Cache-Control": "no-store" },
      });
    if (request.method !== "POST") return reply(405);
    if (
      environment !== "sandbox" || !isIntegrationUuid(actorId) ||
      !/^[\x21-\x7e]{32,256}$/.test(secret) || secret.includes(",")
    ) return reply(503);
    if (
      !constantTimeSecretEquals(request.headers.get("x-secret") ?? "", secret)
    ) return reply(401);
    if (
      request.headers.get("content-type")?.split(";")[0].trim()
        .toLowerCase() !== "application/json"
    ) return reply(415);
    let event;
    try {
      const body = await readBoundedBytes(
        request.body,
        16384,
        request.headers.get("content-length"),
        AbortSignal.timeout(3000),
      );
      event = parseEvent(
        new TextDecoder("utf-8", { fatal: true }).decode(body),
      );
    } catch {
      return reply(400);
    }
    if (!event) return reply(400);
    try {
      const result = await record({ ...event, _actor_id: actorId });
      return reply(typeof result === "boolean" ? 200 : 503);
    } catch {
      return reply(503);
    }
  };
}
