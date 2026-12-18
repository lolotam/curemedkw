import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Sparkles } from "lucide-react";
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
  const [imported, setImported] = useState<number[]>([]);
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

  return <DialogContent dir={lang === "ar" ? "rtl" : "ltr"} closeLabel={text("Close", "إغلاق")}
    className="max-h-[90dvh] w-[calc(100%_-_1.5rem)] max-w-3xl overflow-y-auto p-4 sm:p-6">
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
        onChange={(event) => selectProvider(event.currentTarget.value as Provider)}>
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
          clearGenerationError={generation.reset}
          generate={(quote) => {
            selectProvider(provider);
            void submit(quote);
          }} />}
      </>}
      {generation.error && <p role="alert">{studioErrorText(generation.error.message, text, "generation")}</p>}
    </>}
    {jobId && <JobResults state={jobState} text={text} imported={imported}
      markImported={(index) => setImported((previous) => [...previous, index])}
      resetJob={() => { reset(); setImported([]); }} />}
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

function QuoteForm({ model, product, provider, request, text, locked, clearGenerationError, generate }: {
  model: Model; product: Props["product"]; provider: Provider; request: Request;
  text: Translate; locked: boolean; clearGenerationError: () => void; generate: (quote: Quote) => void;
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
  const roles: ReferenceRole[] = model.referenceRoles.filter(({ required: mandatory, min, max }) =>
    (!required || mandatory) && Number.isInteger(min) && Number.isInteger(max) && min >= 0 && max >= Math.max(1, min));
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
      <Textarea id={id + "-prompt"} dir="auto" maxLength={8000} required value={prompt}
        onChange={(event) => { setPrompt(event.currentTarget.value); invalidate(); }} />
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

function JobResults({ state, text, imported, markImported, resetJob }: {
  state: ReturnType<typeof useHiggsfieldJob>; text: Translate; imported: number[];
  markImported: (index: number) => void; resetJob: () => void;
}) {
  const { job, generation, attach, asset, importResult } = state;
  const status = job.data?.status;
  const unavailable = unavailableJobs.has(job.error?.message ?? "");
  const uncertain = status === "unknown" || unavailable || (!status && generation.isError);
  const canReset = status === "failed" || status === "succeeded" || status === "unknown" || unavailable;
  const statusText = uncertain ? text(
    "Submission could not be verified. The provider may already have charged for this request.",
    "تعذّر التحقق من الطلب. قد يكون المزوّد خصم تكلفته بالفعل.",
  ) : status === "succeeded" ? text("Choose images to add to the gallery draft.", "اختر الصور لإضافتها إلى مسودة المعرض.")
    : status === "failed" ? text("Generation failed.", "فشل التوليد.")
      : text("Checking generation status…", "جارٍ التحقق من حالة التوليد…");

  return <section className="space-y-3 border-t pt-3" aria-label={text("Generation results", "نتائج التوليد")}>
    <p role="status">{statusText}</p>
    {job.isError && !unavailable && <p role="alert">{text("Could not check this job.", "تعذّر التحقق من هذا الطلب.")}</p>}
    {(job.isError || uncertain) && <Button type="button" variant="outline" disabled={job.isFetching || generation.isPending}
      onClick={() => void job.refetch()}>{text("Check job status", "تحقّق من حالة الطلب")}</Button>}
    {status === "succeeded" && <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {job.data.outputs.map((url, index) => <div key={index} className="min-w-0 space-y-2 rounded-md border p-2">
        <img src={url} referrerPolicy="no-referrer" alt={text(`Generated image ${index + 1}`, `الصورة المولّدة ${index + 1}`)}
          className="max-h-64 w-full rounded object-contain" />
        <Button type="button" variant="outline" disabled={attach.isPending || imported.includes(index)}
          onClick={async () => { if (await importResult(index)) markImported(index); }}>
          {imported.includes(index) ? text("Added to gallery", "أُضيفت إلى المعرض") : text(`Add image ${index + 1} to gallery`, `أضف الصورة ${index + 1} إلى المعرض`)}
        </Button>
      </div>)}
    </div>}
    {attach.isError && <p role="alert">{text("Image import failed. Try adding this result again.", "تعذّر استيراد الصورة. حاول إضافتها مرة أخرى.")}</p>}
    {asset && <p role="status">{text("Image added to the gallery draft. Save the product to publish the change.", "أُضيفت الصورة إلى مسودة المعرض. احفظ المنتج لتطبيق التغيير.")}</p>}
    {canReset && <Button type="button" variant="outline" disabled={attach.isPending || generation.isPending || job.isFetching}
      onClick={resetJob}>{uncertain ? text("Dismiss job and start over", "اترك الطلب وابدأ من جديد") : text("Start a new request", "ابدأ طلبًا جديدًا")}</Button>}
  </section>;
}
