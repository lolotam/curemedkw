import { supabase } from "@/integrations/supabase/clientRuntime";

export const SHIPA_OPERATIONS_PAGE_SIZE = 20;
export const SHIPA_OPERATIONS_REFRESH_MS = 30_000;

const UTC_TIME = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium", timeStyle: "short", timeZone: "UTC",
});

export function formatShipaOperationsTime(value: string | number) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : `${UTC_TIME.format(date)} UTC`;
}

export const SHIPA_OPERATIONS_FILTERS = {
  all: "All states",
  exceptions: "Exceptions",
  unshipped: "Unshipped",
  stale: "Stale",
  created: "Created",
  queued: "Queued",
  unknown: "Unknown",
  rejected: "Rejected",
  needs_review: "Needs review",
  submitting: "Submitting",
} as const;

export type ShipaOperationsFilter = keyof typeof SHIPA_OPERATIONS_FILTERS;

export interface ShipaOperationsRow {
  order_id: string;
  order_number: string;
  created_at: string;
  shipment_id: string | null;
  customer_ref: string | null;
  shipa_ref: string | null;
  state: string;
  provider_status: string | null;
  last_error: string | null;
  attempts: number;
  synced_at: string | null;
  story: { date: number | null; status: string | null; statusCode: string | null }[];
  events: { at: string; action: string; code: string | null }[];
  notices: { channel: string; stage: string }[];
}

interface ShipaOperationsDashboard {
  total: number;
  counts: { booked: number; exceptions: number; unshipped: number; stale: number };
  rows: ShipaOperationsRow[];
  day: string;
}

type DashboardRpc = (
  name: "shipa_sandbox_dashboard",
  args: { _page: number; _search: string; _filter: ShipaOperationsFilter },
) => {
  abortSignal: (signal: AbortSignal) => PromiseLike<{ data: ShipaOperationsDashboard | null; error: unknown }>;
};

export async function readShipaOperations(
  page: number,
  search: string,
  filter: ShipaOperationsFilter,
  signal: AbortSignal,
): Promise<ShipaOperationsDashboard> {
  // This RPC is newer than the generated Supabase types. Keep the override local to this call.
  const { data, error } = await (supabase.rpc as unknown as DashboardRpc)(
    "shipa_sandbox_dashboard",
    { _page: page, _search: search, _filter: filter },
  ).abortSignal(signal);

  if (error || !data) throw new Error("The Shipa Sandbox dashboard could not be loaded.");
  return data;
}
