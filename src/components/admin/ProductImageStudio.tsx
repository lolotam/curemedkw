import { useEffect, useId, useRef, useState, type FocusEvent as ReactFocusEvent, type FormEvent, type RefObject } from "react";
import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Eye, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { readHiggsfieldJob, useHiggsfieldJob } from "@/hooks/useHiggsfieldJob";
import { useAuth } from "@/lib/auth";
import { useSiteSetting, type Product } from "@/lib/db";
import {
  isQuotableModelId, settingDefault, svgRejectsReferences, validatedFolderId,
  type Action, type HiggsfieldConnectionState, type Model, type ModelPage, type Quote, type QuoteInput, type ReferenceRole,
} from "@/lib/higgsfieldLanding";
import { useI18n } from "@/lib/i18n";
import { parseProductImageDefault, productImageDefaultKey, type ProductImageProvider as Provider } from "@/lib/productImageDefault";
import { downloadProductImage, productImages } from "@/lib/productImages";
import { validatedSettings } from "../../../supabase/functions/curemed-higgsfield/schema";
import { HiggsfieldSetting } from "./HiggsfieldSetting";

type Request = <T>(body: Action) => Promise<T>;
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

export function ProductImageStudio(props: Props) {
  const { user } = useAuth();
  const { lang } = useI18n();
  const text: Translate = (en, ar) => lang === "ar" ? ar : en;
  if (!user || !props.product.id) return null;
  return <Studio key={JSON.stringify([user.id, props.product.id])} {...props} userId={user.id} lang={lang} text={text} />;
}

function Studio({ product, userId, lang, text, ...importProps }: Props & { userId: string; lang: string; text: Translate }) {
  const setting = useSiteSetting<unknown>(productImageDefaultKey, "");
  const [providerOverride, setProvider] = useState<Provider>(() =>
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
  const [selectedModel, setModel] = useState<string>();
  const request: Request = (body) => productImages(provider, body);
  const jobState = useHiggsfieldJob({
    userId, productId: product.id, open, onSelect: onImport,
    options: { namespace: namespace(provider), request, upload, download: (id, index) => downloadProductImage(provider, id, index) },
  });
  const { jobId, generation, attach, reset, submit } = jobState;
  const [importedByJob, setImportedByJob] = useState<Record<string, number[]>>({});
  const [dismissedByJob, setDismissedByJob] = useState<Record<string, number[]>>({});
  const [pendingPromptFocus, setPendingPromptFocus] = useState(false);
  const [startedAt, setStartedAt] = useState<number>();
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const dismissedMirror = useRef<Record<string, number[]>>({});
  const imported = jobId ? importedByJob[jobId] ?? [] : [];
  const connection = useQuery({
    queryKey: ["product-image-studio", userId, provider, "connection"],
    queryFn: () => request<Pick<HiggsfieldConnectionState, "connected" | "connectionId">>({ action: "connection" }),
    enabled: open && !jobId, retry: false,
  });
  const ready = connection.isSuccess && connection.data.connected;
  const key = ["product-image-studio", userId, provider, connection.data?.connectionId];
  const models = useInfiniteQuery({
    queryKey: [...key, "models"],
    queryFn: ({ pageParam }) => request<ModelPage>({ action: "models", after: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last, _pages, _param, seen) => last.next && !seen.includes(last.next) ? last.next : undefined,
    enabled: open && ready && !jobId, retry: false,
  });
  const catalog = [...new Map(models.data?.pages.flatMap(({ items }) =>
    items.filter(({ id }) => isQuotableModelId(id)).map((item) => [item.id, item]))).values()];
  const intendedId = selectedModel ?? preferredId;
  const modelId = catalog.some(({ id }) => id === intendedId) ? intendedId : "";
  const findingDefault = open && ready && !jobId && selectedModel === undefined && isQuotableModelId(preferredId)
    && !modelId && models.hasNextPage && !models.isError;
  const { fetchNextPage, isFetching: fetchingModels } = models;
  useEffect(() => {
    if (findingDefault && !fetchingModels) void fetchNextPage();
  }, [findingDefault, fetchingModels, fetchNextPage]);

  const model = useQuery({
    queryKey: [...key, "model", modelId],
    queryFn: () => request<Model>({ action: "model", model: modelId }),
    enabled: open && ready && !!modelId && !jobId, retry: false,
  });
  const locked = !!jobId || generation.isPending || attach.isPending;

  // Feature 2: rejecting the last available output returns to a clean form in the same open dialog.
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
    clearJob();
    setPendingPromptFocus(true);
  }

  function clearJob() {
    reset();
    setImportedByJob({});
    dismissedMirror.current = {};
    setDismissedByJob({});
    setStartedAt(undefined);
  }

  // The clean form takes focus only once it is mounted and fully enabled, and only if the user has not
  // focused another control while waiting (focus on the dialog container itself is programmatic).
  useEffect(() => {
    if (!pendingPromptFocus || !open || jobId || locked || model.isFetching || connection.isFetching) return;
    const prompt = promptRef.current;
    if (!prompt || prompt.disabled) return;
    setPendingPromptFocus(false);
    prompt.focus();
  }, [pendingPromptFocus, open, jobId, locked, model.isFetching, connection.isFetching, modelId, model.data?.id]);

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
    if (!pendingPromptFocus || !open || jobId) return;
    const modelUnavailable = models.isSuccess && !findingDefault && !modelId && !models.hasNextPage;
    const unsupported = model.isSuccess && !promptRef.current;
    if ((!ready && !connection.isPending) || connection.isError || models.isError || model.isError ||
        modelUnavailable || unsupported) {
      setPendingPromptFocus(false);
    }
  }, [pendingPromptFocus, open, jobId, ready, connection.isPending, connection.isError, models.isError,
    model.isError, model.isSuccess, modelId, findingDefault, models.hasNextPage, models.isSuccess]);

  // Feature 6: reopening a recovered job has no submission timestamp; time since resuming is shown instead.
  useEffect(() => {
    if (open) return;
    setStartedAt(undefined);
    setPendingPromptFocus(false);
  }, [open]);

  return <DialogContent dir={lang === "ar" ? "rtl" : "ltr"} closeLabel={text("Close", "إغلاق")}
    className="max-h-[90dvh] w-[calc(100%_-_1.5rem)] max-w-3xl overflow-y-auto p-4 sm:p-6"
    onFocusCapture={handleDialogFocusCapture}>
    <div className="space-y-2 pe-8">
      <DialogTitle>{text("Product image studio", "استوديو صور المنتج")}</DialogTitle>
      <DialogDescription>{text(
        "Generate images for this saved product. Add chosen results to the gallery draft, then save the product.",
        "ولّد صورًا لهذا المنتج المحفوظ، وأضف النتائج المختارة إلى مسودة المعرض، ثم احفظ المنتج.",
      )}</DialogDescription>
    </div>
    {defaultError && !jobId && <p role="alert">{text(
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
        {model.data?.id === modelId && !model.isError && <QuoteForm
          key={JSON.stringify([connection.data?.connectionId, model.data, savedReferences(product)])}
          model={model.data} product={product} provider={provider} request={request} text={text} locked={locked || model.isFetching || connection.isFetching}
          clearGenerationError={generation.reset} promptRef={promptRef}
          generate={(quote) => {
            selectProvider(provider);
            setStartedAt(Date.now());
            void submit(quote);
          }} />}
      </>}
      {generation.error && <p role="alert">{studioErrorText(generation.error.message, text, "generation")}</p>}
    </>}
    {jobId && <JobResults state={jobState} text={text} lang={lang} imported={imported}
      dismissed={dismissedByJob[jobId] ?? []} startedAt={startedAt}
      markImported={(index) => setImportedByJob((previous) => {
        const list = previous[jobId] ?? [];
        return list.includes(index) ? previous : { ...previous, [jobId]: [...list, index] };
      })}
      onReject={rejectOutput} resetJob={clearJob} />}
  </DialogContent>;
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

function QuoteForm({ model, product, provider, request, text, locked, clearGenerationError, promptRef, generate }: {
  model: Model; product: Props["product"]; provider: Provider; request: Request;
  text: Translate; locked: boolean; clearGenerationError: () => void; promptRef: RefObject<HTMLTextAreaElement>;
  generate: (quote: Quote) => void;
}) {
  const id = useId();
  const [prompt, setPrompt] = useState("");
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const [folderId, setFolderId] = useState<unknown>();
  const [roleId, setRole] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [transfer, setTransfer] = useState("");
  const [approval, setApproval] = useState("");
  const [inputError, setInputError] = useState<"invalid_settings" | "quote_expired">();
  const estimating = useRef(false);
  const references = savedReferences(product);
  const chosen = references.filter((url) => selected.includes(url));
  const required = model.referenceRoles.some((entry) => entry.required);
  // A role without verified bounds cannot accept studio references.
  const roles: ReferenceRole[] = model.referenceRoles.filter(({ role, required: mandatory, min, max }) =>
    knownReferenceRoles.includes(role) && (!required || mandatory) &&
    Number.isInteger(min) && Number.isInteger(max) && min >= 0 && max >= Math.max(1, min));
  const role = roles.find((entry) => entry.role === roleId);
  const transferKey = JSON.stringify([role?.role, chosen]);
  function settingValue(name: string) {
    const field = model.fields.find((entry) => entry.name === name);
    return settings[name] === undefined && field ? settingDefault(field) : settings[name];
  }
  const svgConflict = chosen.length > 0 && settingValue("output_format") === "svg" && svgRejectsReferences(model);
  const vectorizing = provider === "higgsfield" && model.id === "ideogram_vector" && settingValue("operation") === "vectorize";
  const invalidVectorReferences = vectorizing && chosen.length !== 1;
  const batchSize = settingValue("batch_size");
  const invalidVectorBatch = vectorizing && batchSize !== undefined && batchSize !== 1;
  const validReferences = role ? chosen.length >= Math.max(1, role.min) && chosen.length <= role.max : !required;
  const estimate = useMutation({
    mutationFn: ({ body }: { body: QuoteInput; transferKey: string }) =>
      request<Quote>({ action: "quote", ...body }),
    retry: false,
  });
  const quote = estimate.variables?.transferKey === transferKey ? estimate.data : undefined;
  const busy = locked || estimate.isPending;
  const unsupported = model.unsupportedReference || (required && !roles.length);

  function invalidate() {
    setApproval("");
    setInputError(undefined);
    estimate.reset();
    clearGenerationError();
  }

  async function requestEstimate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (busy || estimating.current || unsupported || !prompt.trim() || !validReferences || svgConflict ||
        invalidVectorReferences || invalidVectorBatch ||
        (chosen.length > 0 && transfer !== transferKey) || !event.currentTarget.reportValidity()) return;
    invalidate();
    let body: QuoteInput;
    try {
      const values = Object.fromEntries(model.fields.flatMap((field) => {
        const value = settings[field.name];
        if (value === undefined) return [];
        const array = field.type === "string_array" || field.type === "object_array";
        return [[field.name, array && typeof value === "string" ? JSON.parse(value) : value]];
      }));
      const folder = validatedFolderId(model.folderField, folderId);
      body = {
        model: model.id, prompt: prompt.trim(), settings: validatedSettings(model.fields, values),
        ...(folder !== undefined ? { folderId: folder } : {}),
        ...(provider === "atlascloud" || chosen.length > 0 ? { productId: product.id } : {}),
        ...(role && chosen.length ? { role: role.role, references: chosen } : {}),
      };
    } catch {
      setInputError("invalid_settings");
      return;
    }
    estimating.current = true;
    try {
      await estimate.mutateAsync({ body, transferKey });
    } catch {
      // The mutation reports the error below the form.
    } finally {
      estimating.current = false;
    }
  }

  function confirmGeneration() {
    if (!quote || approval !== quote.id || busy || estimating.current) return;
    const expiresAt = Date.parse(quote.expiresAt);
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
      invalidate();
      setInputError("quote_expired");
      return;
    }
    invalidate();
    generate(quote);
  }

  const quoteError = inputError ?? estimate.error?.message;

  return <form className="min-w-0 space-y-4" onSubmit={(event) => void requestEstimate(event)}>
    {unsupported ? <p role="alert">{text(
      "This model requires unsupported reference media. Choose another model.", "يتطلب هذا النموذج وسائط مرجعية غير مدعومة. اختر نموذجًا آخر.",
    )}</p> : <fieldset disabled={busy} className="min-w-0 space-y-4">
      <label htmlFor={id + "-prompt"} className="block text-sm font-medium">{text("Prompt", "وصف الصورة")}</label>
      <Textarea id={id + "-prompt"} ref={promptRef} dir="auto" maxLength={8000} required value={prompt}
        onChange={(event) => { setPrompt(event.currentTarget.value); invalidate(); }} />
      {roles.length === 0 && !required && <p className="text-sm text-muted-foreground">{text(
        "This model generates images from the prompt text only. It does not accept saved product images.",
        "يولّد هذا النموذج الصور من نص الوصف فقط، ولا يقبل صور المنتج المحفوظة.",
      )}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        {model.folderField && <HiggsfieldSetting field={model.folderField}
          value={folderId === undefined ? settingDefault(model.folderField) : folderId}
          onChange={(value) => { setFolderId(value); invalidate(); }} />}
        {model.fields.map((field) => <HiggsfieldSetting key={field.name} field={field}
          value={settings[field.name] === undefined ? settingDefault(field) : settings[field.name]}
          onChange={(value) => { setSettings((previous) => ({ ...previous, [field.name]: value })); invalidate(); }} />)}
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
            <option value="">{required ? text("Choose a role", "اختر دورًا") : text("No references", "بدون صور مرجعية")}</option>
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
                    setSelected((previous) => checked ? [...previous, url] : previous.filter((entry) => entry !== url));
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
          `Estimating may transfer the ${chosen.length} selected saved images to ${providerNames[provider]} before generation. I agree to this transfer.`,
          `قد ينقل تقدير التكلفة الصور المحفوظة المحددة (${chosen.length}) إلى ${providerNames[provider]} قبل التوليد. أوافق على النقل.`,
        )}
      </label>}
      <Button type="submit" variant="outline" disabled={!prompt.trim() || !validReferences || svgConflict ||
        invalidVectorReferences || invalidVectorBatch || (chosen.length > 0 && transfer !== transferKey)}>
        {estimate.isPending ? text("Estimating…", "جارٍ تقدير التكلفة…") : text("Estimate cost", "قدّر التكلفة")}
      </Button>
    </fieldset>}
    {quoteError && <p role="alert" className="text-sm text-destructive">{studioErrorText(quoteError, text, "quote")}</p>}
    {quote && <div className="space-y-3 rounded-md border p-3">
      <p className="font-medium" dir="auto">{providerNames[provider]} · {model.name}</p>
      <p role="status">{quote.credits === null
        ? text("Price unavailable. Generation may incur a charge.", "السعر غير متاح. قد تُخصم تكلفة التوليد.")
        : text(`Estimated cost: ${quote.credits} credits.`, `التكلفة المقدّرة: ${quote.credits} رصيد.`)}</p>
      {chosen.length > 0 && <ol className="space-y-2">
        {chosen.map((url, index) => <li key={url} className="flex min-w-0 items-center gap-2 text-xs">
          <img src={url} alt={text(`Reference ${index + 1}`, `الصورة المرجعية ${index + 1}`)}
            referrerPolicy="no-referrer" className="h-12 w-12 shrink-0 rounded border object-contain" />
          <bdi className="min-w-0 break-all">{url}</bdi>
        </li>)}
      </ol>}
      {quote.adjusted.length > 0 && <p className="break-words text-sm">{text("Provider-adjusted settings", "الإعدادات التي عدّلها المزوّد")} · {quote.adjusted.join(", ")}</p>}
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={approval === quote.id}
          onChange={(event) => setApproval(event.currentTarget.checked ? quote.id : "")} />
        {quote.credits === null
          ? text("I authorize generation with an unknown charge.", "أوافق على التوليد بتكلفة غير معروفة.")
          : text(`I authorize spending ${quote.credits} credits.`, `أوافق على خصم ${quote.credits} رصيد.`)}
      </label>
      <Button type="button" disabled={busy || approval !== quote.id} onClick={confirmGeneration}>
        {text("Confirm and generate", "أكّد وولّد الصور")}
      </Button>
    </div>}
  </form>;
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

function JobProgress({ startedAt, text }: { startedAt?: number; text: Translate }) {
  const [resumedAt] = useState(() => Date.now());
  const start = startedAt ?? resumedAt;
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const tick = () => setSeconds(Math.max(0, Math.floor((Date.now() - start) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [start]);
  const label = startedAt === undefined
    ? text(`Time since resuming: ${seconds}s.`, `الوقت منذ الاستئناف: ${seconds} ثانية.`)
    : text(`Elapsed: ${seconds}s.`, `الوقت المنقضي: ${seconds} ثانية.`);
  return <div className="space-y-1">
    <div role="progressbar" aria-label={text("Generation progress", "تقدّم التوليد")}
      className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
      <div className="h-full w-1/3 animate-pulse rounded-full bg-primary motion-reduce:animate-none motion-reduce:w-full" />
    </div>
    <p className="text-sm text-muted-foreground">{label}</p>
  </div>;
}
