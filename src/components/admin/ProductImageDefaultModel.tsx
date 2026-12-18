import { useId, useState } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { supabase } from "@/integrations/supabase/clientRuntime";
import { qk } from "@/lib/db";
import {
  connectionKey, getHiggsfieldConnection, isQuotableModelId,
  type HiggsfieldConnectionState, type Model, type ModelPage,
} from "@/lib/higgsfieldLanding";
import { useI18n } from "@/lib/i18n";
import {
  encodeProductImageDefault, parseProductImageDefault, productImageDefaultKey as settingsKey,
  type ProductImageDefault as Selection,
} from "@/lib/productImageDefault";
import { productImages } from "@/lib/productImages";

type Draft = { saved: string; selection: Selection | null };

const settingsQueryKey = qk.siteSetting(settingsKey);
const providerNames = { higgsfield: "Higgsfield", atlascloud: "Atlas Cloud" };

async function readDefault() {
  const { data, error } = await supabase.from("site_settings").select("value").eq("key", settingsKey).maybeSingle();
  if (error) throw error;
  return typeof data?.value === "string" ? data.value : "";
}

async function validateModel({ provider, id }: Selection) {
  const detail = await productImages<Model>(provider, { action: "model", model: id });
  // The product studio can supply images under one reference role per request. Required roles can be alternatives for that slot.
  if (detail.id !== id || detail.unsupportedReference) {
    throw new Error("invalid_model");
  }
  return detail;
}

export function ProductImageDefaultModel() {
  const id = useId();
  const { lang } = useI18n();
  const text = (en: string, ar: string) => lang === "ar" ? ar : en;
  const cache = useQueryClient();
  const [draft, setDraft] = useState<Draft>();
  const setting = useQuery({ queryKey: settingsQueryKey, queryFn: readDefault, retry: false });
  const saved = typeof setting.data === "string" ? setting.data : "";
  const savedModel = parseProductImageDefault(saved);
  const selection = draft?.saved === saved ? draft.selection : savedModel;
  const provider = selection?.provider;
  const connection = useQuery({
    queryKey: connectionKey, queryFn: getHiggsfieldConnection,
    enabled: provider === "higgsfield" || savedModel?.provider === "higgsfield", retry: false,
  });
  const atlasConnection = useQuery({
    queryKey: ["product-image-default", "atlascloud", "connection"],
    queryFn: () => productImages<Pick<HiggsfieldConnectionState, "connected">>("atlascloud", { action: "connection" }),
    enabled: provider === "atlascloud" || savedModel?.provider === "atlascloud", retry: false,
  });
  const connectionId = connection.data?.connectionId;
  const connected = connection.isSuccess && connection.data.connected;
  const atlasConnected = atlasConnection.isSuccess && atlasConnection.data.connected;
  const catalogReady = provider === "atlascloud" ? atlasConnected : provider === "higgsfield" && connected;
  const catalog = useInfiniteQuery({
    queryKey: ["product-image-default", "catalog", provider, provider === "higgsfield" ? connectionId : undefined],
    enabled: catalogReady, retry: false,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => productImages<ModelPage>(provider!, { action: "models", after: pageParam }),
    getNextPageParam: (last, _pages, _param, previous) =>
      last.next && !previous.includes(last.next) ? last.next : undefined,
  });
  const options = [...new Map(catalog.data?.pages.flatMap((page) =>
    page.items.filter((item) => isQuotableModelId(item.id)).map((item) => [item.id, item] as const),
  )).values()];
  const inCatalog = options.some((item) => item.id === selection?.id);
  const savedDetailKey = [
    "product-image-default", "detail", saved, savedModel?.provider === "higgsfield" ? connectionId : undefined,
  ];
  const savedDetail = useQuery({
    queryKey: savedDetailKey, queryFn: () => validateModel(savedModel!), retry: false,
    enabled: !!savedModel && isQuotableModelId(savedModel.id)
      && (savedModel.provider === "atlascloud" ? atlasConnected : connected),
  });
  const stale = savedModel && (!isQuotableModelId(savedModel.id) || savedDetail.error?.message === "invalid_model"
    || (provider === savedModel.provider && catalogReady && catalog.isSuccess && !catalog.isFetching
      && !catalog.hasNextPage && !options.some((item) => item.id === savedModel.id)));

  const save = useMutation({
    mutationFn: async (next: Selection | null) => {
      if (next) {
        if (!catalogReady || catalog.isError || !inCatalog) throw new Error("invalid_model");
        await validateModel(next);
        if (next.provider === "higgsfield") {
          const current = cache.getQueryData<HiggsfieldConnectionState>(connectionKey);
          if (!current?.connected || current.connectionId !== connectionId) throw new Error("connection_changed");
        }
      }
      // An empty string clears the default through the same admin-only upsert.
      const value = next ? encodeProductImageDefault(next) : "";
      await cache.cancelQueries({ queryKey: settingsQueryKey, exact: true });
      const { error } = await supabase.from("site_settings").upsert({ key: settingsKey, value }, { onConflict: "key" });
      if (error) throw new Error("settings_write_failed");
      return value;
    },
    onSuccess: (value) => {
      cache.setQueryData(settingsQueryKey, value);
      setDraft(undefined);
    },
    retry: false,
  });

  function changeSelection(next: Selection | null) {
    save.reset();
    setDraft({ saved, selection: next });
  }

  const selectClass = "w-full rounded-md border border-input bg-background p-2 disabled:opacity-60";

  return <Card className="space-y-3 p-5" role="region" aria-labelledby={id + "-heading"}>
    <h3 id={id + "-heading"} className="text-sm font-semibold">
      {text("Product gallery default model", "النموذج الافتراضي لمعرض صور المنتج")}
    </h3>
    <p id={id + "-description"} className="text-sm text-muted-foreground">
      {text("Used when generating images in a product gallery. You can choose a different model in the gallery.",
        "يُستخدم عند توليد الصور في معرض المنتج. يمكنك اختيار نموذج آخر من المعرض.")}
    </p>

    {setting.isPending && <p role="status">{text("Loading saved default…", "جارٍ تحميل النموذج الافتراضي المحفوظ…")}</p>}
    {setting.isError && <div className="space-y-2">
      <p role="alert">{text("The saved default could not be loaded.", "تعذّر تحميل النموذج الافتراضي المحفوظ.")}</p>
      <Button type="button" variant="outline" onClick={() => void setting.refetch()} disabled={setting.isFetching}>
        {text("Retry loading default", "أعد تحميل النموذج الافتراضي")}
      </Button>
    </div>}

    {setting.isSuccess && <>
      <p className="break-words text-sm" role="status">
        {savedModel
          ? <>{text("Saved default", "النموذج الافتراضي المحفوظ")} · {providerNames[savedModel.provider]} · <bdi>{savedModel.id}</bdi></>
          : text("No default model set.", "لم يتم تعيين نموذج افتراضي.")}
      </p>
      {stale && <p role="alert" className="text-sm text-destructive">
        {text("The saved model is no longer available for product galleries. Choose another model or clear the default.",
          "النموذج المحفوظ لم يعد متاحًا لمعارض المنتجات. اختر نموذجًا آخر أو امسح النموذج الافتراضي.")}
      </p>}
      {savedDetail.isError && !stale && <div className="space-y-2">
        <p role="alert">{text("The saved model could not be verified.", "تعذّر التحقق من النموذج المحفوظ.")}</p>
        <Button type="button" variant="outline" onClick={() => void savedDetail.refetch()} disabled={savedDetail.isFetching}>
          {text("Retry verifying saved model", "أعد التحقق من النموذج المحفوظ")}
        </Button>
      </div>}
      <div className="space-y-1">
        <label htmlFor={id + "-provider"} className="block text-sm font-medium">{text("Image provider", "مزوّد الصور")}</label>
        <select id={id + "-provider"} className={selectClass} value={provider ?? ""} disabled={save.isPending}
          onChange={(event) => {
            const value = event.currentTarget.value;
            changeSelection(value === "higgsfield" || value === "atlascloud" ? { provider: value, id: "" } : null);
          }}>
          <option value="">{text("Choose a provider", "اختر مزوّدًا")}</option>
          <option value="higgsfield">Higgsfield</option>
          <option value="atlascloud">Atlas Cloud</option>
        </select>
      </div>
      {provider === "higgsfield" && !connected && <p className="text-sm" role={connection.isError ? "alert" : "status"}>
        {connection.isPending
          ? text("Checking Higgsfield connection…", "جارٍ التحقق من اتصال Higgsfield…")
          : connection.isError
            ? text("The Higgsfield connection could not be checked.", "تعذّر التحقق من اتصال Higgsfield.")
            : text("Connect Higgsfield above to browse its image models.", "اربط Higgsfield أعلاه لعرض نماذج الصور.")}
      </p>}
      {provider === "atlascloud" && !atlasConnected && <div className="space-y-2">
        <p className="text-sm" role={atlasConnection.isPending ? "status" : "alert"}>
          {atlasConnection.isPending
            ? text("Checking Atlas Cloud connection…", "جارٍ التحقق من اتصال Atlas Cloud…")
            : atlasConnection.isError
              ? text("The Atlas Cloud connection could not be checked.", "تعذّر التحقق من اتصال Atlas Cloud.")
              : text("Atlas Cloud is not connected. Ask the administrator to configure its API key.",
                "Atlas Cloud غير متصل. اطلب من مسؤول النظام إعداد مفتاح API الخاص به.")}
        </p>
        {!atlasConnection.isPending && <Button type="button" variant="outline" disabled={atlasConnection.isFetching}
          onClick={() => void atlasConnection.refetch()}>
          {text("Retry checking connection", "أعد التحقق من الاتصال")}
        </Button>}
      </div>}
      {provider && <div className="space-y-1">
        <label htmlFor={id + "-model"} className="block text-sm font-medium">
          {text("Product image model", "نموذج صور المنتج")}
        </label>
        <select id={id + "-model"} aria-describedby={id + "-description"} className={selectClass}
          value={inCatalog ? selection?.id : ""} disabled={!catalogReady || !options.length || save.isPending}
          onChange={(event) => changeSelection({ provider, id: event.currentTarget.value })}>
          <option value="">{text("Choose a model", "اختر نموذجًا")}</option>
          {options.map((model) => <option key={model.id} value={model.id}>{model.name || model.id}</option>)}
        </select>
      </div>}
      {catalogReady && catalog.isPending && <p role="status">{text("Loading image models…", "جارٍ تحميل نماذج الصور…")}</p>}
      {catalogReady && catalog.isSuccess && !options.length && !catalog.hasNextPage && <p role="status">
        {text("No image models are available from this provider.", "هذا المزوّد لا يتيح نماذج صور.")}
      </p>}
      {catalogReady && catalog.isError && <p role="alert">
        {text("The image model catalog could not be loaded.", "تعذّر تحميل كتالوج نماذج الصور.")}
      </p>}
      {catalogReady && (catalog.hasNextPage || catalog.isError) && <Button type="button" variant="outline"
        disabled={catalog.isFetching || save.isPending} onClick={() => void (catalog.hasNextPage ? catalog.fetchNextPage() : catalog.refetch())}>
        {catalog.isError ? text("Retry loading models", "أعد تحميل النماذج") : text("Load more models", "عرض المزيد من النماذج")}
      </Button>}
      {save.isError && <p role="alert" className="text-sm text-destructive">
        {save.error.message === "invalid_model"
          ? text("This model is unavailable or incompatible with product galleries.", "هذا النموذج غير متاح أو غير متوافق مع معارض المنتجات.")
          : save.error.message === "settings_write_failed"
            ? text("The default could not be updated. Try again.", "تعذّر تحديث النموذج الافتراضي. حاول مرة أخرى.")
            : text("The model could not be verified. Check the provider and try again.", "تعذّر التحقق من النموذج. راجع المزوّد وحاول مرة أخرى.")}
      </p>}
      {save.isPending && <p role="status">{text("Updating default…", "جارٍ تحديث النموذج الافتراضي…")}</p>}
      {save.isSuccess && <p role="status">
        {saved ? text("Default model saved.", "تم حفظ النموذج الافتراضي.") : text("Default model cleared.", "تم مسح النموذج الافتراضي.")}
      </p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={!selection || !inCatalog || !catalogReady || catalog.isError
          || catalog.isFetching || save.isPending || encodeProductImageDefault(selection) === saved}
          onClick={() => { if (selection) save.mutate(selection); }}>
          {text("Save default model", "احفظ النموذج الافتراضي")}
        </Button>
        <Button type="button" variant="outline" disabled={!saved || save.isPending} onClick={() => save.mutate(null)}>
          {text("Clear default model", "امسح النموذج الافتراضي")}
        </Button>
      </div>
    </>}
  </Card>;
}
