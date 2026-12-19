import { useCallback, useEffect, useId, useRef, useState, type FocusEvent as ReactFocusEvent, type MutableRefObject, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useInfiniteQuery, useIsMutating, useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Eye, Plus, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { readHiggsfieldJob, useHiggsfieldJob } from "@/hooks/useHiggsfieldJob";
import { offerValue, useProductImageBatch, readProductImageRun, type Offer, type Run, type RunRow } from "@/hooks/useProductImageBatch";
import {
  compareDecimal, quoteTotals, useProductImageQuotes, type QuoteRowInput, type RowQuoteState,
} from "@/hooks/useProductImageQuotes";
import { useAuth } from "@/lib/auth";
import { useSiteSetting, type Product } from "@/lib/db";
import {
  isQuotableModelId, settingDefault, svgRejectsReferences, validatedFolderId,
  type Action, type HiggsfieldConnectionState, type Model, type ModelPage, type QuoteInput, type ReferenceRole,
} from "@/lib/higgsfieldLanding";
import { useI18n } from "@/lib/i18n";
import { parseProductImageDefault, productImageDefaultKey, type ProductImageProvider as Provider } from "@/lib/productImageDefault";
import { downloadProductImage, productImages } from "@/lib/productImages";
import { validatedSettings } from "../../../supabase/functions/curemed-higgsfield/schema";
import { HiggsfieldSetting } from "./HiggsfieldSetting";

type Request = <T>(body: Action, signal?: AbortSignal) => Promise<T>;
type Translate = (en: string, ar: string) => string;
type Props = {
  product: Pick<Product, "id" | "mainImage" | "gallery">;
  upload: (file: File) => Promise<string>;
  onImport: (url: string) => void;
};
const providers: Provider[] = ["higgsfield", "atlascloud"];
const providerNames = { higgsfield: "Higgsfield", atlascloud: "Atlas Cloud" };
const knownReferenceRoles = ["image", "start_image", "end_image"];
const namespace = (provider: Provider) => "curemed-product-image-job-" + provider;
const selectClass = "w-full rounded-md border border-input bg-background p-2";
const unavailableJobs = new Set(["job_not_found", "connection_changed", "not_connected", "reconnect_required"]);
const maxPrompts = 8;
const confirmationThreshold = "50";
// While the batch envelope is still in flight, per-row status reads start after this delay.
const statusReadDelayMs = 5000;

type DraftRow = { rowId: string; text: string; revision: number };

export function ProductImageStudio(props: Props) {
  const { user } = useAuth();
  const { lang } = useI18n();
  const text: Translate = (en, ar) => lang === "ar" ? ar : en;
  if (!user || !props.product.id) return null;
  return <Studio key={JSON.stringify([user.id, props.product.id])} {...props} userId={user.id} lang={lang} text={text} />;
}

function Studio({ product, userId, lang, text, ...importProps }: Props & { userId: string; lang: string; text: Translate }) {
  const setting = useSiteSetting<unknown>(productImageDefaultKey, "");
  // A stored run manifest wins over the legacy single-job storage when picking the opening provider.
  const [providerOverride, setProvider] = useState<Provider>(() =>
    providers.find((entry) => readProductImageRun(userId, product.id, entry)) ??
    providers.find((entry) => readHiggsfieldJob(userId, product.id, namespace(entry))));
  const [openingDefault, setOpeningDefault] = useState<{
    model: ReturnType<typeof parseProductImageDefault>; error: boolean;
  }>();
  const [open, setOpen] = useState(false);
  const provider = providerOverride ?? openingDefault?.model?.provider ?? "higgsfield";

  return <Dialog open={open} onOpenChange={(next) => {
    if (next) {
      if (setting.isPending) return;
      setOpeningDefault({ model: setting.isError ? null : parseProductImageDefault(setting.data), error: setting.isError });
    }
    setOpen(next);
  }}>
    <DialogTrigger asChild>
      <Button type="button" variant="outline" size="sm" className="gap-1.5" disabled={setting.isPending} aria-busy={setting.isPending}>
        <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />
        {text("Product image studio", "استوديو صور المنتج")}
      </Button>
    </DialogTrigger>
    {openingDefault && <ProviderStudio key={provider} provider={provider} text={text} lang={lang} open={open}
      product={product} userId={userId} {...importProps}
      preferredId={provider === openingDefault.model?.provider ? openingDefault.model.id : ""} defaultError={openingDefault.error}
      selectProvider={setProvider} />}
  </Dialog>;
}

function ProviderStudio({ provider, selectProvider, preferredId, defaultError, open, userId, product, text, lang, upload, onImport }:
  Props & {
    provider: Provider; selectProvider: (provider: Provider) => void; preferredId: string; defaultError: boolean;
    open: boolean; userId: string; text: Translate; lang: string;
  }) {
  const id = useId();
  const [selectedModel, setModel] = useState<string>();
  const request: Request = useCallback((body, signal) => productImages(provider, body, signal), [provider]);
  const batch = useProductImageBatch({ userId, productId: product.id, provider, request });
  const run = batch.run;
  // A changed site default must not hide a pending run when the dialog reopens.
  useEffect(() => {
    if (run) selectProvider(provider);
  }, [run, provider, selectProvider]);
  const jobState = useHiggsfieldJob({
    userId, productId: product.id, open, onSelect: onImport,
    options: { namespace: namespace(provider), request, upload, download: (jobId, index) => downloadProductImage(provider, jobId, index) },
  });
  const { jobId, generation, attach, reset } = jobState;
  const [importedByJob, setImportedByJob] = useState<Record<string, number[]>>({});
  const [dismissedByJob, setDismissedByJob] = useState<Record<string, number[]>>({});
  const [rowStatuses, setRowStatuses] = useState<Record<string, string>>({});
  const [pendingPromptFocus, setPendingPromptFocus] = useState(false);
  const [confirming, setConfirming] = useState<Offer>();
  const [dismissWarning, setDismissWarning] = useState(false);
  const [startedAt, setStartedAt] = useState<number>();
  const promptRef = useRef<HTMLTextAreaElement | null>(null);
  const rowRefs = useRef(new Map<string, HTMLTextAreaElement>());
  const dismissedMirror = useRef<Record<string, number[]>>({});
  const nextRowId = useRef(0);
  const makeRow = (value = ""): DraftRow => ({ rowId: `row-${++nextRowId.current}`, text: value, revision: 0 });
  const [rows, setRows] = useState<DraftRow[]>(() => [makeRow()]);
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const [folderId, setFolderId] = useState<unknown>();
  const [roleId, setRole] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [transfer, setTransfer] = useState("");
  const [pendingRowFocus, setPendingRowFocus] = useState<string>();

  const imported = jobId ? importedByJob[jobId] ?? [] : [];
  const connection = useQuery({
    queryKey: ["product-image-studio", userId, provider, "connection"],
    queryFn: () => request<HiggsfieldConnectionState>({ action: "connection" }),
    enabled: open && !jobId && !run, retry: false,
  });
  const ready = connection.isSuccess && connection.data.connected;
  const key = ["product-image-studio", userId, provider, connection.data?.connectionId, connection.data?.generation];
  const models = useInfiniteQuery({
    queryKey: [...key, "models"],
    queryFn: ({ pageParam }) => request<ModelPage>({ action: "models", after: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last, _pages, _param, seen) => last.next && !seen.includes(last.next) ? last.next : undefined,
    enabled: open && ready && !jobId && !run, retry: false,
  });
  const catalog = [...new Map(models.data?.pages.flatMap(({ items }) =>
    items.filter(({ id }) => isQuotableModelId(id)).map((item) => [item.id, item]))).values()];
  const intendedId = selectedModel ?? preferredId;
  const modelId = catalog.some(({ id }) => id === intendedId) ? intendedId : "";
  const findingDefault = open && ready && !jobId && !run && selectedModel === undefined && isQuotableModelId(preferredId)
    && !modelId && models.hasNextPage && !models.isError;
  const { fetchNextPage, isFetching: fetchingModels } = models;
  useEffect(() => {
    if (findingDefault && !fetchingModels) void fetchNextPage();
  }, [findingDefault, fetchingModels, fetchNextPage]);

  const model = useQuery({
    queryKey: [...key, "model", modelId],
    queryFn: () => request<Model>({ action: "model", model: modelId }),
    enabled: open && ready && !!modelId && !jobId && !run, retry: false,
  });
  const descriptor = model.data && model.data.id === modelId && !model.isError ? model.data : undefined;
  const importing = useIsMutating({ mutationKey: ["image-import", userId, product.id] }) > 0;
  const locked = !!confirming || batch.submitting || !!run || !!jobId || generation.isPending || attach.isPending;
  const draftActive = !run && !jobId;
  const quoting = open && draftActive && ready && !!descriptor && !model.isFetching && !connection.isFetching;

  // ---- Shared descriptor state (one provider/model, settings, folder, references, consent). ----
  const references = savedReferences(product);
  const chosen = references.filter((url) => selected.includes(url));
  const required = !!descriptor?.referenceRoles.some((entry) => entry.required);
  const roles: ReferenceRole[] = descriptor ? descriptor.referenceRoles.filter(({ role, required: mandatory, min, max }) =>
    knownReferenceRoles.includes(role) && (!required || mandatory) &&
    Number.isInteger(min) && Number.isInteger(max) && min >= 0 && max >= Math.max(1, min)) : [];
  const role = roles.find((entry) => entry.role === roleId);
  // The consent key covers everything the transfer depends on: provider, connection binding,
  // descriptor, product, role and the exact chosen URLs, so any change revokes stale consent.
  const transferKey = JSON.stringify([
    provider, connection.data?.connectionId, connection.data?.generation, descriptor, product.id, role?.role, chosen,
  ]);
  useEffect(() => {
    if (transfer && transfer !== transferKey) setTransfer("");
  }, [transfer, transferKey]);
  const settingValue = (name: string) => {
    const field = descriptor?.fields.find((entry) => entry.name === name);
    return settings[name] === undefined && field ? settingDefault(field) : settings[name];
  };
  const svgConflict = !!descriptor && chosen.length > 0 && settingValue("output_format") === "svg" &&
    svgRejectsReferences(descriptor);
  const vectorizing = provider === "higgsfield" && descriptor?.id === "ideogram_vector" && settingValue("operation") === "vectorize";
  const invalidVectorReferences = vectorizing && chosen.length !== 1;
  const batchSize = settingValue("batch_size");
  const invalidVectorBatch = vectorizing && batchSize !== undefined && batchSize !== 1;
  const validReferences = role ? chosen.length >= Math.max(1, role.min) && chosen.length <= role.max : !required;
  const unsupported = !!descriptor && (!!descriptor.unsupportedReference || (required && !roles.length));
  const shareInvalid = !descriptor || unsupported || !validReferences || svgConflict ||
    invalidVectorReferences || invalidVectorBatch;
  // Builds the complete normalized quote body for one prompt, or null while it cannot be priced.
  function baseRowInput(prompt: string): QuoteInput | null {
    if (!descriptor || shareInvalid) return null;
    const trimmed = prompt.trim();
    if (!trimmed || trimmed.length > 8000) return null;
    try {
      const values = Object.fromEntries(descriptor.fields.flatMap((field) => {
        const value = settings[field.name];
        if (value === undefined) return [];
        const array = field.type === "string_array" || field.type === "object_array";
        return [[field.name, array && typeof value === "string" ? JSON.parse(value) : value]];
      }));
      const folder = validatedFolderId(descriptor.folderField, folderId);
      return {
        model: descriptor.id, prompt: trimmed, settings: validatedSettings(descriptor.fields, values),
        ...(folder !== undefined ? { folderId: folder } : {}),
        ...(provider === "atlascloud" || chosen.length > 0 ? { productId: product.id } : {}),
        ...(role && chosen.length ? { role: role.role, references: chosen } : {}),
      };
    } catch {
      return null;
    }
  }
  function rowInput(prompt: string): QuoteInput | null {
    const base = baseRowInput(prompt);
    if (!base || (chosen.length > 0 && transfer !== transferKey)) return null;
    return base;
  }

  const rowsForQuotes: QuoteRowInput[] = rows.map(({ rowId, revision, text }) => ({
    rowId, revision, input: rowInput(text),
  }));
  const { states: quoteStates, retry: retryQuote, recheckExpired } = useProductImageQuotes({
    request, scope: {
      userId, productId: product.id, provider, connectionId: connection.data?.connectionId ?? null,
      modelId: descriptor?.id ?? "", binding: transferKey,
    },
    rows: rowsForQuotes,
    active: quoting,
  });
  const totals = quoteTotals(rowsForQuotes, quoteStates, provider);

  const textBlocked = rows.some((row) => !baseRowInput(row.text));
  const consentMissing = !textBlocked && chosen.length > 0 && transfer !== transferKey;
  const atlasUnknown = provider === "atlascloud" && totals.kind === "unknown";
  const needsConfirmation = (totals.kind === "ready" && compareDecimal(totals.total, confirmationThreshold) > 0) ||
    (atlasUnknown && totals.count >= 2);
  const canGenerate = quoting && !consentMissing && !textBlocked && !batch.submitting && !confirming && (totals.kind === "ready" || atlasUnknown);

  function offerTexts() {
    return Object.fromEntries(rows.map((row) => [row.rowId, row.text]));
  }
  function currentOffer(): Offer | null {
    if (!quoting || consentMissing || textBlocked) return null;
    if (totals.kind !== "ready" && !(provider === "atlascloud" && totals.kind === "unknown")) return null;
    const items = rowsForQuotes.map((row) => {
      const state = quoteStates[row.rowId];
      if (!state?.quote || state.phase !== "ready") return null;
      return { rowId: row.rowId, quoteId: state.quote.id, credits: state.quote.credits, expiresAt: state.quote.expiresAt };
    });
    if (items.some((item) => !item)) return null;
    return { items: items as NonNullable<(typeof items)[number]>[], consent: transferKey, total: totals.kind === "ready" ? totals.total : null };
  }

  const offer = currentOffer();
  const confirmationValid = !!confirming && !!offer && offerValue(confirming) === offerValue(offer);
  const { cancelConfirmation: releaseConfirmation } = batch;
  useEffect(() => {
    if (confirming && !confirmationValid) {
      releaseConfirmation();
      setConfirming(undefined);
    }
  }, [confirmationValid, confirming, releaseConfirmation]);

  // The live price lives on the Generate control; expensive or multi-unknown batches confirm first.
  function activate() {
    if (!canGenerate || recheckExpired()) return;
    const frozen = offer;
    if (!frozen) return;
    if (!needsConfirmation) {
      if (!batch.dispatch(frozen, frozen, offerTexts())) recheckExpired();
      return;
    }
    if (batch.beginConfirmation(frozen)) setConfirming(frozen);
  }
  function confirmGeneration() {
    if (!confirming) return;
    if (!confirmationValid || recheckExpired() || !batch.dispatch(confirming, offer, offerTexts())) {
      releaseConfirmation();
      recheckExpired();
    }
    setConfirming(undefined);
  }
  function cancelConfirmation() {
    releaseConfirmation();
    setConfirming(undefined);
  }

  function resetDraftState(focusPrompt: boolean) {
    setRows([makeRow()]);
    setSettings({});
    setFolderId(undefined);
    setRole("");
    setSelected([]);
    setTransfer("");
    setRowStatuses({});
    if (focusPrompt) setPendingPromptFocus(true);
  }

  function resetToDraft() {
    batch.resetRun();
    setImportedByJob({});
    dismissedMirror.current = {};
    setDismissedByJob({});
    setStartedAt(undefined);
    resetDraftState(true);
  }

  // A fresh draft for refused/failed rows copies only their in-memory text; fresh quotes and a new
  // click are always required, and successes or uncertain jobs are never replayed. Unresolved
  // siblings (uncertain or still-running rows) block the copy so the manifest is never dropped.
  function retryFailedDraft() {
    const runRows = run?.rows ?? [];
    const unresolved = runRows.some((row) =>
      row.state !== "refused" && !["failed", "succeeded"].includes(rowStatuses[row.quoteId]));
    const failed = runRows.filter((row) =>
      (row.state === "refused" || rowStatuses[row.quoteId] === "failed") && row.text?.trim());
    if (unresolved || !failed.length) return;
    batch.resetRun();
    setImportedByJob({});
    dismissedMirror.current = {};
    setDismissedByJob({});
    setRowStatuses({});
    setRows(failed.map((row) => makeRow(row.text!)));
    setPendingPromptFocus(true);
  }

  // Feature 2 (legacy single job): rejecting the last available output returns to a clean form.
  function rejectOutput(index: number) {
    const outputs = jobState.job.data?.outputs;
    if (!jobId || !outputs) return;
    if (attach.isPending || generation.isPending || jobState.job.isFetching || imported.includes(index)) return;
    const dismissed = dismissedMirror.current[jobId] ?? [];
    if (dismissed.includes(index)) return;
    const next = [...dismissed, index];
    dismissedMirror.current = { ...dismissedMirror.current, [jobId]: next };
    setDismissedByJob((previous) => ({ ...previous, [jobId]: [...(previous[jobId] ?? []), index] }));
    const hasRemaining = outputs.some((_, position) => !imported.includes(position) && !next.includes(position));
    if (hasRemaining) return;
    reset();
    setImportedByJob({});
    dismissedMirror.current = {};
    setDismissedByJob({});
    setStartedAt(undefined);
    resetDraftState(true);
  }

  // Batch rows collapse independently: a last rejection resolves only that row.
  function rejectRunOutput(jobKey: string, index: number) {
    if (dismissedMirror.current[jobKey]?.includes(index)) return;
    const dismissed = dismissedMirror.current[jobKey] ?? [];
    dismissedMirror.current = { ...dismissedMirror.current, [jobKey]: [...dismissed, index] };
    setDismissedByJob((previous) => ({ ...previous, [jobKey]: [...(previous[jobKey] ?? []), index] }));
  }

  function markRunImported(jobKey: string, index: number) {
    setImportedByJob((previous) => {
      const list = previous[jobKey] ?? [];
      return list.includes(index) ? previous : { ...previous, [jobKey]: [...list, index] };
    });
  }

  const onRowStatus = useCallback((quoteId: string, status: string | undefined) => {
    setRowStatuses((previous) => (previous[quoteId] === status ? previous : { ...previous, [quoteId]: status ?? "" }));
  }, []);

  // ---- Prompt rows: append, remove by stable ID, keep one to eight, never recycle IDs. ----
  function addPrompt() {
    const row = makeRow();
    // The cap is enforced inside the updater, so rapid same-turn activations cannot exceed eight.
    setRows((current) => current.length >= maxPrompts ? current : [...current, row]);
    if (rows.length < maxPrompts) setPendingRowFocus(row.rowId);
  }
  function removePrompt(rowId: string) {
    if (rows.length <= 1) return;
    const index = rows.findIndex((row) => row.rowId === rowId);
    if (index < 0) return;
    const next = rows.filter((row) => row.rowId !== rowId);
    setRows(next);
    const focusRow = next[index] ?? next[next.length - 1];
    if (focusRow) setPendingRowFocus(focusRow.rowId);
  }
  function editPrompt(rowId: string, value: string) {
    setRows((current) => current.map((row) => row.rowId === rowId
      ? { ...row, text: value, revision: row.revision + 1 }
      : row));
  }
  useEffect(() => {
    if (!pendingRowFocus) return;
    const textarea = rowRefs.current.get(pendingRowFocus);
    if (!textarea || textarea.disabled) return;
    setPendingRowFocus(undefined);
    textarea.focus();
  }, [pendingRowFocus, rows]);

  // The clean form takes focus only once it is mounted and fully enabled, and only if the user has not
  // focused another control while waiting (focus on the dialog container itself is programmatic).
  useEffect(() => {
    if (!pendingPromptFocus || !open || run || jobId || locked || model.isFetching || connection.isFetching) return;
    const prompt = promptRef.current;
    if (!prompt || prompt.disabled) return;
    setPendingPromptFocus(false);
    prompt.focus();
  }, [pendingPromptFocus, open, run, jobId, locked, model.isFetching, connection.isFetching, modelId, model.data?.id]);

  // A user who focuses another control while the clean form loads keeps their focus; focus that Radix
  // moves programmatically (the dialog container, or the prompt itself) does not count as intent.
  function handleDialogFocusCapture(event: ReactFocusEvent<HTMLDivElement>) {
    if (!pendingPromptFocus) return;
    const target = event.target as HTMLElement;
    if (target === promptRef.current || target.getAttribute("role") === "dialog") return;
    setPendingPromptFocus(false);
  }

  // A settled dialog that cannot mount the prompt (no model available, unsupported references,
  // disconnection or errors) cancels the intent so a later refetch cannot steal focus.
  useEffect(() => {
    if (!pendingPromptFocus || !open || jobId || run) return;
    const modelUnavailable = models.isSuccess && !findingDefault && !modelId && !models.hasNextPage;
    const unsupportedPrompt = model.isSuccess && !promptRef.current;
    if ((!ready && !connection.isPending) || connection.isError || models.isError || model.isError ||
        modelUnavailable || unsupportedPrompt) {
      setPendingPromptFocus(false);
    }
  }, [pendingPromptFocus, open, jobId, run, ready, connection.isPending, connection.isError, models.isError,
    model.isError, model.isSuccess, modelId, findingDefault, models.hasNextPage, models.isSuccess]);

  // Feature 6: reopening a recovered job has no submission timestamp; time since resuming is shown instead.
  useEffect(() => {
    if (open) return;
    setStartedAt(undefined);
    setDismissWarning(false);
    setPendingPromptFocus(false);
  }, [open]);

  const footerClass = "flex flex-col gap-2 border-t bg-background pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]";

  // Radix unmounts dialog content on close. Keep the controllers mounted so an in-flight
  // download or upload can still finish for this product. Only their host leaves the dialog.
  const [resultsHost] = useState(() => document.createElement("div"));
  const mountResults = useCallback((slot: HTMLDivElement | null) => {
    if (slot) slot.appendChild(resultsHost);
    else resultsHost.remove();
  }, [resultsHost]);

  return <>
  {run && createPortal(<RunResults run={run} submitting={batch.submitting} open={open} userId={userId} productId={product.id}
        request={request} download={(jobIdKey, index) => downloadProductImage(provider, jobIdKey, index)}
        upload={upload} onSelect={onImport} text={text} lang={lang}
        importedByJob={importedByJob} dismissedByJob={dismissedByJob}
        markImported={markRunImported} onReject={rejectRunOutput} onRowStatus={onRowStatus} />, resultsHost)}
  <DialogContent dir={lang === "ar" ? "rtl" : "ltr"} closeLabel={text("Close", "إغلاق")}
    className="grid max-h-[90dvh] w-[calc(100%_-_1.5rem)] max-w-3xl grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden p-4 sm:p-6"
    onFocusCapture={handleDialogFocusCapture}>
    <div className="space-y-2 pe-8">
      <DialogTitle>{text("Product image studio", "استوديو صور المنتج")}</DialogTitle>
      <DialogDescription>{text(
        "Generate images for this saved product. Add chosen results to the gallery draft, then save the product.",
        "ولّد صورًا لهذا المنتج المحفوظ، وأضف النتائج المختارة إلى مسودة المعرض، ثم احفظ المنتج.",
      )}</DialogDescription>
    </div>
    <div className="min-h-0 space-y-4 overflow-y-auto pe-1">
      {defaultError && draftActive && <p role="alert">{text(
        "The saved default could not be loaded. Choose a model.", "تعذّر تحميل النموذج الافتراضي المحفوظ. اختر نموذجًا.",
      )}</p>}
      <label className="grid gap-1 text-sm font-medium">
        {text("Provider", "المزوّد")}
        <select className={selectClass} value={provider} disabled={locked}
          onChange={(event) => {
            setPendingPromptFocus(false);
            selectProvider(event.currentTarget.value as Provider);
          }}>
          {providers.map((entry) => <option key={entry} value={entry}>{providerNames[entry]}</option>)}
        </select>
      </label>
      {run ? <div ref={mountResults} />
      : <>
        {!jobId && <>
          {connection.isPending && <p role="status">{text("Checking connection…", "جارٍ التحقق من الاتصال…")}</p>}
          {connection.isError && <p role="alert">{text("The provider connection could not be checked.", "تعذّر التحقق من اتصال المزوّد.")}</p>}
          {provider === "higgsfield" && connection.isSuccess && !ready && <Link className="underline" to="/admin/models?tab=image">
            {text("Connect Higgsfield in Image Models", "اربط Higgsfield في نماذج الصور")}
          </Link>}
          {provider === "atlascloud" && connection.isSuccess && !ready && <p role="alert">{text(
            "Atlas Cloud is not connected. Ask the administrator to configure its API key.",
            "Atlas Cloud غير متصل. اطلب من مسؤول النظام إعداد مفتاح API الخاص به.",
          )}</p>}
          {(connection.isError || (provider === "atlascloud" && connection.isSuccess && !ready)) &&
            <Button type="button" variant="outline" disabled={connection.isFetching} onClick={() => void connection.refetch()}>
              {text("Retry checking connection", "أعد التحقق من الاتصال")}
            </Button>}
          {ready && <>
            <label className="grid gap-1 text-sm font-medium">
              {text("Image model", "نموذج الصور")}
              <select className={selectClass} disabled={locked} value={modelId}
                onChange={(event) => {
                  setModel(event.currentTarget.value);
                  setPendingPromptFocus(false);
                  generation.reset();
                  resetDraftState(false);
                }}>
                <option value="">{text("Choose a model", "اختر نموذجًا")}</option>
                {catalog.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            {(models.isPending || findingDefault || model.isFetching && !model.data) &&
              <p role="status">{text("Loading models or settings…", "جارٍ تحميل النماذج أو الإعدادات…")}</p>}
            {preferredId && selectedModel === undefined && !modelId && models.isSuccess && !findingDefault &&
              <p role="status">{text("The configured model is unavailable. Choose a model.", "النموذج الافتراضي غير متاح. اختر نموذجًا.")}</p>}
            {models.hasNextPage && !findingDefault && <Button type="button" variant="outline" disabled={models.isFetching}
              onClick={() => void models.fetchNextPage()}>{text("Load more models", "اعرض مزيدًا من النماذج")}</Button>}
            {models.isError && <Button type="button" variant="outline" onClick={() => void models.refetch()}>
              {text("Retry loading models", "أعد تحميل النماذج")}
            </Button>}
            {model.error?.message === "invalid_model" && <p role="alert">{text(
              "This model uses an unsupported schema. Choose another model.", "يستخدم هذا النموذج إعدادات غير مدعومة. اختر نموذجًا آخر.",
            )}</p>}
            {model.isError && model.error.message !== "invalid_model" && <Button type="button" variant="outline" onClick={() => void model.refetch()}>
              {text("Retry loading settings", "أعد تحميل الإعدادات")}
            </Button>}
            {descriptor && <DraftFields idBase={id} rows={rows} quoteStates={quoteStates} retryQuote={retryQuote}
              descriptor={descriptor} provider={provider} text={text}
              locked={locked || model.isFetching || connection.isFetching || batch.submitting || !!confirming}
              unsupported={unsupported} svgConflict={svgConflict} invalidVectorReferences={invalidVectorReferences}
              invalidVectorBatch={invalidVectorBatch} textBlocked={textBlocked} consentMissing={consentMissing}
              promptRef={promptRef} rowRefs={rowRefs} addPrompt={addPrompt} removePrompt={removePrompt}
              editPrompt={editPrompt}
              settings={settings} setSettingsRecord={setSettings} folderId={folderId} setFolderId={setFolderId}
              roleId={roleId} setRole={setRole} selected={selected} setSelected={setSelected}
              transfer={transfer} setTransfer={setTransfer} transferKey={transferKey}
              roles={roles} role={role} references={references} chosen={chosen}
              invalidate={generation.reset} />}
          </>}
        </>}
        {generation.error && <p role="alert">{studioErrorText(generation.error.message, text, "generation")}</p>}
        {jobId && <JobResults state={jobState} text={text} lang={lang} imported={imported}
          dismissed={dismissedByJob[jobId] ?? []} startedAt={startedAt}
          markImported={(index) => setImportedByJob((previous) => {
            const list = previous[jobId] ?? [];
            return list.includes(index) ? previous : { ...previous, [jobId]: [...list, index] };
          })}
          onReject={rejectOutput} resetJob={() => {
            reset();
            setImportedByJob({});
            dismissedMirror.current = {};
            setDismissedByJob({});
            setStartedAt(undefined);
            resetDraftState(true);
          }} />}
      </>}
    </div>
    {run ? <RunFooter run={run} submitting={batch.submitting || importing} text={text}
      rowStatuses={rowStatuses}
      failedInMemory={(run.rows.filter((row) =>
        (row.state === "refused" || rowStatuses[row.quoteId] === "failed") && row.text?.trim())).length}
      onReset={() => resetToDraft()} onResetWarned={() => setDismissWarning(true)} onRetryFailed={retryFailedDraft} />
    : draftActive && <footer className={footerClass}>
      {totals.kind === "unknown" && <p className="text-sm text-muted-foreground">{text(
        "Atlas may charge for each prompt. The total is unknown.",
        "قد تُخصم تكلفة Atlas لكل وصف. الإجمالي غير معروف.",
      )}</p>}
      <div className="flex items-center justify-between gap-2">
        <p aria-live="polite" className="sr-only">{generateLabel(totals, atlasUnknown, textBlocked, consentMissing, text)}</p>
        <Button type="button" disabled={!canGenerate} onClick={activate}>
          {generateLabel(totals, atlasUnknown, textBlocked, consentMissing, text)}
        </Button>
      </div>
    </footer>}
    {confirmationValid && <ConfirmationDialog offer={confirming} lang={lang} promptCount={confirming.items.length}
      imagesPerPrompt={typeof batchSize === "number" && batchSize >= 1 ? batchSize : undefined}
      atlasUnknown={atlasUnknown} text={text} onConfirm={confirmGeneration} onCancel={cancelConfirmation} />}
    {dismissWarning && <Dialog open onOpenChange={(next) => { if (!next) setDismissWarning(false); }}>
      <DialogContent dir={lang === "ar" ? "rtl" : "ltr"} closeLabel={text("Close", "إغلاق")} className="max-w-md gap-3">
        <DialogTitle>{text("Dismiss unresolved requests?", "تجاهل الطلبات غير المحسومة؟")}</DialogTitle>
        <DialogDescription>{text(
          "The provider may already have charged for unresolved rows. They will stop being checked.",
          "قد يكون المزوّد خصم تكلفة الأوصاف غير المحسومة بالفعل. سيتوقف التحقق منها.",
        )}</DialogDescription>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => setDismissWarning(false)}>{text("Cancel", "إلغاء")}</Button>
          <Button type="button" onClick={() => {
            setDismissWarning(false);
            resetToDraft();
          }}>{text("Dismiss and start over", "اترك الطلبات وابدأ من جديد")}</Button>
        </div>
      </DialogContent>
    </Dialog>}
  </DialogContent>
  </>;
}

// Local settings state lives in ProviderStudio next to the descriptor; DraftFields stays presentational.

function generateLabel(
  totals: ReturnType<typeof quoteTotals>, atlasUnknown: boolean, textBlocked: boolean, consentMissing: boolean, text: Translate,
) {
  if (totals.kind === "ready") return text(`Generate · ${totals.total} credits`, `توليد · ${totals.total} رصيد`);
  if (atlasUnknown) return text("Generate · price unknown", "توليد · السعر غير معروف");
  if (totals.kind === "estimating") return text("Estimating…", "جارٍ تقدير التكلفة…");
  if (totals.kind === "unavailable") return text("Price unavailable", "السعر غير متاح");
  return !textBlocked && consentMissing
    ? text("Allow image transfer", "اسمح بنقل الصور")
    : text("Complete prompts", "أكمل الأوصاف");
}

function ConfirmationDialog({ offer, lang, promptCount, imagesPerPrompt, atlasUnknown, text, onConfirm, onCancel }: {
  offer: Offer; lang: string; promptCount: number; imagesPerPrompt?: number; atlasUnknown: boolean;
  text: Translate; onConfirm: () => void; onCancel: () => void;
}) {
  const cancelButton = useRef<HTMLButtonElement>(null);
  return <Dialog open onOpenChange={(next) => { if (!next) onCancel(); }}>
    <DialogContent dir={lang === "ar" ? "rtl" : "ltr"} closeLabel={text("Close", "إغلاق")} className="max-w-md gap-3"
      onOpenAutoFocus={(event) => { event.preventDefault(); cancelButton.current?.focus(); }}>
      <DialogTitle>{text("Confirm generation", "تأكيد التوليد")}</DialogTitle>
      <DialogDescription>{text(
        "One request is sent for every prompt as soon as you confirm.",
        "يُرسل طلب واحد لكل وصف بمجرد التأكيد.",
      )}</DialogDescription>
      <div className="space-y-1 text-sm">
        <p>{text(`${promptCount} prompt${promptCount === 1 ? "" : "s"}`, promptCount === 1 ? "وصف واحد" : `${promptCount} أوصاف`)}</p>
        {imagesPerPrompt !== undefined && <p>{text(
          `${imagesPerPrompt} image${imagesPerPrompt === 1 ? "" : "s"} per prompt`,
          imagesPerPrompt === 1 ? "صورة واحدة لكل وصف" : `${imagesPerPrompt} صور لكل وصف`,
        )}</p>}
        {offer.total !== null
          ? <p role="status">{text(`Total: ${offer.total} credits.`, `الإجمالي: ${offer.total} رصيد.`)}</p>
          : <p role="status">{text(
              "Atlas may charge for each prompt. The total is unknown.",
              "قد تُخصم تكلفة Atlas لكل وصف. الإجمالي غير معروف.",
            )}</p>}
      </div>
      {atlasUnknown && offer.total === null && <p className="text-sm text-muted-foreground">{text(
        `Atlas may charge for ${promptCount} prompts without reporting a price.`,
        `قد تُخصم Atlas تكلفة ${promptCount} أوصاف دون الإفصاح عن السعر.`,
      )}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" ref={cancelButton} onClick={onCancel}>{text("Cancel", "إلغاء")}</Button>
        <Button type="button" onClick={onConfirm}>
          {text("Confirm and generate", "أكّد وولّد الصور")}
        </Button>
      </div>
    </DialogContent>
  </Dialog>;
}

function savedReferences(product: Props["product"]) {
  const urls = [product.mainImage, ...product.gallery].flatMap((value) => {
    try {
      const url = new URL(value);
      return url.protocol === "https:" && !url.username && !url.password && !url.port && !url.search && !url.hash
        ? [url.href] : [];
    } catch {
      return [];
    }
  });
  return [...new Set(urls)];
}

function DraftFields({ idBase, rows, quoteStates, retryQuote, descriptor, provider, text, locked, unsupported,
  svgConflict, invalidVectorReferences, invalidVectorBatch, textBlocked, consentMissing, promptRef, rowRefs,
  addPrompt, removePrompt, editPrompt, settings, setSettingsRecord, folderId, setFolderId, roleId, setRole,
  selected, setSelected, transfer, setTransfer, transferKey, roles, role, references, chosen, invalidate }: {
  idBase: string; rows: DraftRow[]; quoteStates: Record<string, RowQuoteState>;
  retryQuote: (rowId: string) => void;
  descriptor: Model; provider: Provider; text: Translate; locked: boolean;
  unsupported: boolean; svgConflict: boolean; invalidVectorReferences: boolean; invalidVectorBatch: boolean;
  textBlocked: boolean; consentMissing: boolean;
  promptRef: MutableRefObject<HTMLTextAreaElement | null>; rowRefs: MutableRefObject<Map<string, HTMLTextAreaElement>>;
  addPrompt: () => void; removePrompt: (rowId: string) => void; editPrompt: (rowId: string, value: string) => void;
  settings: Record<string, unknown>; setSettingsRecord: (value: Record<string, unknown>) => void;
  folderId: unknown; setFolderId: (value: unknown) => void;
  roleId: string; setRole: (value: string) => void;
  selected: string[]; setSelected: (value: string[]) => void;
  transfer: string; setTransfer: (value: string) => void; transferKey: string;
  roles: ReferenceRole[]; role?: ReferenceRole; references: string[]; chosen: string[];
  invalidate: () => void;
}) {
  return <>
    {unsupported ? <p role="alert">{text(
      "This model requires unsupported reference media. Choose another model.", "يتطلب هذا النموذج وسائط مرجعية غير مدعومة. اختر نموذجًا آخر.",
    )}</p> : <fieldset disabled={locked} className="min-w-0 space-y-4">
      <div className="space-y-3">
        {rows.map((row, index) => {
          const state = quoteStates[row.rowId];
          const label = rows.length === 1 ? text("Prompt", "وصف الصورة") : text(`Prompt ${index + 1}`, `الوصف ${index + 1}`);
          return <div key={row.rowId} className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor={`${idBase}-prompt-${row.rowId}`} className="text-sm font-medium">{label}</label>
              {rows.length > 1 && <Button type="button" variant="ghost" size="icon" disabled={locked}
                className="h-7 w-7"
                aria-label={text(`Remove prompt ${index + 1}`, `احذف الوصف ${index + 1}`)}
                onClick={() => removePrompt(row.rowId)}>
                <X aria-hidden="true" className="h-4 w-4" />
              </Button>}
            </div>
            <Textarea id={`${idBase}-prompt-${row.rowId}`} dir="auto" maxLength={8000} value={row.text}
              ref={(element) => {
                if (element) {
                  rowRefs.current.set(row.rowId, element);
                  if (index === 0) promptRef.current = element;
                } else {
                  rowRefs.current.delete(row.rowId);
                  if (index === 0) promptRef.current = null;
                }
              }}
              onChange={(event) => editPrompt(row.rowId, event.currentTarget.value)} />
            {state?.phase === "ready" && state.quote && <>
              <p role="status" className="text-xs text-muted-foreground">{state.quote.credits === null
                ? text("Price unavailable for this prompt.", "السعر غير متاح لهذا الوصف.")
                : text(`${state.quote.credits} credits`, `${state.quote.credits} رصيد`)}</p>
              {state.quote.adjusted.length > 0 && <p className="break-words text-xs text-muted-foreground">
                {text("Provider-adjusted settings", "الإعدادات التي عدّلها المزوّد")} · {state.quote.adjusted.join(", ")}
              </p>}
            </>}
            {state?.phase === "error" && <p role="alert" className="flex flex-wrap items-center gap-x-2 text-sm text-destructive">
              {studioErrorText(state.errorCode ?? "provider_unavailable", text, "quote")}
              <Button type="button" variant="link" className="h-auto p-0 text-xs underline"
                onClick={() => retryQuote(row.rowId)}>{text("Retry", "أعد المحاولة")}</Button>
            </p>}
          </div>;
        })}
        <div className="flex items-center justify-between gap-2">
          <Button type="button" variant="outline" size="sm" disabled={locked || rows.length >= maxPrompts}
            onClick={addPrompt} className="gap-1.5">
            <Plus aria-hidden="true" className="h-4 w-4" />
            {text("Add prompt", "إضافة وصف")}
          </Button>
          <p className="text-xs text-muted-foreground">{text(
            `${rows.length} of ${maxPrompts} prompts. Each prompt is generated separately.`,
            `${rows.length} من ${maxPrompts} أوصاف. يولَّد كل وصف على حدة.`,
          )}</p>
        </div>
        {rows.length === 1 && roles.length === 0 && !requiredRole(roles) && !unsupported && <p className="text-sm text-muted-foreground">{text(
            "This model generates images from the prompt text only. It does not accept saved product images.",
            "يولّد هذا النموذج الصور من نص الوصف فقط، ولا يقبل صور المنتج المحفوظة.",
          )}</p>}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {descriptor.folderField && <HiggsfieldSetting field={descriptor.folderField}
          value={folderId === undefined ? settingDefault(descriptor.folderField) : folderId}
          onChange={(value) => { setFolderId(value); invalidate(); }} />}
        {descriptor.fields.map((field) => <HiggsfieldSetting key={field.name} field={field}
          value={settings[field.name] === undefined ? settingDefault(field) : settings[field.name]}
          onChange={(value) => {
            setSettingsRecord({ ...settings, [field.name]: value });
            invalidate();
          }} />)}
      </div>
      {roles.length > 0 && <>
        <label className="grid gap-1 text-sm font-medium">
          {text("Reference role", "دور الصور المرجعية")}
          <select className={selectClass} value={roleId} onChange={(event) => {
            setRole(event.currentTarget.value);
            setSelected([]);
            setTransfer("");
            invalidate();
          }}>
            <option value="">{requiredRole(roles) ? text("Choose a role", "اختر دورًا") : text("No references", "بدون صور مرجعية")}</option>
            {roles.map(({ role }) => <option key={role} value={role}>{{
              image: text("Image", "صورة"), start_image: text("Start image", "صورة البداية"), end_image: text("End image", "صورة النهاية"),
            }[role]}</option>)}
          </select>
        </label>
        <p className="text-sm text-muted-foreground">{text(
          "Generated images may not preserve reference details exactly. Review results before use.",
          "قد لا تحافظ الصور المولّدة على تفاصيل الصور المرجعية بدقة. راجع النتائج قبل الاستخدام.",
        )}</p>
        {role && <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{text("Saved product images", "صور المنتج المحفوظة")}</legend>
          <p className="text-sm text-muted-foreground">{text(
            `Selected ${chosen.length}. Choose ${Math.max(1, role.min)}–${role.max} saved images.`,
            `المحدد ${chosen.length}. اختر من ${Math.max(1, role.min)} إلى ${role.max} من الصور المحفوظة.`,
          )}</p>
          {!references.length && <p>{text("No eligible saved images.", "مفيش صور محفوظة مؤهلة.")}</p>}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {references.map((url, index) => <label key={url} className="flex min-w-0 flex-col gap-2 rounded-md border p-2 text-sm">
              <img src={url} referrerPolicy="no-referrer" alt="" loading="lazy" className="aspect-square w-full object-contain" />
              <span className="flex items-start gap-2">
                <input type="checkbox" checked={chosen.includes(url)} disabled={!chosen.includes(url) && chosen.length >= role.max}
                  onChange={(event) => {
                    const checked = event.currentTarget.checked;
                    setSelected(checked ? [...selected, url] : selected.filter((entry) => entry !== url));
                    setTransfer("");
                    invalidate();
                  }} />
                {text(`Saved image ${index + 1}`, `الصورة المحفوظة ${index + 1}`)}
              </span>
            </label>)}
          </div>
        </fieldset>}
      </>}
      {svgConflict && <p role="alert">{text("SVG output is unavailable with reference images.", "صيغة SVG غير متاحة مع الصور المرجعية.")}</p>}
      {invalidVectorReferences && <p role="alert">{text("Vectorizing requires exactly one reference image.", "يتطلب التحويل إلى صورة متجهة صورة مرجعية واحدة بالضبط.")}</p>}
      {invalidVectorBatch && <p role="alert">{text("For vectorizing, set the batch size to 1.", "اضبط حجم الدفعة على 1 للتحويل إلى صورة متجهة.")}</p>}
      {chosen.length > 0 && <label className="flex items-start gap-2 rounded-md border bg-muted/30 p-3 text-sm">
        <input type="checkbox" checked={transfer === transferKey}
          onChange={(event) => {
            setTransfer(event.currentTarget.checked ? transferKey : "");
            invalidate();
          }} />
        {text(
          `Quoting and generating may transfer the ${chosen.length} selected saved images to ${providerNames[provider]}. I agree to this transfer.`,
          `قد ينقل تسعير التكلفة والتوليد الصور المحفوظة المحددة (${chosen.length}) إلى ${providerNames[provider]}. أوافق على النقل.`,
        )}
      </label>}
      {consentMissing && !textBlocked && <p role="status" className="text-sm text-muted-foreground">{text(
        "Allow the image transfer to price and generate these prompts.",
        "اسمح بنقل الصور لتسعير هذه الأوصاف وتوليدها.",
      )}</p>}
    </fieldset>}
  </>;
}

function requiredRole(roles: ReferenceRole[]) {
  return roles.some((role) => role.required);
}

function studioErrorText(error: string, text: Translate, phase: "quote" | "generation") {
  switch (error) {
    case "invalid_reference": return text("The selected images are no longer eligible. Check the saved product images.", "الصور المحددة غير مؤهلة الآن. راجع صور المنتج المحفوظة.");
    case "quote_expired": return text("The estimate expired. Request a new estimate.", "انتهت صلاحية التقدير. اطلب تقديرًا جديدًا.");
    case "quote_changed": return text("The estimate changed. Request a new estimate.", "تغيّر التقدير. اطلب تقديرًا جديدًا.");
    case "invalid_settings": return text("Check the required settings and allowed values.", "راجع الإعدادات المطلوبة والقيم المسموح بها.");
    case "svg_output_with_reference": return text("SVG output is unavailable with reference images.", "صيغة SVG غير متاحة مع الصور المرجعية.");
    default: return phase === "generation"
      ? text("Generation was refused. Request a fresh estimate.", "رُفض التوليد. اطلب تقديرًا جديدًا.")
      : text("The provider could not estimate this request. Try again.", "تعذّر على المزوّد تقدير تكلفة الطلب. حاول مرة أخرى.");
  }
}

function RunFooter({ run, submitting, text, rowStatuses, failedInMemory, onReset, onResetWarned, onRetryFailed }: {
  run: Run; submitting: boolean; text: Translate; rowStatuses: Record<string, string>;
  failedInMemory: number; onReset: () => void; onResetWarned: () => void; onRetryFailed: () => void;
}) {
  // The persisted state reflects the envelope, while polling can independently recover any row.
  const statuses = run.rows.map((row) => row.state === "refused" ? "failed" : rowStatuses[row.quoteId]);
  const done = statuses.filter((status) => status === "failed" || status === "succeeded").length;
  const failedCount = statuses.filter((status) => status === "failed").length;
  const hasUncertain = statuses.includes("unknown");
  const settled = !submitting && statuses.every((status) => ["failed", "succeeded", "unknown"].includes(status));
  const footerClass = "flex flex-wrap items-center justify-between gap-2 border-t bg-background pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]";
  return <footer className={footerClass}>
    <p role="status">{text(`${done} of ${run.rows.length} complete`, `اكتمل ${done} من ${run.rows.length}`)}</p>
    <div className="flex flex-wrap items-center justify-end gap-2">
      {settled && !hasUncertain && failedInMemory > 0 && <Button type="button" variant="outline"
        onClick={onRetryFailed}>{text("New draft with failed prompts", "مسودة جديدة بالأوصاف الفاشلة")}</Button>}
      {settled && <Button type="button" variant="outline"
        onClick={hasUncertain ? onResetWarned : onReset}>
        {hasUncertain ? text("Dismiss results and start over", "اترك النتائج وابدأ من جديد") : text("Start a new request", "ابدأ طلبًا جديدًا")}
      </Button>}
    </div>
    {failedCount > 0 && <p className="sr-only" aria-live="polite">{text(
      `${failedCount} prompt${failedCount === 1 ? "" : "s"} failed.`,
      failedCount === 1 ? "فشل وصف واحد." : `فشل ${failedCount} أوصاف.`,
    )}</p>}
  </footer>;
}

function RunResults({ run, submitting, open, userId, productId, request, download, upload, onSelect, text, lang,
  importedByJob, dismissedByJob, markImported, onReject, onRowStatus }: {
    run: Run; submitting: boolean; open: boolean; userId: string; productId: string;
    request: Request; download: (id: string, index: number) => Promise<File>;
    upload: (file: File) => Promise<string>; onSelect: (asset: string) => void;
    text: Translate; lang: string;
    importedByJob: Record<string, number[]>; dismissedByJob: Record<string, number[]>;
    markImported: (jobKey: string, index: number) => void;
    onReject: (jobKey: string, index: number) => void;
    onRowStatus: (quoteId: string, status: string | undefined) => void;
  }) {
  return <section className="space-y-3" aria-label={text("Generation results", "نتائج التوليد")}>
    {run.storageUnavailable && <p role="alert">{text(
      "Keep this page open. This browser could not save the job IDs for recovery after reload.",
      "اترك الصفحة مفتوحة. تعذّر حفظ معرّفات الطلبات لاستعادتها بعد إعادة التحميل.",
    )}</p>}
    {run.rows.map((row, index) => <BatchRow key={row.rowId} row={row} number={index + 1}
      awaiting={submitting} open={open} userId={userId} productId={productId}
      request={request} download={download} upload={upload} onSelect={onSelect}
      text={text} lang={lang}
      imported={importedByJob[row.jobId ?? row.quoteId] ?? []}
      dismissed={dismissedByJob[row.jobId ?? row.quoteId] ?? []}
      markImported={markImported} onReject={onReject} onRowStatus={onRowStatus} />)}
  </section>;
}

function BatchRow({ row, number, awaiting, open, userId, productId, request, download, upload, onSelect, text, lang,
  imported, dismissed, markImported, onReject, onRowStatus }: {
    row: RunRow; number: number; awaiting: boolean; open: boolean; userId: string; productId: string;
    request: Request; download: (id: string, index: number) => Promise<File>;
    upload: (file: File) => Promise<string>; onSelect: (asset: string) => void;
    text: Translate; lang: string;
    imported: number[]; dismissed: number[];
    markImported: (jobKey: string, index: number) => void;
    onReject: (jobKey: string, index: number) => void;
    onRowStatus: (quoteId: string, status: string | undefined) => void;
  }) {
  const jobKey = row.jobId ?? row.quoteId;
  const label = text(`Prompt ${number}`, `الوصف ${number}`);
  if (row.state === "refused") {
    return <section className="space-y-1 rounded-md border p-3" aria-label={text(`Prompt ${number} result`, `نتيجة الوصف ${number}`)}>
      <p className="text-sm font-medium" dir="auto">{label}</p>
      {row.text && <p className="truncate text-xs text-muted-foreground" dir="auto">{row.text}</p>}
      <p role="alert" className="text-sm text-destructive">{studioErrorText(row.code ?? "generation_refused", text, "generation")}</p>
    </section>;
  }
  return <BatchJobRow jobKey={jobKey} row={row} label={label} number={number} awaiting={awaiting} open={open}
    userId={userId} productId={productId} request={request} download={download} upload={upload} onSelect={onSelect}
    text={text} lang={lang} imported={imported} dismissed={dismissed}
    markImported={markImported} onReject={onReject} onRowStatus={onRowStatus} />;
}

function BatchJobRow({ jobKey, row, label, number, awaiting, open, userId, productId, request, download, upload, onSelect,
  text, lang, imported, dismissed, markImported, onReject, onRowStatus }: {
    jobKey: string; row: RunRow; label: string; number: number; awaiting: boolean; open: boolean;
    userId: string; productId: string; request: Request; download: (id: string, index: number) => Promise<File>;
    upload: (file: File) => Promise<string>; onSelect: (asset: string) => void;
    text: Translate; lang: string;
    imported: number[]; dismissed: number[];
    markImported: (jobKey: string, index: number) => void;
    onReject: (jobKey: string, index: number) => void;
    onRowStatus: (quoteId: string, status: string | undefined) => void;
  }) {
  // While the envelope is in flight, per-row status reads wait for the delay; job_not_found before
  // the reply lands is pending, never an error.
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (!awaiting) {
      setWaited(false);
      return;
    }
    const delay = Math.max(0, row.startedAt + statusReadDelayMs - Date.now());
    const timer = window.setTimeout(() => setWaited(true), delay);
    return () => window.clearTimeout(timer);
  }, [awaiting, row.startedAt]);
  const state = useHiggsfieldJob({
    userId, productId, open: open && (!awaiting || waited), onSelect,
    options: {
      namespace: `curemed-product-image-run-${row.rowId}`, request, download, upload,
      initialJobId: jobKey, receipt: row.receipt, awaitingBatch: awaiting,
    },
  });
  const { job, attach, asset, importResult } = state;
  const status = job.data?.status;
  const terminal = status === "failed" || status === "succeeded";
  const unavailable = !awaiting && unavailableJobs.has(job.error?.message ?? "");
  const reported = !terminal && (unavailable || (!status && job.isError)) ? "unknown" : status;
  useEffect(() => { onRowStatus(row.quoteId, reported); }, [row.quoteId, reported, onRowStatus]);

  const grid = useRef<HTMLDivElement>(null);
  const [focusTarget, setFocusTarget] = useState<number>();
  useEffect(() => {
    if (focusTarget === undefined) return;
    const button = grid.current?.querySelector<HTMLElement>(`[data-result-index="${focusTarget}"] [data-tile-eye]`);
    setFocusTarget(undefined);
    button?.focus();
  }, [focusTarget]);

  if (!open) return null;
  const succeeded = status === "succeeded";
  const outputs = succeeded ? job.data?.outputs ?? [] : [];
  const uncertain = !terminal && (status === "unknown" || (!awaiting && (unavailable ||
    (!status && (row.state === "uncertain" || job.isError)))));
  const active = !awaiting && !job.isError && (status === "submitting" || status === "running");
  const visible = outputs.map((url, index) => ({ url, index })).filter(({ index }) => !dismissed.includes(index));

  function reject(index: number) {
    if (attach.isPending || job.isFetching || imported.includes(index) || dismissed.includes(index)) return;
    const remaining = visible.filter(({ index: candidate }) => candidate !== index && !imported.includes(candidate));
    const next = (remaining.find(({ index: candidate }) => candidate > index) ?? remaining[remaining.length - 1])?.index;
    onReject(jobKey, index);
    if (next !== undefined) setFocusTarget(next);
  }

  const statusText = awaiting && !status ? text("Submitting your request…", "جارٍ إرسال طلبك…")
    : uncertain ? text(
        "Submission could not be verified. The provider may already have charged for this request.",
        "تعذّر التحقق من الطلب. قد يكون المزوّد خصم تكلفته بالفعل.",
      )
      : succeeded && outputs.length > 0 && !visible.length ? text(
          "All images from this prompt were rejected.", "تم رفض كل صور هذا الوصف.",
        )
      : succeeded ? text("Choose images to add to the gallery draft.", "اختر الصور لإضافتها إلى مسودة المعرض.")
        : status === "failed" ? text("Generation failed.", "فشل التوليد.")
          : status === "running" ? text("Generating your images…", "جارٍ توليد صورك…")
            : status === "submitting" ? text("Submitting your request…", "جارٍ إرسال طلبك…")
              : text("Checking generation status…", "جارٍ التحقق من حالة التوليد…");

  return <section className="space-y-2 rounded-md border p-3" aria-label={text(`Prompt ${number} result`, `نتيجة الوصف ${number}`)}>
    <div className="space-y-0.5">
      <p className="text-sm font-medium">{label}</p>
      {row.text && <p className="truncate text-xs text-muted-foreground" dir="auto">{row.text}</p>}
    </div>
    <p role="status">{statusText}</p>
    {((awaiting && !terminal) || active) && <JobProgress startedAt={row.startedAt} text={text}
      label={text(`Prompt ${number} progress`, `تقدّم الوصف ${number}`)} />}
    {!terminal && job.isError && !unavailable && !awaiting && <p role="alert">{text("Could not check this job.", "تعذّر التحقق من هذا الطلب.")}</p>}
    {!terminal && (job.isError || uncertain) && !awaiting && <Button type="button" variant="outline" disabled={job.isFetching}
      onClick={() => void job.refetch()}>{text("Check job status", "تحقّق من حالة الطلب")}</Button>}
    {succeeded && visible.length > 0 && <div ref={grid} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {visible.map(({ url, index }) => <ResultTile key={index} url={url} index={index} text={text} lang={lang}
        imported={imported.includes(index)} importPending={attach.isPending}
        dismissDisabled={attach.isPending || job.isFetching}
        onImport={async () => { if (await importResult(index)) markImported(jobKey, index); }}
        onReject={() => reject(index)} />)}
    </div>}
    {attach.isError && <p role="alert">{text("Image import failed. Try adding this result again.", "تعذّر استيراد الصورة. حاول إضافتها مرة أخرى.")}</p>}
    {asset && <p role="status">{text("Image added to the gallery draft. Save the product to publish the change.", "أُضيفت الصورة إلى مسودة المعرض. احفظ المنتج لتطبيق التغيير.")}</p>}
  </section>;
}

function JobResults({ state, text, lang, imported, dismissed, startedAt, markImported, onReject, resetJob }: {
  state: ReturnType<typeof useHiggsfieldJob>; text: Translate; lang: string; imported: number[]; dismissed: number[];
  startedAt?: number; markImported: (index: number) => void; onReject: (index: number) => void; resetJob: () => void;
}) {
  const { job, generation, attach, asset, importResult } = state;
  const grid = useRef<HTMLDivElement>(null);
  const [focusTarget, setFocusTarget] = useState<number>();
  const status = job.data?.status;

  const unavailable = unavailableJobs.has(job.error?.message ?? "");
  const uncertain = status === "unknown" || unavailable || (!status && generation.isError);
  const canReset = status === "failed" || status === "succeeded" || status === "unknown" || unavailable;
  const active = !job.isError &&
    (generation.isPending || status === "submitting" || status === "running" || (!status && !generation.isError));
  const dismissDisabled = attach.isPending || generation.isPending || job.isFetching;
  const visible = (status === "succeeded" ? job.data?.outputs ?? [] : [])
    .map((url, index) => ({ url, index }))
    .filter(({ index }) => !dismissed.includes(index));

  // Move focus to the neighbouring tile once it is in the DOM. Resetting the target afterwards lets a
  // later rejection that resolves to the same tile re-run this effect instead of being swallowed.
  useEffect(() => {
    if (focusTarget === undefined) return;
    const button = grid.current?.querySelector<HTMLElement>(`[data-result-index="${focusTarget}"] [data-tile-eye]`);
    setFocusTarget(undefined);
    button?.focus();
  }, [focusTarget]);
  const statusText = uncertain ? text(
    "Submission could not be verified. The provider may already have charged for this request.",
    "تعذّر التحقق من الطلب. قد يكون المزوّد خصم تكلفته بالفعل.",
  ) : status === "succeeded" ? text("Choose images to add to the gallery draft.", "اختر الصور لإضافتها إلى مسودة المعرض.")
    : status === "failed" ? text("Generation failed.", "فشل التوليد.")
      : status === "running" ? text("Generating your images…", "جارٍ توليد صورك…")
        : generation.isPending || status === "submitting"
          ? text("Submitting your request…", "جارٍ إرسال طلبك…")
          : text("Checking generation status…", "جارٍ التحقق من حالة التوليد…");

  function reject(index: number) {
    const remaining = visible.filter(({ index: candidate }) => candidate !== index && !imported.includes(candidate));
    const next = (remaining.find(({ index: candidate }) => candidate > index) ?? remaining[remaining.length - 1])?.index;
    onReject(index);
    if (next !== undefined) setFocusTarget(next);
  }

  return <section className="space-y-3 border-t pt-3" aria-label={text("Generation results", "نتائج التوليد")}>
    <p role="status">{statusText}</p>
    {active && <JobProgress startedAt={startedAt} text={text} />}
    {job.isError && !unavailable && <p role="alert">{text("Could not check this job.", "تعذّر التحقق من هذا الطلب.")}</p>}
    {(job.isError || uncertain) && <Button type="button" variant="outline" disabled={job.isFetching || generation.isPending}
      onClick={() => void job.refetch()}>{text("Check job status", "تحقّق من حالة الطلب")}</Button>}
    {status === "succeeded" && <div ref={grid} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {visible.map(({ url, index }) => <ResultTile key={index} url={url} index={index} text={text} lang={lang}
        imported={imported.includes(index)} importPending={attach.isPending} dismissDisabled={dismissDisabled}
        onImport={async () => { if (await importResult(index)) markImported(index); }}
        onReject={() => reject(index)} />)}
    </div>}
    {attach.isError && <p role="alert">{text("Image import failed. Try adding this result again.", "تعذّر استيراد الصورة. حاول إضافتها مرة أخرى.")}</p>}
    {asset && <p role="status">{text("Image added to the gallery draft. Save the product to publish the change.", "أُضيفت الصورة إلى مسودة المعرض. احفظ المنتج لتطبيق التغيير.")}</p>}
    {canReset && <Button type="button" variant="outline" disabled={attach.isPending || generation.isPending || job.isFetching}
      onClick={resetJob}>{uncertain ? text("Dismiss job and start over", "اترك الطلب وابدأ من جديد") : text("Start a new request", "ابدأ طلبًا جديدًا")}</Button>}
  </section>;
}

function ResultTile({ url, index, text, lang, imported, importPending, dismissDisabled, onImport, onReject }: {
  url: string; index: number; text: Translate; lang: string; imported: boolean; importPending: boolean;
  dismissDisabled: boolean; onImport: () => void; onReject: () => void;
}) {
  const [preview, setPreview] = useState(false);
  const [failed, setFailed] = useState(false);
  const eye = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const name = text(`Generated image ${index + 1}`, `الصورة المولّدة ${index + 1}`);
  // Every preview transition goes through here so a load failure never sticks across a reopen.
  function setPreviewOpen(next: boolean) {
    setPreview(next);
    setFailed(false);
  }
  return <div data-result-index={index} className="relative min-w-0 space-y-2 rounded-md border p-2">
    {!imported && <Button type="button" variant="outline" size="icon" disabled={dismissDisabled} onClick={onReject}
      className="absolute end-2 top-2 z-10 h-7 w-7 rounded-full bg-background/90"
      aria-label={text(`Reject image ${index + 1}`, `رفض الصورة ${index + 1}`)}>
      <X aria-hidden="true" className="h-4 w-4" />
    </Button>}
    <div className="relative">
      <img src={url} referrerPolicy="no-referrer" alt={name} loading="lazy" className="max-h-64 w-full rounded object-contain" />
      <Button ref={eye} type="button" variant="outline" size="sm" data-tile-eye onClick={() => setPreviewOpen(true)}
        className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-background/90"
        aria-label={text(`Preview image ${index + 1}`, `معاينة الصورة ${index + 1}`)}>
        <Eye aria-hidden="true" className="h-4 w-4" />
      </Button>
    </div>
    <Dialog open={preview} onOpenChange={setPreviewOpen}>
      <DialogContent dir={lang === "ar" ? "rtl" : "ltr"} closeLabel={text("Close", "إغلاق")}
        className="max-h-[90dvh] w-[calc(100%_-_1.5rem)] max-w-2xl overflow-y-auto"
        onOpenAutoFocus={(event) => { event.preventDefault(); closeButton.current?.focus(); }}
        onCloseAutoFocus={(event) => { event.preventDefault(); eye.current?.focus(); }}>
        <div className="space-y-1.5 pe-10 ps-10">
          <DialogTitle>{name}</DialogTitle>
          <DialogDescription>{text("Full-size preview of this generated image.", "معاينة كاملة لهذه الصورة المولّدة.")}</DialogDescription>
        </div>
        {failed ? <p role="alert">{text("The image could not be loaded.", "تعذّر تحميل الصورة.")}</p>
          : <img src={url} referrerPolicy="no-referrer" alt={name} className="max-h-[75dvh] w-full object-contain"
            onError={() => setFailed(true)} onLoad={() => setFailed(false)} />}
        <div className="flex justify-end">
          <Button ref={closeButton} type="button" variant="outline" onClick={() => setPreviewOpen(false)}>
            {text("Close preview", "إغلاق المعاينة")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
    <Button type="button" variant="outline" disabled={imported || importPending} onClick={onImport}>
      {imported ? text("Added to gallery", "أُضيفت إلى المعرض")
        : text(`Add image ${index + 1} to gallery`, `أضف الصورة ${index + 1} إلى المعرض`)}
    </Button>
  </div>;
}

function JobProgress({ startedAt, text, label }: { startedAt?: number; text: Translate; label?: string }) {
  const [resumedAt] = useState(() => Date.now());
  const start = startedAt ?? resumedAt;
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const tick = () => setSeconds(Math.max(0, Math.floor((Date.now() - start) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [start]);
  const progressLabel = label ?? text("Generation progress", "تقدّم التوليد");
  const elapsed = startedAt === undefined
    ? text(`Time since resuming: ${seconds}s.`, `الوقت منذ الاستئناف: ${seconds} ثانية.`)
    : text(`Elapsed: ${seconds}s.`, `الوقت المنقضي: ${seconds} ثانية.`);
  return <div className="space-y-1">
    <div role="progressbar" aria-label={progressLabel}
      className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
      <div className="h-full w-1/3 animate-pulse rounded-full bg-primary motion-reduce:animate-none motion-reduce:w-full" />
    </div>
    <p className="text-sm text-muted-foreground">{elapsed}</p>
  </div>;
}
