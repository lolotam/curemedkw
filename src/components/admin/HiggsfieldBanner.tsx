import { useId, useState, type FormEvent } from "react";
import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { useHiggsfieldJob } from "@/hooks/useHiggsfieldJob";
import {
  connectionKey, getHiggsfieldConnection, higgsfield, isQuotableModelId, settingDefault, svgRejectsReferences, validatedFolderId,
  type Model, type ModelPage, type Quote, type QuoteInput, type ReferenceRole,
} from "@/lib/higgsfieldLanding";
import { HiggsfieldSetting } from "./HiggsfieldSetting";

type Props = { productId?: string; referenceUrl?: string; onSelect: (asset: string) => void };

const terminalJobLookupErrors = new Set(["job_not_found", "connection_changed", "not_connected"]);

export function HiggsfieldBanner(props: Props) {
  const { user } = useAuth();
  // Reset form and upload callbacks when the user or catalog reference changes.
  return user && <BannerForm key={JSON.stringify([user.id, props.productId, props.referenceUrl])} userId={user.id} {...props} />;
}

function BannerForm({ userId, productId, referenceUrl, onSelect }: Props & { userId: string }) {
  const { lang } = useI18n();
  const text = (en: string, ar: string) => lang === "ar" ? ar : en;
  const id = useId();
  const [open, setOpen] = useState(false);
  const [modelId, setModel] = useState("");
  const [prompt, setPrompt] = useState("");
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const [folderId, setFolderId] = useState<string | null>();
  const [role, setRole] = useState<ReferenceRole["role"] | "">("");
  const [quote, setQuote] = useState<Quote>();
  const [inputError, setInputError] = useState(false);
  const { jobId, job, generation, attach, asset, submit, reset, importResult } = useHiggsfieldJob({ userId, productId, open, onSelect });

  const connection = useQuery({ queryKey: connectionKey, queryFn: getHiggsfieldConnection, enabled: open, retry: false });
  const models = useInfiniteQuery({
    queryKey: ["curemed-higgsfield", "models", connection.data?.connectionId], enabled: open && connection.data?.connected === true,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => higgsfield<ModelPage>({ action: "models", after: pageParam }),
    getNextPageParam: (last, _pages, _param, previous) => last.next && !previous.includes(last.next) ? last.next : undefined,
    retry: false,
  });
  const model = useQuery({
    queryKey: ["curemed-higgsfield", "model", connection.data?.connectionId, modelId],
    queryFn: () => higgsfield<Model>({ action: "model", model: modelId }),
    enabled: open && isQuotableModelId(modelId) && !!connection.data?.connected,
    retry: false,
  });
  const estimate = useMutation({
    mutationFn: (body: QuoteInput) => higgsfield<Quote>({ action: "quote", ...body }),
    onSuccess: setQuote,
    retry: false,
  });
  const modelsList = [...new Map(models.data?.pages.flatMap((page) => page.items
    .filter((item) => isQuotableModelId(item.id)).map((item) => [item.id, item] as const))).values()];
  const reference = productId && referenceUrl?.startsWith("https://") ? referenceUrl : undefined;
  const roles = model.data?.referenceRoles ?? [];
  const needsReference = roles.some((entry) => entry.required);
  const selectedRole = roles.some((entry) => entry.role === role) ? role : needsReference ? roles[0].role : "";
  const hasReference = !!reference && !!selectedRole;
  function settingValue(name: string) {
    const field = model.data?.fields.find((entry) => entry.name === name);
    return settings[name] === undefined && field ? settingDefault(field) : settings[name];
  }
  const svgOutputWithReference = !!model.data && svgRejectsReferences(model.data) && settingValue("output_format") === "svg" && hasReference;
  const vectorizing = modelId === "ideogram_vector" && settingValue("operation") === "vectorize";
  const batchSize = settingValue("batch_size");
  const validationError = svgOutputWithReference ? "svg_output_with_reference"
    : vectorizing && !hasReference ? "vector_reference_required"
      : vectorizing && batchSize !== undefined && batchSize !== 1 ? "vector_batch_size" : undefined;
  const canQuote = !!model.data && !model.isError && !model.data.unsupportedReference && !!prompt.trim()
    && (!needsReference || hasReference) && !validationError && !jobId;
  const busy = estimate.isPending || generation.isPending || attach.isPending;
  const unavailable = (key?: string) => {
    switch (key) {
      case "invalid_model": return text("This model uses settings the editor cannot validate. Choose a different model.", "يستخدم هذا النموذج إعدادات يتعذّر على المحرّر التحقّق منها. اختر نموذجًا آخر.");
      case "invalid_reference": return text("This model needs a supported public catalog image reference.", "يتطلب هذا النموذج صورة مرجعية عامة ومدعومة من الكتالوج.");
      case "unsupported_reference": return text("This model requires media the editor cannot provide. Choose a different model.", "يتطلب هذا النموذج وسائط لا يدعمها المحرّر. اختر نموذجًا آخر.");
      case "svg_output_with_reference": return text("SVG output does not support reference images. Choose another output format or omit the reference image.", "لا يدعم إخراج SVG الصور المرجعية. اختر صيغة إخراج أخرى أو تابع بدون صورة مرجعية.");
      case "vector_reference_required": return text("Vectorizing requires exactly one reference image.", "يتطلب التحويل إلى صورة متجهة صورة مرجعية واحدة بالضبط.");
      case "vector_batch_size": return text("For vectorizing, set the batch size to 1.", "اضبط حجم الدفعة على 1 للتحويل إلى صورة متجهة.");
      case "refresh_in_progress": return text("The connection is refreshing. Check generation status again shortly.", "جارٍ تجديد الاتصال. تحقّق من حالة التوليد بعد قليل.");
      case "reconnect_required": return text("Reconnect the original Higgsfield account in Image Models, then check the generation status.", "أعد ربط حساب Higgsfield الأصلي في نماذج الصور، ثم تحقّق من حالة طلب التوليد.");
      case "generation_setup_failed": return text("Higgsfield could not prepare this request. Retry the same confirmation while the estimate is valid.",
        "تعذّر على Higgsfield تجهيز الطلب. أعد محاولة التأكيد نفسه ما دام التقدير صالحًا.");
      case "invalid_settings": return text("Check the required model settings and allowed values.", "راجع إعدادات النموذج المطلوبة والقيم المسموح بها.");
      case "quote_expired": return text("This quote expired. Request a new estimate.", "انتهت صلاحية التسعيرة. اطلب تقديرًا جديدًا.");
      case "connection_changed": return text("The original Higgsfield connection changed.", "تغيّر اتصال Higgsfield الأصلي.");
      case "invalid_output": return text("This result cannot be imported as a supported landing image.", "تعذّر استيراد هذه النتيجة بصيغة صور صفحة الهبوط المدعومة.");
      default: return text("Higgsfield request failed. Check the connection and try again.", "تعذّر الاتصال بـ Higgsfield. راجع الاتصال وحاول مرة أخرى.");
    }
  };

  function invalidateQuote() {
    setInputError(false);
    setQuote(undefined);
    estimate.reset();
    if (!jobId) generation.reset();
  }

  function requestQuote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canQuote || busy || !event.currentTarget.reportValidity()) return;
    invalidateQuote();
    try {
      const parsed = Object.fromEntries(Object.entries(settings).flatMap(([key, value]) => {
        if (value === undefined) return [];
        const field = model.data?.fields.find((entry) => entry.name === key);
        const array = field?.type === "string_array" || field?.type === "object_array";
        return [[key, array && typeof value === "string" ? JSON.parse(value) : value]];
      }));
      const folder = folderId === undefined ? undefined : validatedFolderId(model.data?.folderField, folderId);
      estimate.mutate({
        model: modelId, prompt, settings: parsed,
        ...(folder !== undefined ? { folderId: folder } : {}),
        ...(reference && selectedRole ? { reference, productId, role: selectedRole } : {}),
      });
    } catch {
      setInputError(true);
    }
  }

  async function generate() {
    if (!quote || jobId) return;
    if (Date.parse(quote.expiresAt) <= Date.now()) {
      setQuote(undefined);
      setInputError(true);
      return;
    }
    const retrySetup = await submit(quote);
    if (!retrySetup) setQuote(undefined);
  }

  const quoteError = validationError ?? estimate.error?.message;
  const jobState = job.data?.status;
  const terminalJobLookup = !!job.error && terminalJobLookupErrors.has(job.error.message);
  const submissionUnconfirmed = jobState === "unknown" || (!job.data && generation.isError);

  function resetUnavailableJob() {
    reset();
    setModel("");
    setPrompt("");
    setSettings({});
    setFolderId(undefined);
    setRole("");
    setQuote(undefined);
    setInputError(false);
    estimate.reset();
    void connection.refetch();
  }

  return <div className="min-w-0 space-y-4 rounded-lg border p-4">
    <Button type="button" variant="outline" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
      {text("Generate with Higgsfield", "توليد باستخدام Higgsfield")}
    </Button>
    {open && <div id={id} className="space-y-4">
      {connection.isPending && <p role="status">{text("Checking connection…", "جارٍ التحقق من الاتصال…")}</p>}
      {!connection.isPending && !connection.data?.connected && <p>
        <Link className="underline" to="/admin/models?tab=image">{text("Manage Higgsfield in Image Models", "إدارة Higgsfield في نماذج الصور")}</Link>
      </p>}
      {connection.data?.connected && <form className="space-y-3" onSubmit={requestQuote}>
        <div className="space-y-1">
          <label htmlFor={id + "-model"} className="block text-sm font-medium">{text("Image model", "نموذج الصور")}</label>
          <select id={id + "-model"} className="w-full rounded-md border border-input bg-background p-2"
            disabled={busy || !!jobId} value={modelId} onChange={(event) => {
              setModel(event.target.value);
              setSettings({});
              setFolderId(undefined);
              setRole("");
              invalidateQuote();
            }}>
            <option value="">{models.isPending ? text("Loading models…", "جارٍ تحميل النماذج…") : text("Pick a model", "اختر نموذجًا")}</option>
            {modelsList.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </div>
        {models.hasNextPage && <Button type="button" variant="outline" disabled={models.isFetchingNextPage} onClick={() => void models.fetchNextPage()}>
          {text("Load more models", "عرض المزيد من النماذج")}
        </Button>}
        {models.isError && <Button type="button" variant="outline" onClick={() => void models.refetch()}>
          {text("Retry loading models", "أعد تحميل النماذج")}
        </Button>}
        {model.error?.message === "invalid_model" && <p role="alert">{unavailable("invalid_model")}</p>}
        {model.isError && model.error?.message !== "invalid_model" && <Button type="button" variant="outline" onClick={() => void model.refetch()}>
          {text("Retry loading model settings", "أعد تحميل إعدادات النموذج")}
        </Button>}
        {model.data && <fieldset disabled={busy || !!jobId} className="min-w-0 space-y-3">
          <div className="space-y-1">
            <label htmlFor={id + "-prompt"} className="block text-sm font-medium">{text("Prompt", "وصف الصورة")}</label>
            <Textarea id={id + "-prompt"} required maxLength={8000} value={prompt} onChange={(event) => {
              setPrompt(event.target.value);
              invalidateQuote();
            }} />
          </div>
          {reference && roles.length > 0 && <div className="flex flex-wrap items-center gap-3">
            <img className="h-16 w-16 rounded border object-contain" src={reference} referrerPolicy="no-referrer" alt={text("Product reference", "صورة المنتج المرجعية")} />
            <label className="grid gap-1 text-sm">
              {text("Product image reference", "صورة المنتج المرجعية")}
              <select className="rounded-md border border-input bg-background p-2" value={selectedRole}
                disabled={needsReference && roles.length === 1} onChange={(event) => {
                  setRole(event.target.value as ReferenceRole["role"] | "");
                  invalidateQuote();
                }}>
                {!needsReference && <option value="">{text("Omit reference", "بدون صورة مرجعية")}</option>}
                {roles.map(({ role: option }) => <option key={option} value={option}>{{
                  image: text("Image", "صورة"), start_image: text("Start image", "صورة البداية"), end_image: text("End image", "صورة النهاية"),
                }[option]}</option>)}
              </select>
            </label>
          </div>}
          {!reference && needsReference && <p className="text-sm">{text("Choose a product with a public catalog image for this model.", "اختر منتجًا له صورة عامة في الكتالوج لهذا النموذج.")}</p>}
          {model.data.unsupportedReference && <p role="alert" className="text-destructive">{unavailable("unsupported_reference")}</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            {model.data.folderField && <HiggsfieldSetting field={model.data.folderField}
              value={folderId === undefined ? model.data.folderField.default : folderId}
              onChange={(value) => {
                setFolderId(typeof value === "string" ? value : value === null ? null : undefined);
                invalidateQuote();
              }} />}
            {model.data.fields.map((field) => <HiggsfieldSetting key={field.name} field={field}
              value={Object.prototype.hasOwnProperty.call(settings, field.name) && settings[field.name] !== undefined
                ? settings[field.name] : settingDefault(field)}
              onChange={(value) => {
                setSettings((previous) => ({ ...previous, [field.name]: value }));
                invalidateQuote();
              }} />)}
          </div>
        </fieldset>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="outline" disabled={!canQuote || busy}>
            {estimate.isPending ? text("Estimating…", "جارٍ حساب التكلفة…") : text("Estimate cost", "احسب التكلفة")}
          </Button>
          {quote && <Button type="button" disabled={busy || !!jobId} onClick={() => void generate()}>
            {generation.error?.message === "generation_setup_failed" && generation.variables?.id === quote.id
              ? text("Retry confirmation", "أعد محاولة التأكيد")
              : text("Confirm and generate", "أكّد وولّد الصورة")}
          </Button>}
        </div>
        {quote && <p role="status">
          {quote.credits === null ? text("Cost unavailable. Generating may spend credits.", "التكلفة غير متاحة. قد يستهلك التوليد رصيدًا.")
            : text(`Estimated cost: ${quote.credits} credits.`, `التكلفة المقدّرة: ${quote.credits} رصيد.`)}
          {quote.adjusted.length > 0 && " " + text("Provider adjusted settings: ", "عدّل المزوّد الإعدادات التالية: ") + quote.adjusted.join(", ")}
        </p>}
        {(inputError || quoteError || (!jobId && generation.error)) && <p role="alert" className="text-destructive">
          {inputError && !validationError ? text("Check the settings or request a fresh estimate.", "راجع الإعدادات أو اطلب تقديرًا جديدًا.")
            : unavailable(quoteError ?? generation.error?.message)}
        </p>}
      </form>}
      {jobId && (terminalJobLookup ? <div className="space-y-3">
        <p role="alert" className="text-sm">
          {text("The previous job is unavailable and may already have used credits.",
            "الطلب السابق غير متاح، وربما خُصمت تكلفته من رصيدك بالفعل.")}
        </p>
        <Button type="button" variant="outline" disabled={busy} onClick={resetUnavailableJob}>
          {text("Start a new request", "ابدأ طلبًا جديدًا")}
        </Button>
      </div> : <div className="space-y-3">
        <p role="status" className="text-sm">
          {jobState === "succeeded" ? text("Images ready to use in the draft.", "الصور جاهزة للاستخدام في المسودة.")
            : jobState === "failed" ? text("Generation returned no usable image.", "لم يُرجع التوليد صورة صالحة.")
            : submissionUnconfirmed
              ? text("Submission unconfirmed. Check this job before ordering another image.", "لم يتأكد إرسال الطلب. تحقّق منه قبل طلب صورة أخرى.")
              : text("Generation in progress…", "جارٍ توليد الصورة…")}
        </p>
        {jobState === "unknown" && <p className="text-sm">
          {text("If the result stays unavailable, give support this request ID:", "إذا ظلت النتيجة غير متاحة، أرسل معرّف الطلب إلى الدعم:")} <code>{jobId}</code>
        </p>}
        {job.error && <p role="alert">{unavailable(job.error.message)}</p>}
        {job.error?.message === "reconnect_required" && connection.data?.connected &&
          <Link className="underline" to="/admin/models?tab=image">{text("Manage Higgsfield in Image Models", "إدارة Higgsfield في نماذج الصور")}</Link>}
        <div className="flex flex-wrap gap-2">
          {(job.isError || submissionUnconfirmed) && <Button type="button" variant="outline" disabled={job.isFetching} onClick={() => void job.refetch()}>
            {text("Check generation status", "تحقّق من حالة التوليد")}
          </Button>}
          {(jobState === "failed" || jobState === "succeeded" || jobState === "unknown") &&
            <Button type="button" variant="outline" disabled={attach.isPending} onClick={reset}>
              {text("Start a new request", "ابدأ طلبًا جديدًا")}
            </Button>}
        </div>
        {job.data?.outputs.length > 0 && <div className="grid gap-3 sm:grid-cols-2">
          {job.data.outputs.map((url, index) => <div key={index} className="space-y-2">
            <img src={url} alt={text(`Generated image ${index + 1}`, `الصورة المولّدة ${index + 1}`)}
              className="max-h-64 w-full rounded border object-contain" referrerPolicy="no-referrer" />
            <Button type="button" disabled={attach.isPending} onClick={() => void importResult(index)}>
              {text("Use in draft", "استخدم في المسودة")}
            </Button>
          </div>)}
        </div>}
        {attach.isError && <p role="alert">{unavailable(attach.error.message)}</p>}
        {asset && <p role="status">{text("Image added to the draft editor.", "أُضيفت الصورة إلى محرّر المسودة.")}</p>}
      </div>)}
    </div>}
  </div>;
}
