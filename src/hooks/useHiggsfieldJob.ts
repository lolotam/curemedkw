import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { uploadLandingMedia } from "@/lib/landingStore";
import { downloadHiggsfieldImage, higgsfield, type Job, type Quote } from "@/lib/higgsfieldLanding";

const refusedBeforeSubmission = new Set([
  "quote_expired", "quote_changed", "connection_changed", "not_connected", "reconnect_required", "refresh_in_progress",
  "generation_setup_failed",
]);

export function higgsfieldJobStorageKey(userId: string, productId?: string, namespace = "curemed-higgsfield-job") {
  return namespace + ":" + JSON.stringify([userId, productId]);
}

export function readHiggsfieldJob(userId: string, productId?: string, namespace?: string) {
  try { return sessionStorage.getItem(higgsfieldJobStorageKey(userId, productId, namespace)) ?? ""; } catch { return ""; }
}

type JobOptions = {
  namespace: string;
  request: typeof higgsfield;
  download: typeof downloadHiggsfieldImage;
  upload: (file: File) => Promise<string>;
  /** Mounts a batch result row directly with a known job ID instead of reading legacy storage. */
  initialJobId?: string;
  receipt?: Job;
  awaitingBatch?: boolean;
};

export function useHiggsfieldJob({ userId, productId, open, onSelect, options }: {
  userId: string;
  productId?: string;
  open: boolean;
  onSelect: (asset: string) => void;
  options?: JobOptions;
}) {
  const namespace = options?.namespace;
  const request = options?.request ?? higgsfield;
  const storageKey = higgsfieldJobStorageKey(userId, productId, namespace);
  const [jobId, setJobId] = useState(() => options?.initialJobId ?? readHiggsfieldJob(userId, productId, namespace));
  const [asset, setAsset] = useState<string>();
  const mounted = useRef(false);
  const submitting = useRef(false);
  const importing = useRef(false);
  const latestSelect = useRef(onSelect);
  useEffect(() => { latestSelect.current = onSelect; }, [onSelect]);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const generation = useMutation({
    mutationFn: (quote: Quote) => request<Job>({ action: "generate", id: quote.id, credits: quote.credits }),
    retry: false,
  });
  const cache = useQueryClient();
  const jobKey = [namespace ?? "curemed-higgsfield", "job", userId, productId, jobId];
  const receipt = options?.receipt;
  const terminalReceipt = receipt?.status === "succeeded" || receipt?.status === "failed";
  const job = useQuery<Job, Error>({
    initialData: receipt,
    queryKey: jobKey,
    queryFn: () => request<Job>({ action: "job", id: jobId }),
    enabled: ({ state }) => open && !!jobId && !generation.isPending && !submitting.current &&
      !terminalReceipt && (!options?.initialJobId || !["succeeded", "failed"].includes(state.data?.status ?? "")),
    retry: (attempt, error) => error.message === "refresh_in_progress" && attempt < 5,
    retryDelay: (attempt) => 1000 * (2 ** attempt),
    refetchInterval: ({ state }) => {
      if (state.status === "error" && options?.awaitingBatch && state.error.message === "job_not_found") return 5000;
      return state.status === "success" && ["submitting", "running"].includes(state.data.status) ? 5000 : false;
    },
  });
  // Status reads may finish before the aggregate receipt. Keep the newer status in that case.
  useEffect(() => {
    if (!receipt || receipt.id !== jobId) return;
    const key = [namespace ?? "curemed-higgsfield", "job", userId, productId, jobId];
    if (terminalReceipt) void cache.cancelQueries({ queryKey: key, exact: true });
    cache.setQueryData<Job>(key, (previous) => {
      if (!previous) return receipt;
      if (previous.status === "succeeded" || previous.status === "failed") return;
      if (terminalReceipt || (previous.status === "submitting" && receipt.status === "running")) return receipt;
    });
  }, [cache, namespace, userId, productId, jobId, receipt, terminalReceipt]);

  const attach = useMutation({
    mutationKey: ["image-import", userId, productId],
    mutationFn: async (index: number) => {
      const file = await (options?.download ?? downloadHiggsfieldImage)(jobId, index);
      if (options && !mounted.current) throw new Error("import_cancelled");
      return (options?.upload ?? uploadLandingMedia)(file);
    },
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
        return true;
      }
    } catch {
      // The mutation exposes the error next to the result.
    } finally {
      importing.current = false;
    }
  }

  return { jobId, job, generation, attach, asset, submit, reset, importResult };
}
