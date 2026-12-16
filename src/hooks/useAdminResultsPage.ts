import { useRef, useState } from "react";

const PAGE_SIZE = 20;

export function useAdminResultsPage<T>(results: T[], filterKey: string) {
  const [position, setPosition] = useState({ filterKey, page: 1 });
  const resultsRef = useRef<HTMLDivElement>(null);
  const pageCount = Math.max(1, Math.ceil(results.length / PAGE_SIZE));
  const page = position.filterKey === filterKey ? Math.min(position.page, pageCount) : 1;
  if (position.filterKey !== filterKey || position.page !== page) {
    setPosition({ filterKey, page });
  }

  const start = (page - 1) * PAGE_SIZE;
  const end = Math.min(start + PAGE_SIZE, results.length);

  function goToPage(nextPage: number) {
    setPosition({ filterKey, page: nextPage });
    resultsRef.current?.focus({ preventScroll: true });
    resultsRef.current?.scrollIntoView?.({ block: "start" });
  }

  return {
    rows: results.slice(start, end),
    resultsRef,
    pagination: { start, end, total: results.length, page, pageCount, goToPage },
  };
}
