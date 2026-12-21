import { useAdminText } from "@/lib/adminText";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle, ChevronLeft, ChevronRight, Clock3,
  Loader2, MapPinOff, Package, RefreshCw, Search, Ticket,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  formatShipaOperationsTime, readShipaOperations, SHIPA_OPERATIONS_FILTERS, SHIPA_OPERATIONS_PAGE_SIZE,
  SHIPA_OPERATIONS_REFRESH_MS, type ShipaOperationsFilter,
} from "./ShipaOperationsData";
import { ShipaOperationsRows } from "./ShipaOperationsRows";

export type ShipaOperationsTab = "overview" | "shipments" | "tracking" | "activity" | "exceptions" | "report";

const METRICS = [
  { key: "booked", filter: "created", label: "Booked", icon: Package, color: "text-emerald-700 dark:text-emerald-300" },
  { key: "exceptions", filter: "exceptions", label: "Exceptions", icon: AlertTriangle, color: "text-rose-700 dark:text-rose-300" },
  { key: "unshipped", filter: "unshipped", label: "Unshipped", icon: Package, color: "text-sky-700 dark:text-sky-300" },
  { key: "stale", filter: "stale", label: "Stale", icon: Clock3, color: "text-amber-700 dark:text-amber-300" },
] as const;

export function ShipaOperations({
  tab,
  onTabChange,
}: {
  tab: ShipaOperationsTab;
  onTabChange: (tab: ShipaOperationsTab) => void;
}) {
  const tr = useAdminText();
  const summary = tab === "overview" || tab === "report";
  const exceptions = tab === "exceptions";
  const [input, setInput] = useState("");
  const [list, setList] = useState({ page: 1, search: "", filter: "all" as ShipaOperationsFilter });
  const [exceptionPage, setExceptionPage] = useState(1);
  const page = summary ? 1 : exceptions ? exceptionPage : list.page;
  const search = summary ? "" : list.search;
  const filter = summary ? "all" : exceptions ? "exceptions" : list.filter;

  const dashboard = useQuery({
    queryKey: ["shipa-sandbox-dashboard", page, search, filter],
    queryFn: ({ signal }) => readShipaOperations(page, search, filter, signal),
    refetchInterval: SHIPA_OPERATIONS_REFRESH_MS,
    retry: false,
    gcTime: 0,
  });
  const data = dashboard.data;
  const lastPage = data ? Math.max(1, Math.ceil(data.total / SHIPA_OPERATIONS_PAGE_SIZE)) : page;
  const pagingCorrection = page > lastPage;

  useEffect(() => {
    if (!pagingCorrection) return;
    if (exceptions) setExceptionPage(lastPage);
    else setList((current) => ({ ...current, page: lastPage }));
  }, [exceptions, lastPage, pagingCorrection]);

  function updatePage(nextPage: number) {
    if (exceptions) setExceptionPage(nextPage);
    else setList((current) => ({ ...current, page: nextPage }));
  }

  function updateSearch(nextSearch: string) {
    setExceptionPage(1);
    setList((current) => ({ ...current, page: 1, search: nextSearch }));
  }

  function selectMetric(nextFilter: ShipaOperationsFilter) {
    setInput("");
    setExceptionPage(1);
    setList({ page: 1, search: "", filter: nextFilter });
    onTabChange(nextFilter === "exceptions" ? "exceptions" : "shipments");
  }

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border bg-card p-4 sm:px-5">
        <div>
          <h2 className="flex items-center gap-2 font-semibold">
            <span className="h-2 w-2 rounded-full bg-teal-500" aria-hidden />
            {tr("Shipa Sandbox")}
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {data ? `Fetched ${formatShipaOperationsTime(dashboard.dataUpdatedAt)} · ` : ""}
            {tr("Refreshes every 30 seconds while visible")}
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" disabled={dashboard.isFetching}
          onClick={() => void dashboard.refetch()}>
          <RefreshCw className={cn("mr-2 h-4 w-4", dashboard.isFetching && "animate-spin")} aria-hidden />
          {tr("Refresh dashboard")}
        </Button>
      </header>

      {!summary && (
        <form className="flex flex-wrap gap-2" role="search" aria-label={tr("Shipa orders")}
          onSubmit={(event) => {
            event.preventDefault();
            updateSearch(input.trim());
          }}>
          <Input aria-label={tr("Search orders or shipment references")} placeholder={tr("Order number or shipment reference")}
            className="min-w-0 flex-1 basis-44 bg-background" type="search" value={input} maxLength={200}
            onChange={(event) => setInput(event.target.value)} />
          <Button type="submit" variant="secondary"><Search className="mr-2 h-4 w-4" aria-hidden />{tr("Search")}</Button>
          {search && (
            <Button type="button" variant="ghost" onClick={() => {
              setInput("");
              updateSearch("");
            }}>{tr("Clear search")}</Button>
          )}
          {!exceptions && (
            <select aria-label={tr("Filter shipments")} value={filter}
              className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-auto"
              onChange={(event) => {
                const nextFilter = event.target.value as ShipaOperationsFilter;
                setList((current) => ({ ...current, page: 1, filter: nextFilter }));
              }}>
              {Object.entries(SHIPA_OPERATIONS_FILTERS).map(([value, label]) => (
                <option key={value} value={value}>{tr(label)}</option>
              ))}
            </select>
          )}
        </form>
      )}

      {dashboard.isError && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" aria-hidden />
          <AlertTitle>{tr("Shipa Sandbox dashboard unavailable")}</AlertTitle>
          <AlertDescription>
            {data ? tr("Showing the last successful fetch. Use Refresh dashboard to retry.")
              : tr("Use Refresh dashboard to retry.")}
          </AlertDescription>
        </Alert>
      )}
      {(dashboard.isPending || pagingCorrection) && (
        <p role="status" className="flex items-center gap-2 rounded-2xl border bg-card p-5 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />{tr("Loading Shipa Sandbox data…")}
        </p>
      )}

      {data && summary && (
        tab === "overview" ? (
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            {METRICS.map(({ key, label, icon: Icon, color, filter: nextFilter }) => (
              <button type="button" key={key} onClick={() => selectMetric(nextFilter)}
                className="rounded-2xl border bg-card p-4 text-start shadow-sm transition-colors hover:border-teal-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-5">
                <Icon className={cn("mb-3 h-5 w-5", color)} aria-hidden />
                <span className="block text-sm text-muted-foreground">{tr(label)}</span>
                <span className="mt-1 block text-3xl font-semibold tabular-nums">{data.counts[key]}</span>
              </button>
            ))}
          </div>
        ) : (
          <section className="rounded-2xl border bg-card p-5 sm:p-6">
            <h3 className="font-semibold">{tr("Daily Sandbox report")}</h3>
            <p className="my-2 text-sm">{tr("Unshipped includes earlier paid orders without an accepted booking, excluding cancelled and delivered orders. Stale includes shipments without an update for 7 hours and open shipments older than 48 hours.")}</p>
            <Button variant="outline" type="button" onClick={() => selectMetric("unshipped")}>
              {tr("Review unshipped orders")}
            </Button>
            <p className="mt-1 text-sm text-muted-foreground">
              {tr("Snapshot of current totals ·")} <time dateTime={data.day}>{data.day}</time> {tr("(Kuwait)")}
            </p>
            <dl className="mt-4 divide-y border-y text-sm">
              {METRICS.map(({ key, label }) => (
                <div key={key} className="flex items-center justify-between gap-4 py-3">
                  <dt>{tr(label)}</dt>
                  <dd className="font-semibold tabular-nums">{data.counts[key]}</dd>
                </div>
              ))}
            </dl>
          </section>
        )
      )}

      {data && !summary && !pagingCorrection && (
        <>
          <ShipaOperationsRows key={tab} tab={tab} rows={data.rows} />
          {data.total > 0 && (
            <nav aria-label={tr("Shipment pages")} className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-muted-foreground">
                {tr("Page")} {page} {tr("of")} {lastPage} · {data.total} {data.total === 1 ? tr("order") : tr("orders")}
              </p>
              <div className="flex gap-2">
                <Button type="button" variant="outline" size="sm" disabled={page === 1}
                  onClick={() => updatePage(page - 1)}>
                  <ChevronLeft className="me-1 h-4 w-4 rtl:rotate-180" aria-hidden />{tr("Previous")}
                </Button>
                <Button type="button" variant="outline" size="sm" disabled={page >= lastPage}
                  onClick={() => updatePage(page + 1)}>
                  {tr("Next")}<ChevronRight className="ms-1 h-4 w-4 rtl:rotate-180" aria-hidden />
                </Button>
              </div>
            </nav>
          )}
        </>
      )}

      {(tab === "overview" || tab === "tracking" || tab === "shipments") && (
        <ul className="flex flex-wrap gap-x-6 gap-y-2 rounded-xl border bg-muted/30 px-4 py-3 text-sm text-muted-foreground">
          <li className="flex items-center gap-2"><MapPinOff className="h-4 w-4" aria-hidden />{tr("GPS unavailable")}</li>
          <li className="flex items-center gap-2"><Ticket className="h-4 w-4" aria-hidden />{tr("Shipping label unavailable")}</li>
        </ul>
      )}
    </div>
  );
}
