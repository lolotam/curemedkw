import { useAdminText } from "@/lib/adminText";
import { ChevronDown, Inbox } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { formatShipaOperationsTime, type ShipaOperationsRow } from "./ShipaOperationsData";

function stateLabel(state: string) {
  return state.replace(/_/g, " ");
}

export function ShipaOperationsRows({
  tab,
  rows,
}: {
  tab: "shipments" | "tracking" | "activity" | "exceptions";
  rows: ShipaOperationsRow[];
}) {
  const tr = useAdminText();
  if (!rows.length) {
    return (
      <div className="rounded-2xl border border-dashed bg-card px-4 py-10 text-center">
        <Inbox className="mx-auto mb-3 h-6 w-6 text-muted-foreground" aria-hidden />
        <p className="text-sm font-medium">{tab === "exceptions" ? tr("No matching exceptions") : tr("No matching orders")}</p>
      </div>
    );
  }

  return (
    <ul className="space-y-3" aria-label={tab === "exceptions" ? tr("Orders with exceptions") : tr("Sandbox orders")}>
      {rows.map((row) => (
        <li key={row.order_id} className="rounded-2xl border bg-card shadow-sm">
          {tab === "tracking" || tab === "activity" ? (
            <details className="group">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-2xl p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                <OrderHeading row={row} />
                <ChevronDown className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180" aria-hidden />
              </summary>
              <div className="border-t px-4 py-4 sm:px-5">
                {tab === "tracking" ? <TrackingTimeline row={row} /> : <ActivityLog row={row} />}
              </div>
            </details>
          ) : (
            <article className="p-4 sm:p-5">
              <OrderHeading row={row} />
              <dl className="mt-4 grid gap-3 border-t pt-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                <OrderFact label={tr("Order placed")} value={formatShipaOperationsTime(row.created_at)} />
                <OrderFact label={tr("Shipa reference")} value={row.shipa_ref} />
                <OrderFact label={tr("Customer reference")} value={row.customer_ref} />
                <OrderFact label={tr("Shipment ID")} value={row.shipment_id} />
                <OrderFact label={tr("Provider status")} value={row.provider_status} />
                <OrderFact label={tr("Last synced")} value={row.synced_at ? formatShipaOperationsTime(row.synced_at) : null} />
                <OrderFact label={tr("Attempts")} value={row.attempts} />
              </dl>
              {row.last_error && (
                <p className="mt-3 break-words rounded-lg bg-destructive/10 px-3 py-2 text-sm">
                  <strong>{tr("Last error")} </strong>{row.last_error}
                </p>
              )}
            </article>
          )}
        </li>
      ))}
    </ul>
  );
}

function OrderHeading({ row }: { row: ShipaOperationsRow }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
      <span className="break-all text-sm font-semibold">{row.order_number}</span>
      <Badge variant="outline" className={cn("break-all capitalize", {
        "border-emerald-500/30 bg-emerald-500/10": row.state === "created",
        "border-destructive/30 bg-destructive/10": Boolean(row.last_error),
      })}>{stateLabel(row.state)}</Badge>
    </div>
  );
}

function OrderFact({ label, value }: { label: string; value: string | number | null }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 break-words text-sm">{value ?? "—"}</dd>
    </div>
  );
}

function TrackingTimeline({ row }: { row: ShipaOperationsRow }) {
  const tr = useAdminText();
  if (!row.story.length) {
    return <p className="text-sm text-muted-foreground">{tr("No tracking updates recorded.")}</p>;
  }

  return (
    <ol className="ms-2 space-y-4 border-s border-teal-500/30">
      {row.story.map((entry, index) => (
        <li key={index} className="relative min-w-0 ps-4 text-sm">
          <span className="absolute start-0 top-1.5 h-2 w-2 -translate-x-1/2 rounded-full bg-teal-500 rtl:translate-x-1/2"
            aria-hidden />
          <p className="break-words font-medium">{entry.status ?? "Status unavailable"}</p>
          {entry.statusCode && <p className="break-words text-muted-foreground">{entry.statusCode}</p>}
          <p className="text-xs text-muted-foreground">
            {entry.date === null ? tr("Provider time unavailable") : `Raw provider time ${entry.date}`}
          </p>
        </li>
      ))}
    </ol>
  );
}

function ActivityLog({ row }: { row: ShipaOperationsRow }) {
  const tr = useAdminText();
  return (
    <div className="grid gap-5 sm:grid-cols-2">
      <section>
        <h3 className="mb-2 text-sm font-semibold">{tr("Shipment events")}</h3>
        {row.events.length ? (
          <ul className="divide-y rounded-lg border px-3">
            {row.events.map((event, index) => (
              <li key={index} className="space-y-1 break-words py-2 text-sm">
                <p className="font-medium">{event.action}</p>
                <time dateTime={event.at} className="block text-xs text-muted-foreground">
                  {formatShipaOperationsTime(event.at)}
                </time>
                {event.code && <p className="text-xs text-muted-foreground">{event.code}</p>}
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted-foreground">{tr("No events recorded.")}</p>}
      </section>
      <section>
        <h3 className="mb-2 text-sm font-semibold">{tr("Mock notifications")}</h3>
        {row.notices.length ? (
          <ul className="space-y-2 text-sm">
            {row.notices.map(({ channel, stage }, index) => (
              <li key={index} className="flex flex-wrap items-center gap-2 break-all">
                <Badge variant="secondary">{channel}</Badge><span>{stage}</span>
                <p className="w-full break-words text-muted-foreground">
                  {channel === "email" && <strong>CureMed Kuwait · delivery update<br /></strong>}
                  {tr("Order")} {row.order_number} — {stateLabel(stage).toLowerCase()}{tr(". Shipa reference")} {row.shipa_ref}.
                </p>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted-foreground">{tr("No mock notifications recorded.")}</p>}
      </section>
    </div>
  );
}
