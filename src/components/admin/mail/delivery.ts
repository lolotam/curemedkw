import type { InboxMessage, ReplyStatus } from "@/lib/orderInbox";

export type PendingDelivery = { id: string; status: "sending" | "uncertain"; draftId?: string; composerId?: string };
const volatile = new Map<string, string>();

function deliveryKey(key: string) {
  return "order-inbox:delivery:" + key;
}

export function getDelivery<T>(key: string): T | null {
  try {
    const value = volatile.get(key) ?? sessionStorage.getItem(deliveryKey(key));
    return value ? JSON.parse(value) as T : null;
  } catch {
    return null;
  }
}

export function setDelivery(key: string, value: PendingDelivery | ReplyStatus | null) {
  try {
    if (value) sessionStorage.setItem(deliveryKey(key), JSON.stringify(value));
    else sessionStorage.removeItem(deliveryKey(key));
    volatile.delete(key);
  } catch {
    // Keep the in-memory lock if tab storage is unavailable.
    volatile.set(key, JSON.stringify(value));
  }
}

export function recordDelivery(messages: InboxMessage[]) {
  for (const message of messages) {
    if (!message.request_id || !getDelivery("tracking:" + message.request_id)) continue;
    if (message.status === "sent" || message.status === "failed") {
      setDelivery("receipt:" + message.request_id, message.status);
      setDelivery("tracking:" + message.request_id, null);
    }
  }
}
