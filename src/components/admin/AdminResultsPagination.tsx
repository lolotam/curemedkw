import { useAdminText } from "@/lib/adminText";
import { Button } from "@/components/ui/button";

interface AdminResultsPaginationProps {
  start: number;
  end: number;
  total: number;
  page: number;
  pageCount: number;
  goToPage: (page: number) => void;
}

export function AdminResultsPagination({ start, end, total, page, pageCount, goToPage }: AdminResultsPaginationProps) {
  const tr = useAdminText();
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-3 py-3 sm:px-4">
      <p role="status" className="text-sm tabular-nums text-muted-foreground">
        <bdi dir="ltr">{total === 0 ? tr("0 results") : `${start + 1}–${end} ${tr("of")} ${total}`}</bdi>
      </p>
      {pageCount > 1 && (
        <nav aria-label={tr("Results pagination")} className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" aria-label={tr("Previous page")} disabled={page === 1} onClick={() => goToPage(page - 1)}>
            {tr("Previous")}
          </Button>
          <Button type="button" variant="outline" size="sm" aria-label={tr("Next page")} disabled={page === pageCount} onClick={() => goToPage(page + 1)}>
            {tr("Next")}
          </Button>
        </nav>
      )}
    </div>
  );
}
