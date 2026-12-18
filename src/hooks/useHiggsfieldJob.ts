import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { uploadLandingMedia } from "@/lib/landingStore";
import { downloadHiggsfieldImage, higgsfield, type Job, type Quote } from "@/lib/higgsfieldLanding";

const refusedBeforeSubmission = new Set([
  "quote_expired", "quote_changed", "connection_changed", "not_connected", "reconnect_required", "refresh_in_progress",
  "generation_setup_failed",
]);

export function higgsfieldJobStorageKey(userId: string, productId?: string) {
  return "curemed-higgsfield-job:" + JSON.stringify([userId, productId]);
}

export function useHiggsfieldJob(userId: string, productId: string | undefined, open: boolean, onSelect: (asset: string) => void) {
  const storageKey = higgsfieldJobStorageKey(userId, productId);
  const [jobId, setJobId] = useState(() => {
    try { return sessionStorage.getItem(storageKey) ?? ""; } catch { return ""; }
  });
  const [asset, setAsset] = useState<string>();
  const mounted = useRef(false);
  const submitting = useRef(false);
  const importing = useRef(false);
  const latestSelect = useRef(onSelect);
  useEffect(() => { latestSelect.current = onSelect; }, [onSelect]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const generation = useMutation({
    mutationFn: (quote: Quote) => higgsfield<Job>({ action: "generate", id: quote.id, credits: quote.credits }),
    retry: false,
  });
  const job = useQuery({
    queryKey: ["curemed-higgsfield", "job", userId, productId, jobId],
    queryFn: () => higgsfield<Job>({ action: "job", id: jobId }),
    enabled: open && !!jobId && !generation.isPending && !submitting.current,
    retry: (attempt, error) => error.message === "refresh_in_progress" && attempt < 5,
    retryDelay: (attempt) => 1000 * (2 ** attempt),
    refetchInterval: ({ state }) => state.status === "success" && ["submitting", "running"].includes(state.data.status) ? 5000 : false,
  });
  const attach = useMutation({
    mutationFn: async (index: number) => uploadLandingMedia(await downloadHiggsfieldImage(jobId, index)),
    retry: false,
  });

  function remember(value: string) {
    setJobId(value);
    try {
      if (value) sessionStorage.setItem(storageKey, value);
      else sessionStorage.removeItem(storageKey);
    } catch { /* Session storage can be unavailable in private browser contexts. */ }
  }

  async function submit(quote: Quote) {
    if (submitting.current || jobId) return;
    submitting.current = true;
    remember(quote.id);
    try {
      await generation.mutateAsync(quote);
      return false;
    } catch (error) {
      if (error instanceof Error && refusedBeforeSubmission.has(error.message)) remember("");
      return error instanceof Error && error.message === "generation_setup_failed";
    } finally {
      submitting.current = false;
    }
  }

  function reset() {
    remember("");
    setAsset(undefined);
    generation.reset();
    attach.reset();
  }

  async function importResult(index: number) {
    if (importing.current) return;
    importing.current = true;
    try {
      const selected = await attach.mutateAsync(index);
      if (mounted.current) {
        setAsset(selected);
        latestSelect.current(selected);
      }
    } catch {
      // The mutation exposes the error next to the result.
    } finally {
      importing.current = false;
    }
  }

  return { jobId, job, generation, attach, asset, submit, reset, importResult };
}
