import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useBeforeUnload, useBlocker } from "react-router-dom";
import { Eye, EyeOff, History, LayoutTemplate, Monitor, Smartphone } from "lucide-react";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { Button } from "@/components/ui/button";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LandingPage } from "@/components/landing/LandingPage";
import {
  FooterFields, HeaderFields, MoveControls, SectionFields, ThemeFields,
} from "@/components/landing/LandingEditorFields";
import { reorder, useBuilderText, validateLandingDraft } from "@/components/landing/landingEditorUtils";
import {
  createLandingDocument, localized, PUBLISHED_LANDING_QUERY, readLandingDocument,
  sectionTitles, type LandingDocument, type LandingSection,
} from "@/lib/landingBuilder";
import { useProducts } from "@/lib/db";
import { listSlidesForPage } from "@/lib/heroSlides";
import { I18nPreview, useI18n, type Lang } from "@/lib/i18n";
import { getDraft, getPublished, listRevisions, publish, restoreToDraft, saveDraft, unpublish } from "@/lib/landingStore";
import "@/components/landing/landing-editor.css";

type LoadedDraft = { document: LandingDocument; version: number };
type Notice = { kind: "success" | "error" | "conflict" | "warning"; text: string };
type Confirmation = { type: "reload" | "publish" | "unpublish" } | { type: "restore"; id: string };

function isConflict(error: unknown) {
  return !!error && typeof error === "object" && (
    ("code" in error && (error.code === "PT409" || error.code === "40001")) ||
    ("message" in error && typeof error.message === "string" && /version conflict/i.test(error.message))
  );
}

async function loadDraft() {
  const saved = await getDraft();
  if (saved.document === null && saved.version === 0) {
    try {
      return { document: createLandingDocument(await listSlidesForPage("curemed")), version: 0, seedFailed: false };
    } catch {
      return { document: createLandingDocument(), version: 0, seedFailed: true };
    }
  }
  const document = readLandingDocument(saved.document);
  if (!document || !Number.isSafeInteger(saved.version) || saved.version < 1) throw new Error("Invalid landing draft");
  return { document, version: saved.version, seedFailed: false };
}

const draftGuidance = {
  text: ["Use plain text in the highlighted fields.", "استخدم نص عادي في الحقول المحددة."],
  link: ["Check the highlighted media and links.", "راجع الوسائط والروابط المحددة."],
  manualText: ["Turn off automatic content to fix invalid text in a saved manual item.", "أوقف المحتوى التلقائي لتصحيح النص في العنصر اليدوي."],
  manualLink: ["Turn off automatic content to fix invalid media or links in a saved manual item.", "أوقف المحتوى التلقائي لتصحيح الوسائط أو الروابط في العنصر اليدوي."],
  interval: ["Use 0 or a whole number from 3 to 30 seconds for hero slides.", "استخدم 0 أو عدد صحيح من 3 إلى 30 ثانية لشرائح الواجهة."],
  limit: ["Use a whole number from 1 to 24 for the item limit.", "استخدم عدد صحيح من 1 إلى 24 للحد الأقصى للعناصر."],
  product: ["Choose a catalog product or enter its product URL for each manual item in Picks, New arrivals, and Current offers.",
    "اختر منتج من الكتالوج أو أدخل رابط المنتج لكل عنصر يدوي في الاختيارات والمنتجات الجديدة والعروض الحالية."],
} as const;

export default function AdminHomepageBuilder() {
  const t = useBuilderText();
  const { lang, dir } = useI18n();
  const queryClient = useQueryClient();
  const { data: products = [], isError: catalogError } = useProducts();
  const { data: published } = useQuery({ queryKey: PUBLISHED_LANDING_QUERY, queryFn: getPublished, retry: false });
  const [draft, setDraft] = useState<LoadedDraft>();
  const [document, setDocument] = useState<LandingDocument>();
  const [draftEpoch, setDraftEpoch] = useState(0);
  const [notice, setNotice] = useState<Notice>();
  const [blocked, setBlocked] = useState(false);
  const [pending, setPending] = useState(true);
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [sectionId, setSectionId] = useState("hero");
  const [screen, setScreen] = useState<"mobile" | "desktop">("desktop");
  const [previewLang, setPreviewLang] = useState<Lang>(lang);
  const [revisions, setRevisions] = useState<Awaited<ReturnType<typeof listRevisions>>>();
  const [revisionError, setRevisionError] = useState(false);
  const operation = useRef(false);
  const active = useRef(true);

  const dirty = !!draft && JSON.stringify(draft.document) !== JSON.stringify(document);
  const unsaved = !!draft && (dirty || draft.version === 0);
  const current = document?.sections.find(({ id }) => sectionId === id) ?? document?.sections[0];
  const preview = readLandingDocument(document);
  const navigation = useBlocker(({ currentLocation, nextLocation }) =>
    dirty && currentLocation.pathname !== nextLocation.pathname);
  const publishIssue = document && !document.sections.some((section) => section.enabled)
    ? t("Show at least one section before publishing.", "اعرض قسم واحد على الأقل قبل النشر.")
    : undefined;

  const refreshRevisions = useCallback(async () => {
    try {
      const result = await listRevisions();
      if (active.current) { setRevisions(result); setRevisionError(false); }
    } catch {
      if (active.current) setRevisionError(true);
    }
  }, []);

  function applyDraft(next: LoadedDraft) {
    setDraft(next);
    setDocument(next.document);
    setDraftEpoch((value) => value + 1);
    setBlocked(false);
  }

  useEffect(() => {
    active.current = true;
    let cancelled = false;
    void loadDraft().then((result) => {
      if (cancelled) return;
      applyDraft(result);
      if (result.seedFailed) setNotice({ kind: "warning", text: lang === "ar"
        ? "تعذّر استيراد الشرائح الحالية. تقدر تعيد تحميل المسودة للمحاولة مرة تانية."
        : "Existing hero slides could not be imported. Reload the draft to try again." });
    }).catch(() => {
      if (!cancelled) setBlocked(true);
    }).finally(() => {
      if (!cancelled) setPending(false);
    });
    void refreshRevisions();
    return () => { cancelled = true; active.current = false; };
    // Load once so changing the admin language cannot replace an in-progress edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshRevisions]);

  useBeforeUnload(useCallback((event) => {
    if (dirty) {
      event.preventDefault();
      event.returnValue = "";
    }
  }, [dirty]));

  function changeSection(id: string, change: Partial<LandingSection> | ((section: LandingSection) => Partial<LandingSection>)) {
    setDocument((last) => last && ({
      ...last,
      sections: last.sections.map((section) => section.id === id
        ? { ...section, ...(typeof change === "function" ? change(section) : change) } : section),
    }));
  }

  async function run(action: "save" | Confirmation["type"], revisionId?: string) {
    if (operation.current) return;
    if (action !== "reload" && (!draft || !document || blocked)) return;
    if (action === "publish" && (unsaved || publishIssue)) return;
    const issue = action === "save" ? validateLandingDraft(document, products) : undefined;
    if (issue) {
      const [english, arabic] = draftGuidance[issue];
      setNotice({ kind: "error", text: t(english, arabic) });
      return;
    }
    const clean = action === "save" ? readLandingDocument(document) : undefined;
    if (action === "save" && !clean) return;
    operation.current = true;
    setPending(true);
    setNotice(undefined);
    setConfirmation(undefined);
    try {
      if (action === "reload") {
        const result = await loadDraft();
        applyDraft(result);
        if (result.seedFailed) setNotice({ kind: "warning", text: t("Could not import existing hero slides.", "تعذّر استيراد شرائح الواجهة الحالية.") });
        void refreshRevisions();
      } else if (action === "save") {
        const version = await saveDraft(draft.version, clean);
        setDraft({ version, document });
        setNotice({ kind: "success", text: t("Draft saved.", "اتحفظت المسودة.") });
        void refreshRevisions();
      } else if (action === "publish") {
        await publish(draft.version);
        void queryClient.invalidateQueries({ queryKey: PUBLISHED_LANDING_QUERY });
        setNotice({ kind: "success", text: t("Homepage published.", "اتنشرت الصفحة الرئيسية.") });
      } else if (action === "unpublish") {
        await unpublish();
        void queryClient.invalidateQueries({ queryKey: PUBLISHED_LANDING_QUERY });
        setNotice({ kind: "success", text: t("The classic homepage is live again.", "الصفحة الرئيسية الكلاسيكية رجعت تاني.") });
      } else if (revisionId) {
        const version = await restoreToDraft(revisionId, draft.version);
        setBlocked(true);
        const result = await loadDraft();
        if (result.version !== version) {
          throw { code: "PT409" };
        }
        applyDraft(result);
        setNotice({ kind: "success", text: t("Revision restored as a new draft.", "اتسترجعت النسخة كمسودة جديدة.") });
        void refreshRevisions();
      }
    } catch (error) {
      if (isConflict(error)) {
        setBlocked(true);
        setNotice({ kind: "conflict", text: t("Another editor changed the saved draft. Reload the latest version before saving or publishing.",
          "محرر تاني غيّر المسودة المحفوظة. حمّل آخر نسخة قبل الحفظ أو النشر.") });
      } else {
        setNotice({ kind: "error", text: t("Could not complete the action. Check your connection and draft values.",
          "تعذّر إتمام العملية. راجع الاتصال وبيانات المسودة.") });
      }
    } finally {
      operation.current = false;
      setPending(false);
    }
  }

  const reload = () => dirty ? setConfirmation({ type: "reload" }) : void run("reload");
  const restore = (id: string) => setConfirmation({ type: "restore", id });
  const confirmationTitle = confirmation?.type === "publish" ? t("Publish the homepage?", "تنشر الصفحة الرئيسية؟")
    : confirmation?.type === "unpublish" ? t("Return to the classic homepage?", "ترجع للصفحة الرئيسية الكلاسيكية؟")
    : confirmation?.type === "restore" ? t("Restore this revision to draft?", "تسترجع النسخة دي كمسودة؟")
      : t("Reload the saved draft?", "تحمّل المسودة المحفوظة؟");
  const confirmationDescription = confirmation?.type === "publish"
    ? t("The saved draft will replace the homepage at /curemed for all visitors.", "المسودة المحفوظة هتحل محل الصفحة الحالية على ‎/curemed لكل الزوار.")
    : confirmation?.type === "unpublish"
      ? t("All visitors will see the classic homepage at /curemed again. Your draft and revisions stay saved, so you can publish again later.",
        "كل الزوار هيشوفوا الصفحة الكلاسيكية على ‎/curemed تاني. المسودة والنسخ هتفضل محفوظة وتقدر تنشر تاني بعدين.")
    : confirmation?.type === "restore"
      ? t("This creates a new draft from the selected revision. Any unsaved edits will be discarded.", "ده هينشئ مسودة جديدة من النسخة المحددة. التغييرات غير المحفوظة هتتمسح.")
      : t("Any unsaved edits will be discarded.", "التغييرات غير المحفوظة هتتمسح.");

  return (
    <div className="lb-editor" dir={dir}>
      <AdminPageHeader title={t("CureMed homepage editor", "محرّر صفحة كيورميد الرئيسية")}
        eyebrow={t("Landing Pages", "صفحات الهبوط")} eyebrowIcon={LayoutTemplate}
        subtitle={t("Edit your sections, preview both languages and publish when the draft is ready.",
          "عدّل الأقسام، عاين الصفحة باللغتين وانشر لما المسودة تبقى جاهزة.")}
        actions={<>
          <Button variant="ghost" asChild><Link to="/admin/landing/all">{t("Landing Pages", "صفحات الهبوط")}</Link></Button>
          <Button variant="outline" asChild><Link to="/curemed" target="_blank" rel="noopener noreferrer">{t("View live homepage", "شاهد الصفحة المنشورة")}</Link></Button>
        </>}
      />
      <div className="lb-editor-toolbar">
        <div role="status">{pending ? t("Working…", "جارٍ التنفيذ…") : draft
          ? draft.version ? `${t("Draft version", "نسخة المسودة")} ${draft.version}` : t("New draft", "مسودة جديدة")
          : t("Draft unavailable", "المسودة غير متاحة")}
          {dirty && <span className="lb-editor-unsaved">{t("Unsaved changes", "تغييرات غير محفوظة")}</span>}
        </div>
        <div className="lb-editor-row">
          <Button type="button" variant="ghost" onClick={reload} disabled={pending}>{t("Reload draft", "حمّل المسودة من جديد")}</Button>
          <Button type="button" variant="outline" onClick={() => void run("save")} disabled={pending || blocked || !unsaved}>
            {t("Save draft", "احفظ المسودة")}
          </Button>
          <Button type="button" onClick={() => setConfirmation({ type: "publish" })}
            aria-describedby={publishIssue ? "landing-publish-issue" : undefined}
            disabled={pending || blocked || !draft?.version || unsaved || !!publishIssue}>
            {t("Publish homepage", "انشر الصفحة الرئيسية")}
          </Button>
          {published != null && <Button type="button" variant="outline" onClick={() => setConfirmation({ type: "unpublish" })}
            disabled={pending || blocked}>
            {t("Return to classic homepage", "ارجع للصفحة الكلاسيكية")}
          </Button>}
        </div>
      </div>
      {publishIssue && <p id="landing-publish-issue" className="lb-editor-notice" data-kind="warning" role="status">{publishIssue}</p>}
      {notice && <p className="lb-editor-notice" data-kind={notice.kind} role={notice.kind === "success" ? "status" : "alert"}>{notice.text}</p>}
      {blocked && !notice && <p role="alert" className="lb-editor-notice" data-kind="error">{t("Could not load the homepage draft.", "تعذّر تحميل مسودة الصفحة الرئيسية.")}</p>}
      {catalogError && <p role="alert" className="lb-editor-notice" data-kind="warning">{t("The product catalog could not be loaded.", "تعذّر تحميل كتالوج المنتجات.")}</p>}
      {document && <div className="lb-editor-workspace">
        <Tabs defaultValue="sections" dir={dir} className="lb-editor-controls">
          <TabsList className="lb-editor-tabs">
            <TabsTrigger value="sections">{t("Sections", "الأقسام")}</TabsTrigger>
            <TabsTrigger value="header">{t("Header", "الترويسة")}</TabsTrigger>
            <TabsTrigger value="footer">{t("Footer", "التذييل")}</TabsTrigger>
            <TabsTrigger value="theme">{t("Theme", "المظهر")}</TabsTrigger>
          </TabsList>
          <TabsContent value="sections">
            <fieldset disabled={pending} className="lb-editor-pane lb-editor-section-pane">
              <div className="lb-editor-navigator" role="group" aria-label={t("Reorder homepage sections", "رتّب أقسام الصفحة الرئيسية")}>
                {document.sections.map((section, index) => {
                  const name = localized(section.settings.title, lang) || localized(sectionTitles[section.type], lang);
                  return <div className="lb-editor-nav-row" key={section.id} data-selected={current?.id === section.id}>
                    <button type="button" className="lb-editor-section-select" aria-pressed={current?.id === section.id}
                      onClick={() => setSectionId(section.id)}>{name}</button>
                    <Button type="button" variant="ghost" size="icon" aria-label={`${section.enabled ? t("Hide", "اخفِ") : t("Show", "اعرض")} · ${name}`}
                      onClick={() => changeSection(section.id, { enabled: !section.enabled })}>{section.enabled ? <Eye size={16} /> : <EyeOff size={16} />}</Button>
                    <MoveControls name={name} index={index} count={document.sections.length} move={(delta) =>
                      setDocument((last) => ({ ...last, sections: reorder(last.sections, index, delta) }))} />
                  </div>;
                })}
              </div>
              {current && <div className="lb-editor-fields">
                <h2>{localized(sectionTitles[current.type], lang)}</h2>
                <SectionFields key={`${draftEpoch}:${current.id}`} section={current} products={products} change={(patch) => changeSection(current.id, patch)} />
              </div>}
            </fieldset>
          </TabsContent>
          <TabsContent value="header"><fieldset className="lb-editor-pane lb-editor-fields" disabled={pending}>
            <HeaderFields key={draftEpoch} header={document.header}
              change={(patch) => setDocument((last) => ({ ...last, header: { ...last.header, ...patch } }))} />
          </fieldset></TabsContent>
          <TabsContent value="footer"><fieldset className="lb-editor-pane lb-editor-fields" disabled={pending}>
            <FooterFields key={draftEpoch} footer={document.footer}
              change={(patch) => setDocument((last) => ({ ...last, footer: { ...last.footer, ...patch } }))} />
          </fieldset></TabsContent>
          <TabsContent value="theme"><fieldset className="lb-editor-pane lb-editor-fields" disabled={pending}>
            <ThemeFields theme={document.theme} change={(patch) => setDocument((last) => ({ ...last, theme: { ...last.theme, ...patch } }))} />
          </fieldset></TabsContent>
        </Tabs>
        <div className="lb-editor-preview">
          <div className="lb-editor-row lb-editor-preview-toolbar">
            <h2>{t("Draft preview", "معاينة المسودة")}</h2>
            <div className="lb-editor-row">
              <Button type="button" size="icon" variant={screen === "desktop" ? "secondary" : "ghost"}
                aria-label={t("Desktop preview", "معاينة الكمبيوتر")} aria-pressed={screen === "desktop"} onClick={() => setScreen("desktop")}><Monitor size={17} /></Button>
              <Button type="button" size="icon" variant={screen === "mobile" ? "secondary" : "ghost"}
                aria-label={t("Mobile preview", "معاينة الموبايل")} aria-pressed={screen === "mobile"} onClick={() => setScreen("mobile")}><Smartphone size={17} /></Button>
              <Button type="button" size="sm" variant="outline" onClick={() => setPreviewLang(previewLang === "ar" ? "en" : "ar")}>
                {previewLang === "ar" ? "English" : "العربية"}
              </Button>
            </div>
          </div>
          <div className={`lb-editor-preview-scroll lb-editor-preview-${screen}`}>
            {preview && <I18nPreview lang={previewLang} setLang={setPreviewLang}><LandingPage document={preview} preview /></I18nPreview>}
          </div>
        </div>
      </div>}
      <details className="lb-editor-revisions">
        <summary><History size={17} />{t("Draft revisions", "نسخ المسودة")}</summary>
        {revisionError
          ? <p role="alert">{t("Could not load revisions.", "تعذّر تحميل النسخ.")} <Button variant="ghost" type="button" onClick={() => void refreshRevisions()}>{t("Retry", "جرّب تاني")}</Button></p>
          : revisions?.length
            ? <ul>{revisions.map((revision) => <li key={revision.id}>
              <time dateTime={revision.createdAt}>{new Date(revision.createdAt).toLocaleString(lang === "ar" ? "ar-KW" : "en-KW", { timeZone: "Asia/Kuwait" })}</time>
              <Button variant="outline" size="sm" type="button" disabled={pending || blocked || !draft}
                onClick={() => restore(revision.id)}>{t("Restore to draft", "استرجع كمسودة")}</Button>
            </li>)}</ul>
            : <p>{revisions ? t("No saved revisions yet.", "مفيش نسخ محفوظة لسه.") : t("Loading revisions…", "جارٍ تحميل النسخ…")}</p>}
      </details>
      <AlertDialog open={!!confirmation || navigation.state === "blocked"} onOpenChange={(open) => {
        if (open) return;
        if (navigation.state === "blocked") navigation.reset();
        else setConfirmation(undefined);
      }}>
        <AlertDialogContent dir={dir}>
          <AlertDialogHeader>
            <AlertDialogTitle>{navigation.state === "blocked"
              ? t("Leave the homepage editor?", "تغادر محرّر الصفحة الرئيسية؟") : confirmationTitle}</AlertDialogTitle>
            <AlertDialogDescription>{navigation.state === "blocked"
              ? t("Your unsaved changes will be discarded.", "التغييرات غير المحفوظة هتتمسح.") : confirmationDescription}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>{t("Cancel", "إلغاء")}</AlertDialogCancel>
            {navigation.state === "blocked"
              ? <Button type="button" onClick={() => { setConfirmation(undefined); navigation.proceed(); }}>
                {t("Discard and leave", "تجاهل التغييرات وغادر")}
              </Button>
              : <AlertDialogAction onClick={() => {
                if (confirmation) void run(confirmation.type, confirmation.type === "restore" ? confirmation.id : undefined);
              }}>{confirmation?.type === "publish" ? t("Confirm publish", "أكّد النشر") : t("Confirm", "تأكيد")}</AlertDialogAction>}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
