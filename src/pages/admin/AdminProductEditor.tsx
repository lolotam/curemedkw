import { useAdminText } from "@/lib/adminText";
import { GALLERY_AUTOPLAY_KEY, galleryAutoplay } from "@/lib/galleryAutoplay";
import { isMissingOfferReleaseColumnError } from "@/lib/offerRelease";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type SetStateAction } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Upload, X, Star, Trash2, Plus, Languages, Download, Eye, Check, ChevronsUpDown, Sparkles, Package } from "lucide-react";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Badge } from "@/components/ui/badge";
import { qk, useProduct, useCreateProduct, useUpdateProduct, useDeleteProduct, uploadProductImage, useCategories, useCreateCategory, useSiteSetting, slugify, type Product, type BrandKey } from "@/lib/db";
import { BRAND_LIST, BRANDS } from "@/lib/brands";
import { placeholderImage } from "@/lib/placeholder";
import { toast } from "sonner";
import { cn, isUpscaled } from "@/lib/utils";
import { ProductImportFromUrl } from "@/components/admin/ProductImportFromUrl";
import type { ExtractedFields } from "@/lib/aiImport";
import { supabase } from "@/integrations/supabase/clientRuntime";
import { useQueryClient } from "@tanstack/react-query";
import { ImagePreviewDialog } from "@/components/admin/ImagePreviewDialog";
import { downloadImage, downloadImagesAsZip } from "@/lib/downloadImage";
import ImageUpscaleDialog from "@/components/admin/ImageUpscaleDialog";
import BulkImageUpscaleDialog from "@/components/admin/BulkImageUpscaleDialog";
import LongDescriptionRewriteDialog from "@/components/admin/LongDescriptionRewriteDialog";
import { logOperation } from "@/lib/logs";
import { convertAndUploadImage } from "@/lib/imageConvert";
import { ProductImageStudio } from "@/components/admin/ProductImageStudio";
import { LandingThemeCard } from "@/components/admin/LandingThemeCard";
import { findLandingTheme, normalizeLandingThemeForBrand } from "@/lib/landingThemes";

const BLANK = (brand: BrandKey = "flexitol"): Omit<Product, "id" | "slug" | "createdAt" | "updatedAt"> => ({
  brand,
  name: "",
  category: BRANDS[brand].categories[0],
  categoryId: null,
  categoryIds: [],
  price: 0,
  originalPrice: null,
  shortDescription: "",
  longDescription: "",
  mainImage: placeholderImage(brand, "?", 0),
  gallery: [],
  ingredients: [],
  benefits: [],
  usage: "",
  size: "",
  sku: "",
  stockStatus: "in_stock",
  featured: false,
  tags: [],
  sourceUrl: "",
  nameAr: "",
  categoryAr: "",
  shortDescriptionAr: "",
  longDescriptionAr: "",
  usageAr: "",
  benefitsAr: [],
  ingredientsAr: [],
  landingTheme: "",
  landingAssets: {},
  isOfferRelease: false,
});

const DRAFT_KEY = (id: string) => `lov:product-draft:${id}`;
const translationFields = ["nameAr", "categoryAr", "shortDescriptionAr", "longDescriptionAr",
  "usageAr", "benefitsAr", "ingredientsAr"] as const;

type FormState = ReturnType<typeof BLANK> & {
  retryUpdatedAt?: string;
  // Only an intentional edit may override the latest value from the server.
  autoplayEdit?: { base: boolean | null; value: boolean | null };
  // Only an intentional edit may override the stored collection membership.
  offerReleaseEdit?: boolean;
};

type EditorState = {
  form: FormState;
  revision?: string;
  restored?: boolean;
  canonical?: string;
};

// A save can finish after this route has unmounted and reopened in the same tab.
const completedDrafts = new EventTarget();

function loadDraft(id: string, saved?: FormState): EditorState | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY(id));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    // Drafts are serialised before the current field set existed, so merge over
    // a blank form: a stale draft must not leave newer fields undefined.
    if (parsed && typeof parsed === "object") {
      const { styleEdited, draftRevision, ...fields } = parsed;
      // The table can change the style while an unrelated draft is saved.
      if (saved && !styleEdited && fields.brand === saved.brand) fields.landingTheme = saved.landingTheme;
      return {
        form: { ...BLANK(), ...fields } as FormState,
        revision: typeof draftRevision === "string" && draftRevision ? draftRevision : crypto.randomUUID(),
        restored: true,
      };
    }
  } catch {
    // ignore
  }
  return null;
}

function serializeDraft(form: FormState, styleEdited: boolean, draftRevision: string) {
  // Loading a draft over BLANK can reorder fields. Normalize the top level
  // so reopening the editor keeps the same comparison snapshot.
  const fields = Object.entries({ ...form, styleEdited, draftRevision });
  return JSON.stringify(Object.fromEntries(fields.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)));
}

function saveDraft(id: string, snapshot: string) {
  try {
    localStorage.setItem(DRAFT_KEY(id), snapshot);
    return true;
  } catch {
    return false;
  }
}

function clearDraft(id: string, snapshot?: string) {
  try {
    // Older tabs can preserve a revision while changing its contents.
    if (snapshot && localStorage.getItem(DRAFT_KEY(id)) !== snapshot) return false;
    localStorage.removeItem(DRAFT_KEY(id));
    return true;
  } catch {
    return false;
  }
}

export default function AdminProductEditor() {
  const { id } = useParams<{ id: string }>();
  return <ProductEditor key={id ?? "new"} id={id} />;
}

function ProductEditor({ id }: { id?: string }) {
  const tr = useAdminText();
  const navigate = useNavigate();
  const isNew = !id || id === "new";
  const draftKey = isNew ? "new" : (id as string);

  const { data: existing, isLoading } = useProduct(isNew ? undefined : id);
  const { data: siteAutoplay, isError: autoplayError } = useSiteSetting(GALLERY_AUTOPLAY_KEY, true);
  const createMut = useCreateProduct();
  const updateMut = useUpdateProduct();
  const deleteMut = useDeleteProduct();
  const qc = useQueryClient();
  const { data: categories = [] } = useCategories();
  const createCategoryMut = useCreateCategory();
  const [{ form, revision, restored, canonical }, setEditor] = useState<EditorState>(() =>
    (isNew && loadDraft(draftKey)) || { form: BLANK() });
  const setForm = useCallback((change: SetStateAction<FormState>) => {
    const revision = crypto.randomUUID();
    setEditor(current => {
      const next = typeof change === "function" ? change(current.form) : change;
      return next === current.form ? current : { form: next, revision, restored: current.restored,
        canonical: isNew ? current.canonical : undefined };
    });
  }, [isNew]);
  const savedAutoplay = existing?.galleryAutoplay ?? null;
  const override = form.autoplayEdit ? form.autoplayEdit.value : savedAutoplay;
  const autoplayConflict = !!form.autoplayEdit && form.autoplayEdit.base !== savedAutoplay &&
    form.autoplayEdit.value !== savedAutoplay;
  const editAutoplay = (value: boolean | null) => setForm(current => ({
    ...current,
    autoplayEdit: value === savedAutoplay ? undefined : { base: savedAutoplay, value },
  }));
  const savedStyle = useRef(existing?.landingTheme);
  const lastDraft = useRef<string>();
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [hydrated, setHydrated] = useState(isNew);
  const [saving, setSaving] = useState(false);
  const [translating, setTranslating] = useState(false);
  // True while this tab holds a live draft for the current key, so the
  // discard affordance is available even without a remount.
  const [draftLive, setDraftLive] = useState(false);

  const translate = async (productId: string, opts: { silent?: boolean; overwrite?: boolean } = {}) => {
    setTranslating(true);
    try {
      const { data, error } = await supabase.functions.invoke("translate-product", {
        body: { productId, persist: true, overwrite: opts.overwrite ?? false },
      });
      if (error) throw error;
      if ((data as any)?.error) throw new Error((data as any).error);
      qc.invalidateQueries({ queryKey: qk.products });
      if (!opts.silent) {
        if ((data as any)?.skipped) toast.info(tr("Already translated. Click again to overwrite."));
        else toast.success(tr("Translated to Arabic"));
      }
      if (!(data as any)?.skipped) {
        logOperation({ category: "admin", operation: "product_translated", status: "success", metadata: { productId } });
      }
      // The translation is already persisted. Keep the draft status and
      // any Arabic fields edited while the request was running.
      const fresh = (data as any)?.translation;
      if (fresh) {
        setEditor(state => {
          const f = state.form;
          const translated = <K extends keyof FormState>(key: K, value: FormState[K]) =>
            f[key] === form[key] ? value ?? f[key] : f[key];
          return { ...state, form: {
            ...f,
            nameAr: translated("nameAr", fresh.name_ar),
            categoryAr: translated("categoryAr", fresh.category_ar),
            shortDescriptionAr: translated("shortDescriptionAr", fresh.short_description_ar),
            longDescriptionAr: translated("longDescriptionAr", fresh.long_description_ar),
            usageAr: translated("usageAr", fresh.usage_ar),
            benefitsAr: translated("benefitsAr", fresh.benefits_ar),
            ingredientsAr: translated("ingredientsAr", fresh.ingredients_ar),
          } };
        });
      }
    } catch (err: any) {
      logOperation({ category: "admin", operation: "product_translated", status: "failed", errorMessage: err.message, metadata: { productId } });
      if (!opts.silent) toast.error("Translate failed: " + (err.message || "unknown"));
    } finally {
      setTranslating(false);
    }
  };

  useEffect(() => {
    if (isNew || hydrated) return;
    if (!isLoading && !existing) {
      toast.error(tr("Product not found"));
      navigate("/admin/products");
      return;
    }
    if (existing) {
      const { id: _i, createdAt: _c, updatedAt: _u, ...rest } = existing;
      savedStyle.current = rest.landingTheme;
      setEditor(loadDraft(draftKey, rest) ?? { form: rest });
      setHydrated(true);
    }
  }, [existing, isLoading, isNew, navigate, hydrated, draftKey, tr]);

  // React Query may first hydrate from an inactive detail cache, then
  // return a newer inline or bulk change. Preserve intentional local edits.
  useEffect(() => {
    if (!hydrated || !existing || existing.landingTheme === savedStyle.current) return;
    const previous = savedStyle.current;
    savedStyle.current = existing.landingTheme;
    setEditor(state => state.form.brand === existing.brand && state.form.landingTheme === previous
      ? { ...state, form: { ...state.form, landingTheme: existing.landingTheme } }
      : state);
  }, [hydrated, existing]);

  useEffect(() => {
    if (!restored || !revision) return;
    const finish = () => {
      setDraftLive(false);
      setEditor(state => state.revision === revision
        ? { form: { ...state.form, autoplayEdit: undefined, offerReleaseEdit: undefined } }
        : state);
    };
    completedDrafts.addEventListener(revision, finish);
    return () => completedDrafts.removeEventListener(revision, finish);
  }, [restored, revision]);

  // Autosave the in-progress form to localStorage so scraped/edited data
  // survives navigation and page reload until the product is saved.
  useEffect(() => {
    if (isNew && canonical) {
      // Copy only this form's edits. Leave another tab's Add product draft alone.
      if (revision && !saveDraft(canonical, serializeDraft(form, form.landingTheme !== savedStyle.current, revision))) {
        toast.error(tr("Product created. Copy your unsaved edits before leaving this page."));
        return;
      }
      if (revision) setDraftLive(true);
      if (lastDraft.current) clearDraft("new", lastDraft.current);
      navigate(`/admin/products/${canonical}`, { replace: true });
      return;
    }
    if (revision) {
      lastDraft.current = serializeDraft(form, form.landingTheme !== savedStyle.current, revision);
      if (saveDraft(draftKey, lastDraft.current)) setDraftLive(true);
    } else if (canonical && draftKey !== canonical) {
      navigate(`/admin/products/${canonical}`, { replace: true });
    }
  }, [form, revision, canonical, draftKey, navigate, isNew, tr]);

  const update = <K extends keyof typeof form>(key: K, value: typeof form[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  // A brand change must not leave a style the new brand cannot use. The
  // uploads stay: every style shares the same section keys.
  const changeBrand = (brand: BrandKey) => {
    const landingTheme = normalizeLandingThemeForBrand(form.landingTheme, brand);
    setForm((f) => ({ ...f, brand, landingTheme }));
    if (landingTheme !== form.landingTheme) {
      toast.info(tr("Style reset to Default — it isn't available for this brand."));
    }
  };

  const fileMain = useRef<HTMLInputElement>(null);
  const fileGallery = useRef<HTMLInputElement>(null);

  // Image preview + selection state
  const [previewSrc, setPreviewSrc] = useState<string | null>(null);
  const [upscaleTarget, setUpscaleTarget] = useState<{ url: string; kind: "main" | "gallery"; index?: number } | null>(null);
  const [bulkUpscaleOpen, setBulkUpscaleOpen] = useState(false);
  const [rewriteOpen, setRewriteOpen] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());

  const baseName = (form.sku || slugify(form.name) || "product").trim() || "product";
  const productSlug = slugify(form.name) || (form.sku ? slugify(form.sku) : "") || "";
  const storageCtx = { brand: form.brand, productSlug };

  const toggleSelected = (idx: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const allSelected = form.gallery.length > 0 && selected.size === form.gallery.length;

  const toggleSelectAll = () => {
    if (allSelected) setSelected(new Set());
    else setSelected(new Set(form.gallery.map((_, i) => i)));
  };

  const downloadSelected = () => {
    const urls = Array.from(selected).sort((a, b) => a - b).map((i) => form.gallery[i]).filter(Boolean);
    if (!urls.length) return;
    downloadImagesAsZip(urls, `${baseName}-selected.zip`, baseName);
  };

  const downloadAll = () => {
    const urls = [form.mainImage, ...form.gallery].filter((u) => u && !u.startsWith("data:"));
    if (!urls.length) {
      toast.info(tr("No downloadable images"));
      return;
    }
    downloadImagesAsZip(urls, `${baseName}-all.zip`, baseName);
  };

  const uploadMain = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    try {
      const urls = await Promise.all(files.map((f) => uploadProductImage(f, storageCtx)));
      setForm((current) => {
        if (current.mainImage && !current.mainImage.startsWith("data:")) {
          return { ...current, gallery: [...current.gallery, ...urls] };
        }
        const [first, ...rest] = urls;
        return { ...current, mainImage: first, gallery: [...current.gallery, ...rest] };
      });
      toast.success(`${urls.length} image(s) uploaded`);
    } catch (err: any) {
      toast.error(err.message);
    }
    e.target.value = "";
  };

  const uploadGallery = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    try {
      const urls = await Promise.all(files.map((f) => uploadProductImage(f, storageCtx)));
      setForm((current) => ({ ...current, gallery: [...current.gallery, ...urls] }));
      toast.success(`${urls.length} image(s) added`);
    } catch (err: any) { toast.error(err.message); }
    e.target.value = "";
  };

  const removeGalleryAt = (idx: number) => {
    setForm((current) => ({ ...current, gallery: current.gallery.filter((_, i) => i !== idx) }));
    setSelected((prev) => {
      const next = new Set<number>();
      prev.forEach((i) => {
        if (i < idx) next.add(i);
        else if (i > idx) next.add(i - 1);
      });
      return next;
    });
  };

  const setAsMain = (src: string) => {
    setForm((current) => ({
      ...current,
      mainImage: src,
      gallery: [current.mainImage, ...current.gallery.filter((url) => url !== src)],
    }));
  };

  const applyImported = async (fields: ExtractedFields, images: string[], sourceUrl?: string) => {
    // Convert scraped WebP/AVIF URLs to PNG in our own storage so OpenAI
    // upscale (which rejects those formats) works downstream.
    let finalImages = images;
    if (images.length) {
      const brand = fields.brand || form.brand;
      const slug = slugify(fields.name || form.name || "_unsorted");
      finalImages = await Promise.all(
        images.map((u) => convertAndUploadImage(u, brand, slug)),
      );
      const convertedCount = finalImages.filter((u, i) => u !== images[i]).length;
      if (convertedCount > 0) {
        toast.success(`Converted ${convertedCount} image(s) to PNG`);
      }
    }

    setForm((f) => {
      const next = { ...f };
      if (sourceUrl && sourceUrl.trim()) next.sourceUrl = sourceUrl.trim();
      if (fields.name) next.name = fields.name;
      if (fields.brand) next.brand = fields.brand;
      // An imported brand must not keep a style that brand cannot use.
      if (next.brand !== f.brand) next.landingTheme = normalizeLandingThemeForBrand(next.landingTheme, next.brand);
      if (fields.category) {
        next.category = fields.category;
        // Auto-link to existing category if slug matches
        const wantedSlug = slugify(fields.category);
        const match = categories.find(
          (c) => c.slug === wantedSlug || c.nameEn.toLowerCase() === fields.category.toLowerCase(),
        );
        if (match && !next.categoryIds.includes(match.id)) {
          next.categoryIds = [match.id, ...next.categoryIds];
          next.categoryId = match.id;
        }
      }
      if (fields.tags?.length) {
        const merged = Array.from(new Set([...next.tags, ...fields.tags.map((t) => t.trim()).filter(Boolean)]));
        next.tags = merged;
      }
      if (typeof fields.price === "number" && fields.price > 0) next.price = fields.price;
      if (fields.shortDescription) next.shortDescription = fields.shortDescription;
      if (fields.longDescription) next.longDescription = fields.longDescription;
      if (fields.size) next.size = fields.size;
      if (fields.sku) next.sku = fields.sku;
      if (fields.ingredients?.length) next.ingredients = fields.ingredients;
      if (fields.benefits?.length) next.benefits = fields.benefits;
      if (fields.usage) next.usage = fields.usage;

      if (finalImages.length) {
        const isPlaceholder = next.mainImage.startsWith("data:");
        const [first, ...rest] = finalImages;
        if (isPlaceholder) {
          next.mainImage = first;
          const merged = [...rest, ...next.gallery].filter(
            (u, i, a) => a.indexOf(u) === i && u !== next.mainImage,
          );
          next.gallery = merged;
        } else {
          const merged = [...finalImages, ...next.gallery].filter(
            (u, i, a) => a.indexOf(u) === i && u !== next.mainImage,
          );
          next.gallery = merged;
        }
      }
      return next;
    });
  };

  const sortedCategories = useMemo(
    () => [...categories].sort((a, b) => a.nameEn.localeCompare(b.nameEn)),
    [categories],
  );

  const [catSearch, setCatSearch] = useState("");
  const [catOpen, setCatOpen] = useState(false);
  const filteredCategories = useMemo(() => {
    const q = catSearch.trim().toLowerCase();
    if (!q) return sortedCategories;
    return sortedCategories.filter(
      (c) =>
        c.nameEn.toLowerCase().includes(q) ||
        c.nameAr.includes(q) ||
        c.slug.toLowerCase().includes(q),
    );
  }, [sortedCategories, catSearch]);

  const setCategoryIds = (ids: string[]) => {
    setForm((f) => {
      const primary = ids[0] ?? null;
      const primaryCat = primary ? categories.find((c) => c.id === primary) : null;
      return {
        ...f,
        categoryIds: ids,
        categoryId: primary,
        category: primaryCat ? primaryCat.nameEn : (primary ? f.category : ""),
      };
    });
  };

  const toggleCategory = (catId: string) => {
    const has = form.categoryIds.includes(catId);
    const next = has
      ? form.categoryIds.filter((id) => id !== catId)
      : [...form.categoryIds, catId];
    setCategoryIds(next);
  };

  const removeCategory = (catId: string) => {
    setCategoryIds(form.categoryIds.filter((id) => id !== catId));
  };

  const createNewCategoryFromInput = async () => {
    const name = catSearch.trim();
    if (!name) return;
    const nameAr = window.prompt(`Arabic name for "${name}" (optional):`)?.trim() || "";
    const slug = slugify(name);
    try {
      const created = await createCategoryMut.mutateAsync({
        slug, nameEn: name, nameAr, imageUrl: "", bannerUrl: "", sortOrder: 0, isActive: true,
        parentId: null, visiblePages: ["curemed"], showInCarousel: true,
      });
      setCategoryIds([...form.categoryIds, created.id]);
      setCatSearch("");
      toast.success(`Category "${name}" created and added`);
    } catch (err: any) {
      toast.error("Create category failed: " + (err.message || "unknown"));
    }
  };

  const priceError =
    form.originalPrice != null && form.originalPrice > 0 && form.originalPrice <= form.price
      ? "Original price must be higher than the discounted price."
      : null;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || translating || (isNew && canonical)) return;
    if (!form.name.trim() || !form.sku.trim()) {
      toast.error(tr("Name and SKU are required"));
      return;
    }
    if (priceError) {
      toast.error(priceError);
      return;
    }
    if (autoplayConflict) {
      toast.error(tr("Gallery autoplay changed elsewhere. Review the saved setting before saving."));
      return;
    }
    // A draft may have been written by a newer editor. Only an unchanged
    // unknown layout can safely be omitted from an update.
    const unknownLayout = !!form.landingTheme && !findLandingTheme(form.landingTheme);
    if (unknownLayout && (isNew || !existing || form.brand !== existing.brand || form.landingTheme !== existing.landingTheme)) {
      toast.error(tr("This editor cannot save the draft layout. Open the latest editor or choose another layout."));
      return;
    }
    // An untouched stored choice must never ride along: the stored
    // `isOfferRelease` is destructured out so stale drafts or BLANK() defaults
    // cannot clobber a newer saved value. Only `offerReleaseEdit` is sent.
    const { autoplayEdit, galleryAutoplay: _stored, retryUpdatedAt, offerReleaseEdit, isOfferRelease: _storedOfferRelease, ...fields } = form;
    const submittedDraft = lastDraft.current;
    // The saved pair is always valid for the brand, even from a draft that
    // was restored with a style the brand cannot use.
    const payload = { ...fields, landingTheme: normalizeLandingThemeForBrand(form.landingTheme, form.brand),
      ...(autoplayEdit && { galleryAutoplay: autoplayEdit.value }),
      // New products always send an explicit boolean.
      isOfferRelease: offerReleaseEdit ?? false };
    setSaving(true);
    try {
      if (isNew) {
        const created = await createMut.mutateAsync(payload);
        toast.success(tr("Product created"));
        if (submittedDraft && clearDraft("new", submittedDraft)) setDraftLive(false);
        const canonical = created.slug || created.id;
        // Back navigation can unmount the form before the create response.
        // Only move the last snapshot this instance wrote.
        if (!mounted.current && lastDraft.current && lastDraft.current !== submittedDraft) {
          if (saveDraft(canonical, lastDraft.current)) clearDraft("new", lastDraft.current);
        }
        savedStyle.current = created.landingTheme;
        setEditor(state => {
          if (state.revision === revision) {
            // No newer toggle happened while the create request flew; the
            // created row already carries the submitted flag, so settle.
            return { form: { ...state.form, offerReleaseEdit: undefined }, canonical };
          }
          const base = created.galleryAutoplay ?? null;
          const value = state.form.autoplayEdit ? state.form.autoplayEdit.value : null;
          return { ...state, canonical, form: { ...state.form,
            autoplayEdit: value === base ? undefined : { base, value },
            // Compare against the flag actually persisted on the created row;
            // keep any newer toggle made while the request was in flight.
            offerReleaseEdit: state.form.offerReleaseEdit === created.isOfferRelease
              ? undefined
              : state.form.offerReleaseEdit,
          } };
        });
        translate(created.id, { silent: true });
      } else if (existing?.id) {
        // Arabic fields are persisted by translate-product. An older draft or a
        // save from a different tab must never write those snapshots back.
        const patch: Partial<typeof payload> = { ...payload };
        for (const key of translationFields) delete patch[key];
        // An untouched collection setting is omitted, so a legacy draft never
        // downgrades a newer saved membership.
        if (offerReleaseEdit === undefined) delete patch.isOfferRelease;
        // A newer editor may have saved a layout this build cannot interpret.
        // Omit both fields: a brand-only write would also reset unknown layouts.
        if (unknownLayout) {
          delete patch.brand;
          delete patch.landingTheme;
        }
        const updated = await updateMut.mutateAsync({
          id: existing.id, patch,
          ...(autoplayEdit && { expectedAutoplay: savedAutoplay }),
          ...(retryUpdatedAt && { expectedUpdatedAt: retryUpdatedAt }),
        });
        // Keep studio references current while the background refetch is
        // pending. The editor may be open under the slug or the UUID.
        if (id && (id === updated.slug || id === updated.id)) qc.setQueryData(qk.product(id), updated);
        toast.success(tr("Product updated"));
        // Reconcile in the same queue as edits and uploads. Only a clean
        // commit may clear the draft or redirect to a different slug.
        setEditor(state => {
          const current = state.form;
          const next = state.revision === revision
            ? { form: current, canonical: updated.slug || existing.slug || existing.id }
            : state;
          // Compare against the flag actually persisted on the updated row:
          // clearing on the submitted value would wrongly settle a newer
          // toggle made while the request was in flight.
          const settledOfferRelease = current.offerReleaseEdit === updated.isOfferRelease
            ? undefined
            : current.offerReleaseEdit;
          if (!autoplayEdit) return {
            ...next,
            form: { ...current, offerReleaseEdit: settledOfferRelease, ...(retryUpdatedAt ? { retryUpdatedAt: undefined } : {}) },
          };
          const value = current.autoplayEdit ? current.autoplayEdit.value : savedAutoplay;
          const pending = value === autoplayEdit.value ? undefined : { base: autoplayEdit.value, value };
          return { ...next, form: { ...current, autoplayEdit: pending, retryUpdatedAt: undefined, offerReleaseEdit: settledOfferRelease } };
        });
        // Storage cleanup must also run if the submitting editor is gone.
        if (revision && submittedDraft && clearDraft(draftKey, submittedDraft)) {
          completedDrafts.dispatchEvent(new Event(revision));
          setDraftLive(false);
        }
        // Auto-translate after edit, only if Arabic name still missing
        if (!updated.nameAr?.trim()) {
          translate(existing.id, { silent: true });
        }
      }
    } catch (err: any) {
      if (err.code === "PRODUCT_SYNC_FAILED") {
        if (err.committedAt) setForm(current => ({ ...current, retryUpdatedAt: err.committedAt }));
        toast.error(tr("Product saved, but category or tag sync failed. Save again to retry."));
      } else if (retryUpdatedAt && err.code === "PGRST116") {
        qc.invalidateQueries({ queryKey: qk.product(draftKey) });
        toast.error(tr("Product changed after the partial save. Review the latest product before retrying."));
      } else if (!isNew && autoplayEdit && err.code === "PGRST116") {
        // A missing row doesn't tell us which condition failed. Only the
        // comparison against the refreshed product can confirm a conflict.
        qc.invalidateQueries({ queryKey: qk.product(draftKey) });
        toast.error(tr("Could not save this product. Review the latest settings and try again."));
      } else if (isMissingOfferReleaseColumnError(err)) {
        // Old schema: the write was rejected. Keep the draft and say so in the
        // current language without leaking raw database details.
        toast.error(tr("The collection setting is unavailable. Your changes were not saved."));
      } else toast.error(tr("Could not save this product. Review your changes and try again."));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!existing?.id || isNew) return;
    if (confirm(`Delete "${form.name}"?`)) {
      try {
        await deleteMut.mutateAsync(existing.id);
        toast.success(tr("Deleted"));
        clearDraft(existing.id);
        if (id) clearDraft(id);
        navigate("/admin/products");
      } catch (err: any) { toast.error(err.message); }
    }
  };

  const discardDraft = () => {
    if (revision && lastDraft.current) clearDraft(draftKey, lastDraft.current);
    setDraftLive(false);
    if (isNew) {
      setEditor({ form: BLANK() });
    } else if (existing) {
      const { id: _i, createdAt: _c, updatedAt: _u, ...rest } = existing;
      setEditor({ form: rest });
    }
    toast.success(tr("Draft discarded"));
  };

  return (
    <form onSubmit={save} className="p-6 md:p-10 w-full max-w-none">
      <AdminPageHeader
        eyebrow={isNew ? "New product" : "Edit product"}
        eyebrowIcon={Package}
        title={isNew ? tr("Add product") : tr("Edit product")}
        gradient="violet-fuchsia-pink"
        actions={
          <>
            <Button type="button" variant="ghost" size="sm" onClick={() => navigate("/admin/products")} className="gap-1">
              <ArrowLeft className="h-4 w-4" /> {tr("Back")}
            </Button>
            {!isNew && (
              <Button type="button" variant="outline" onClick={remove} className="gap-1.5 text-destructive hover:text-destructive">
                <Trash2 className="h-4 w-4" /> {tr("Delete")}
              </Button>
            )}
            {!isNew && id && (
              <Button
                type="button"
                variant="outline"
                disabled={saving || translating || !existing?.id}
                onClick={() => existing && translate(existing.id, { overwrite: true })}
                className="gap-1.5"
              >
                <Languages className="h-4 w-4" />
                {translating ? tr("Translating…") : tr("Translate to Arabic")}
              </Button>
            )}
            <Button type="submit" disabled={!!priceError || saving || translating || (isNew && !!canonical)} className="bg-brand hover:bg-brand/90 text-white">{tr("Save")}</Button>
          </>
        }
      />


      {/* A cached row can predate our own partial save while the detail refetch is pending. */}
      {form.retryUpdatedAt && existing?.updatedAt && Date.parse(existing.updatedAt) > Date.parse(form.retryUpdatedAt) ? (
        <div role="alert" className="mb-6 flex items-center justify-between gap-3 rounded-lg border p-4">
          <p>{tr("Product changed after the partial save. Review the latest product before retrying.")}</p>
          <Button type="button" variant="outline" onClick={discardDraft}>{tr("Discard draft")}</Button>
        </div>
      ) : (restored || draftLive) && (
        <div className="mb-6 flex items-center justify-between gap-3 rounded-lg border border-brand/40 bg-brand/5 px-4 py-2.5">
          <p className="text-sm">
            <span className="font-medium text-brand">{restored ? tr("Draft restored") : tr("Unsaved draft")}</span>
            <span className="text-muted-foreground"> {restored
              ? tr("— your unsaved changes were recovered. Save to keep them, or discard to start fresh.")
              : tr("— your changes are kept in this browser until you save. Discard to revert to the saved product.")}</span>
          </p>
          <Button type="button" variant="ghost" size="sm" onClick={discardDraft} className="h-8 text-xs">
            {tr("Discard draft")}
          </Button>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-6">
          <ProductImportFromUrl onImported={applyImported} />

          {/* Core */}
          <Card className="p-6 space-y-4">
            <h2 className="font-semibold">{tr("Core")}</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={tr("Name *")}>
                <Input value={form.name} onChange={(e) => update("name", e.target.value)} required />
              </Field>
              <Field label={tr("Brand *")}>
                <Select value={form.brand} onValueChange={(v) => changeBrand(v as BrandKey)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {BRAND_LIST.map((b) => <SelectItem key={b.key} value={b.key}>{b.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
              <Field label={tr("Categories")}>
                <div className="space-y-2">
                  {form.categoryIds.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {form.categoryIds.map((cid, i) => {
                        const c = categories.find((x) => x.id === cid);
                        if (!c) return null;
                        return (
                          <Badge
                            key={cid}
                            variant="secondary"
                            className={cn(
                              "gap-1 pr-1",
                              i === 0 && "bg-brand/10 text-brand border-brand/30",
                            )}
                          >
                            {i === 0 && <Star className="h-3 w-3 fill-current" />}
                            <span>{c.nameEn}</span>
                            <button
                              type="button"
                              onClick={() => removeCategory(cid)}
                              className="ml-0.5 rounded hover:bg-foreground/10 p-0.5"
                              aria-label={`Remove ${c.nameEn}`}
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </Badge>
                        );
                      })}
                    </div>
                  )}
                  <Popover open={catOpen} onOpenChange={setCatOpen}>
                    <PopoverTrigger asChild>
                      <Button
                        type="button"
                        variant="outline"
                        role="combobox"
                        aria-expanded={catOpen}
                        className="w-full justify-between font-normal"
                      >
                        <span className="truncate text-muted-foreground">
                          {form.categoryIds.length === 0
                            ? tr("Select one or more categories")
                            : `${form.categoryIds.length} selected — add or remove`}
                        </span>
                        <ChevronsUpDown className="h-4 w-4 opacity-50 shrink-0" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
                      <div className="p-2 border-b border-border">
                        <Input
                          autoFocus
                          value={catSearch}
                          onChange={(e) => setCatSearch(e.target.value)}
                          placeholder={tr("Search or create…")}
                          className="h-8"
                        />
                      </div>
                      <div className="max-h-64 overflow-y-auto py-1">
                        {filteredCategories.length === 0 && !catSearch.trim() && (
                          <p className="px-3 py-4 text-sm text-muted-foreground text-center">
                            {tr("No categories yet.")}
                          </p>
                        )}
                        {filteredCategories.map((c) => {
                          const checked = form.categoryIds.includes(c.id);
                          return (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => toggleCategory(c.id)}
                              className={cn(
                                "w-full flex items-center gap-2 px-3 py-1.5 text-sm hover:bg-accent text-start",
                                checked && "bg-accent/50",
                              )}
                            >
                              <span
                                className={cn(
                                  "flex h-4 w-4 items-center justify-center rounded border",
                                  checked
                                    ? "bg-brand border-brand text-white"
                                    : "border-input",
                                )}
                              >
                                {checked && <Check className="h-3 w-3" />}
                              </span>
                              <span className="flex-1 truncate">
                                {c.nameEn}
                                {c.nameAr ? (
                                  <span className="text-muted-foreground"> · {c.nameAr}</span>
                                ) : null}
                              </span>
                            </button>
                          );
                        })}
                        {catSearch.trim() &&
                          !filteredCategories.some(
                            (c) => c.nameEn.toLowerCase() === catSearch.trim().toLowerCase(),
                          ) && (
                            <button
                              type="button"
                              onClick={createNewCategoryFromInput}
                              className="w-full flex items-center gap-2 px-3 py-2 text-sm border-t border-border text-brand font-medium hover:bg-accent"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              {tr("Create \"")}{catSearch.trim()}"
                            </button>
                          )}
                      </div>
                    </PopoverContent>
                  </Popover>
                  <p className="text-[10px] text-muted-foreground">
                    {tr("The first selected category (★) is used as the primary category for breadcrumbs and SEO.")}
                  </p>
                  {form.category && form.categoryIds.length === 0 && (
                    <p className="text-[10px] text-muted-foreground">{tr("Free-text:")} {form.category}</p>
                  )}
                </div>
              </Field>
              <Field label={tr("Price (KD)")}>
                <Input
                  type="number"
                  step="0.01"
                  min={0}
                  value={form.price}
                  onChange={(e) => update("price", parseFloat(e.target.value) || 0)}
                  className={priceError ? "border-destructive focus-visible:ring-destructive" : undefined}
                />
              </Field>
              <Field label={tr("Original price (KD) — optional, for sale display")}>
                <Input
                  type="number"
                  step="0.01"
                  min={0}
                  value={form.originalPrice ?? ""}
                  placeholder={tr("Leave empty if no discount")}
                  onChange={(e) => {
                    const v = e.target.value;
                    update("originalPrice", v === "" ? null : (parseFloat(v) || 0));
                  }}
                  className={priceError ? "border-destructive focus-visible:ring-destructive" : undefined}
                />
                {priceError ? (
                  <p className="text-[11px] text-destructive mt-1">{priceError}</p>
                ) : form.originalPrice && form.originalPrice > form.price && form.price > 0 ? (
                  <p className="text-[11px] text-emerald-600 mt-1">
                    {tr("Discount: -")}{Math.round((1 - form.price / form.originalPrice) * 100)}{tr("% (was KD")} {form.originalPrice.toFixed(2)} {tr("→ KD")} {form.price.toFixed(2)})
                  </p>
                ) : (
                  <p className="text-[11px] text-muted-foreground mt-1">{tr("Must be higher than price to show as discounted.")}</p>
                )}
              </Field>
              <Field label={tr("Short description")} full>
                <Textarea rows={2} value={form.shortDescription} onChange={(e) => update("shortDescription", e.target.value)} />
              </Field>
              <div className="sm:col-span-2 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70">{tr("Long description")}</span>
                  <button
                    type="button"
                    onClick={() => setRewriteOpen(true)}
                    className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
                  >
                    <Sparkles className="h-3 w-3" />
                    {tr("AI Rewrite")}
                  </button>
                </div>
                <Textarea rows={5} value={form.longDescription} onChange={(e) => update("longDescription", e.target.value)} />
              </div>
            </div>
          </Card>

          {/* Media */}
          <Card className="p-6 space-y-4">
            <h2 className="font-semibold">{tr("Media")}</h2>
            <div className="rounded-lg border p-3 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="gallery-autoplay">{tr("Product gallery autoplay")}</Label>
                {!hydrated || (override === null && !autoplayError && siteAutoplay === undefined)
                  ? <span role="status" className="text-xs text-muted-foreground">{tr("Loading…")}</span>
                  : <Switch id="gallery-autoplay" checked={galleryAutoplay(siteAutoplay, override)}
                      disabled={override === null && siteAutoplay === undefined}
                      onCheckedChange={editAutoplay} />}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>{override !== null ? tr("Custom for this product") : autoplayError
                  ? tr("Could not load the gallery default.") : tr("Using site default")}</span>
                {override !== null && <Button type="button" size="sm" variant="outline"
                  onClick={() => editAutoplay(null)}>{tr("Use site default")}</Button>}
              </div>
              {autoplayConflict && <div role="alert" className="text-sm text-destructive">
                {tr("Gallery autoplay changed elsewhere. Review the saved setting before saving.")}
                <Button type="button" size="sm" variant="outline" onClick={() => editAutoplay(savedAutoplay)}>
                  {tr("Load saved setting")}
                </Button>
              </div>}
            </div>
            <div className="flex items-start gap-4">
              <div className="relative h-32 w-32 rounded-lg overflow-hidden border border-border bg-muted shrink-0 group">
                <button
                  type="button"
                  onClick={() => setPreviewSrc(form.mainImage)}
                  className="block h-full w-full focus:outline-none focus:ring-2 focus:ring-ring"
                  title={tr("Preview")}
                >
                  <img src={form.mainImage} alt="" className="h-full w-full object-cover" />
                </button>
                <span className="absolute top-1 left-1 bg-brand text-white text-[10px] font-bold px-1.5 py-0.5 rounded pointer-events-none">{tr("MAIN")}</span>
                {isUpscaled(form.mainImage) && (
                  <Badge
                    variant="destructive"
                    className="absolute top-1.5 right-1.5 z-10 text-[9px] px-1.5 py-0 pointer-events-none"
                  >
                    {tr("Upscaled")}
                  </Badge>
                )}
                <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-1 pointer-events-none">
                  <Button
                    type="button"
                    size="icon"
                    variant="secondary"
                    className="h-7 w-7 pointer-events-auto"
                    onClick={() => setPreviewSrc(form.mainImage)}
                    title={tr("Preview")}
                  >
                    <Eye className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="secondary"
                    className="h-7 w-7 pointer-events-auto"
                    onClick={() => downloadImage(form.mainImage, `${baseName}-main`)}
                    title={tr("Download")}
                  >
                    <Download className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="secondary"
                    className="h-7 w-7 pointer-events-auto"
                    onClick={() => setUpscaleTarget({ url: form.mainImage, kind: "main" })}
                    title={tr("Upscale with AI")}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
              <div className="space-y-2">
                <p className="text-sm font-medium">{tr("Main image")}</p>
                <p className="text-xs text-muted-foreground">{tr("Uploads are added to the gallery. Hover any gallery image and click ★ to make it the main image.")}</p>
                <input type="file" ref={fileMain} accept="image/*" multiple onChange={uploadMain} className="hidden" />
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => fileMain.current?.click()} className="gap-1.5">
                    <Upload className="h-3.5 w-3.5" /> {tr("Upload")}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => downloadImage(form.mainImage, `${baseName}-main`)}
                    className="gap-1.5"
                  >
                    <Download className="h-3.5 w-3.5" /> {tr("Download")}
                  </Button>
                </div>
              </div>
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2">
                  <p className="text-sm font-medium">{tr("Gallery (")}{form.gallery.length})</p>
                  {form.gallery.length > 0 && (
                    <>
                      <Button type="button" variant="ghost" size="sm" onClick={toggleSelectAll} className="h-7 text-xs">
                        {allSelected ? tr("Clear") : tr("Select all")}
                      </Button>
                      {selected.size > 0 && (
                        <span className="text-xs text-muted-foreground">{selected.size} {tr("selected")}</span>
                      )}
                    </>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={selected.size === 0}
                    onClick={downloadSelected}
                    className="gap-1.5"
                  >
                    <Download className="h-3.5 w-3.5" /> {tr("Download selected")}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={form.gallery.length === 0 && form.mainImage.startsWith("data:")}
                    onClick={downloadAll}
                    className="gap-1.5"
                  >
                    <Download className="h-3.5 w-3.5" /> {tr("Download all")}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={form.gallery.length === 0 && (!form.mainImage || form.mainImage.startsWith("data:"))}
                    onClick={() => setBulkUpscaleOpen(true)}
                    className="gap-1.5"
                  >
                    <Sparkles className="h-3.5 w-3.5" /> {tr("Bulk upscale")}
                  </Button>
                  {!isNew && hydrated && existing && (
                    <ProductImageStudio
                      product={existing}
                      upload={(file) => uploadProductImage(file, storageCtx)}
                      onImport={(url) => setForm((current) => current.mainImage === url || current.gallery.includes(url)
                        ? current
                        : { ...current, gallery: [...current.gallery, url] })}
                    />
                  )}
                  <input type="file" ref={fileGallery} accept="image/*" multiple onChange={uploadGallery} className="hidden" />
                  <Button type="button" variant="outline" size="sm" onClick={() => fileGallery.current?.click()} className="gap-1.5">
                    <Plus className="h-3.5 w-3.5" /> {tr("Add images")}
                  </Button>
                </div>
              </div>
              {form.gallery.length === 0 ? (
                <p className="text-xs text-muted-foreground bg-muted/30 rounded-lg p-6 text-center">{tr("No gallery images yet.")}</p>
              ) : (
                <div className="grid grid-cols-4 gap-2">
                  {form.gallery.map((src, i) => (
                    <div
                      key={i}
                      className={cn(
                        "relative group aspect-square rounded-lg overflow-hidden border border-border",
                        selected.has(i) && "ring-2 ring-brand ring-offset-1",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => setPreviewSrc(src)}
                        className="block h-full w-full focus:outline-none"
                        title={tr("Preview")}
                      >
                        <img src={src} alt="" className="h-full w-full object-cover" />
                      </button>
                      {isUpscaled(src) && (
                        <Badge
                          variant="destructive"
                          className="absolute top-1.5 right-1.5 z-10 text-[9px] px-1.5 py-0 pointer-events-none"
                        >
                          {tr("Upscaled")}
                        </Badge>
                      )}
                      <div
                        className={cn(
                          "absolute top-1.5 left-1.5 z-10 rounded bg-background/80 backdrop-blur-sm p-0.5 transition-opacity",
                          selected.has(i) ? "opacity-100" : "opacity-0 group-hover:opacity-100",
                        )}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Checkbox
                          checked={selected.has(i)}
                          onCheckedChange={() => toggleSelected(i)}
                          aria-label={tr("Select image")}
                        />
                      </div>
                      <div className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-1 pointer-events-none">
                        <Button
                          type="button"
                          size="icon"
                          variant="secondary"
                          className="h-7 w-7 pointer-events-auto"
                          onClick={() => setPreviewSrc(src)}
                          title={tr("Preview")}
                        >
                          <Eye className="h-3 w-3" />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="secondary"
                          className="h-7 w-7 pointer-events-auto"
                          onClick={() => downloadImage(src, `${baseName}-${i + 1}`)}
                          title={tr("Download")}
                        >
                          <Download className="h-3 w-3" />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="secondary"
                          className="h-7 w-7 pointer-events-auto"
                          onClick={() => setUpscaleTarget({ url: src, kind: "gallery", index: i })}
                          title={tr("Upscale with AI")}
                        >
                          <Sparkles className="h-3 w-3" />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="secondary"
                          className="h-7 w-7 pointer-events-auto"
                          onClick={() => setAsMain(src)}
                          title={tr("Set as main")}
                        >
                          <Star className="h-3 w-3" />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="destructive"
                          className="h-7 w-7 pointer-events-auto"
                          onClick={() => removeGalleryAt(i)}
                          title={tr("Remove")}
                        >
                          <X className="h-3 w-3" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Card>

          {/* Details */}
          <Card className="p-6 space-y-4">
            <h2 className="font-semibold">{tr("Details")}</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={tr("Size / Variant")}>
                <Input value={form.size} onChange={(e) => update("size", e.target.value)} placeholder={tr("e.g. 250ml")} />
              </Field>
              <Field label={tr("SKU *")}>
                <Input value={form.sku} onChange={(e) => update("sku", e.target.value)} required />
              </Field>
              <Field label={tr("Ingredients (one per line)")} full>
                <Textarea rows={4} value={form.ingredients.join("\n")} onChange={(e) => update("ingredients", e.target.value.split("\n").map((s) => s.trim()))} />
              </Field>
              <Field label={tr("Benefits (one per line)")} full>
                <Textarea rows={4} value={form.benefits.join("\n")} onChange={(e) => update("benefits", e.target.value.split("\n").map((s) => s.trim()))} />
              </Field>
              <Field label={tr("How to use")} full>
                <Textarea rows={3} value={form.usage} onChange={(e) => update("usage", e.target.value)} />
              </Field>
            </div>
          </Card>

          <LandingThemeCard
            theme={form.landingTheme}
            assets={form.landingAssets}
            brand={form.brand}
            productSlug={productSlug}
            savedSlug={existing?.slug}
            onThemeChange={(theme) => update("landingTheme", theme)}
            onAssetsChange={(assets) => update("landingAssets", assets)}
          />
        </div>

        {/* Side: meta + preview */}
        <div className="space-y-6">
          <Card className="p-6 space-y-4">
            <h2 className="font-semibold">Meta</h2>
            <Field label={tr("Stock status")}>
              <Select value={form.stockStatus} onValueChange={(v: any) => update("stockStatus", v)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="in_stock">{tr("In stock")}</SelectItem>
                  <SelectItem value="low_stock">{tr("Low stock")}</SelectItem>
                  <SelectItem value="out_of_stock">{tr("Out of stock")}</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <div className="flex items-center justify-between">
              <Label htmlFor="featured" className="cursor-pointer">{tr("Featured product")}</Label>
              <Switch id="featured" checked={form.featured} onCheckedChange={(v) => update("featured", v)} />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="is-offer-release" className="cursor-pointer">{tr("Releases & Sales")}</Label>
                <Switch
                  id="is-offer-release"
                  checked={form.offerReleaseEdit ?? (isNew ? false : (existing?.isOfferRelease ?? false))}
                  disabled={!hydrated}
                  aria-describedby="is-offer-release-help"
                  onCheckedChange={(v) => setForm((f) => ({
                    ...f,
                    // Reverting to the stored choice clears the intentional edit.
                    // While a save is in flight it may commit the opposite
                    // boolean, so the stored value is not yet settled.
                    offerReleaseEdit: !saving && v === (isNew ? false : (existing?.isOfferRelease ?? false)) ? undefined : v,
                  }))}
                />
              </div>
              <p id="is-offer-release-help" className="text-xs text-muted-foreground">
                {tr("Adds this product to")} <bdi dir="ltr">/releases-sales</bdi> {tr("and shows the red Offer badge without changing its price.")}
              </p>
            </div>
            <Field label={tr("Tags (comma-separated)")}>
              <Input value={form.tags.join(", ")} onChange={(e) => update("tags", e.target.value.split(",").map((s) => s.trim()).filter(Boolean))} />
            </Field>
          </Card>

          <Card className="p-4">
            <p className="text-xs uppercase tracking-wider text-muted-foreground mb-3">{tr("Preview")}</p>
            <div data-brand={BRANDS[form.brand].themeAttr} className="rounded-2xl border border-border overflow-hidden bg-card">
              <div className={cn("aspect-square bg-brand-soft")}>
                <img src={form.mainImage} alt="" className="h-full w-full object-cover" />
              </div>
              <div className="p-3">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-brand">{BRANDS[form.brand].name} · {form.category}</p>
                <p className="font-semibold text-sm mt-1 line-clamp-2">{form.name || "Product name"}</p>
                <p className="text-sm font-bold mt-2">{tr("KD")} {form.price.toFixed(2)}</p>
              </div>
            </div>
          </Card>
        </div>
      </div>

      <ImagePreviewDialog
        src={previewSrc}
        open={!!previewSrc}
        onOpenChange={(o) => !o && setPreviewSrc(null)}
        filename={previewSrc === form.mainImage ? `${baseName}-main` : baseName}
        brand={form.brand}
        slug={productSlug}
        onConverted={(oldUrl, newUrl) => {
          setForm((f) => ({
            ...f,
            mainImage: f.mainImage === oldUrl ? newUrl : f.mainImage,
            gallery: f.gallery.map((u) => (u === oldUrl ? newUrl : u)),
          }));
          setPreviewSrc(newUrl);
        }}
      />


      <ImageUpscaleDialog
        open={!!upscaleTarget}
        onOpenChange={(o) => !o && setUpscaleTarget(null)}
        imageUrl={upscaleTarget?.url ?? ""}
        storageContext={storageCtx}
        onReplace={(newUrl) => {
          if (!upscaleTarget) return;
          if (upscaleTarget.kind === "main") {
            update("mainImage", newUrl);
          } else {
            setForm((current) => ({
              ...current,
              gallery: current.gallery.map((url, index) =>
                index === upscaleTarget.index && url === upscaleTarget.url ? newUrl : url),
            }));
          }
        }}
      />

      <BulkImageUpscaleDialog
        open={bulkUpscaleOpen}
        onOpenChange={setBulkUpscaleOpen}
        imageUrls={[form.mainImage, ...form.gallery]}
        baseName={baseName}
        storageContext={storageCtx}
        onReplaceMany={(urlMap) => {
          const remap = (u: string) => urlMap[u] ?? u;
          setForm((prev) => ({
            ...prev,
            mainImage: remap(prev.mainImage),
            gallery: prev.gallery.map(remap),
          }));
        }}
      />

      <LongDescriptionRewriteDialog
        open={rewriteOpen}
        onOpenChange={setRewriteOpen}
        content={form.longDescription}
        onApply={(text) => update("longDescription", text)}
      />
    </form>
  );
}

function Field({ label, full, children }: { label: string; full?: boolean; children: React.ReactNode }) {
  return (
    <div className={cn("space-y-1.5", full && "sm:col-span-2")}>
      <Label className="text-xs">{label}</Label>
      {children}
    </div>
  );
}
