import { requestOrderInbox, type ReplyStatus } from "@/lib/orderInbox";
import { getDelivery, setDelivery, type PendingDelivery } from "./delivery";

/** Keep the attempt across reloads without storing a recipient or message in the tab. */
export async function reserveSample(address: string, audience: string, language: string) {
  const identity = new TextEncoder().encode(JSON.stringify([address, audience, language]));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", identity));
  const key = "sample:" + Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
  const previous = getDelivery<PendingDelivery>(key);
  const release = () => setDelivery(key, null);
  if (previous) {
    const { status } = await requestOrderInbox<{ status: ReplyStatus | null }>({
      action: "delivery", request_id: previous.id,
    });
    if (status === "sent" || status === "failed") release();
    if (status !== null) return { previous: status, id: previous.id, release };
  }
  // A missing reservation can race a delayed request. Reuse its ID.
  const id = previous?.id ?? crypto.randomUUID();
  setDelivery(key, { id, status: "sending" });
  return { previous: null, id, release };
}
