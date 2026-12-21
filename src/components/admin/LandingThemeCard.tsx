import { useAdminText } from "@/lib/adminText";
import { productLandingAssets } from "@/lib/productLandingAssets";
import { useI18n } from "@/lib/i18n";
import { useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Layout, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { uploadProductImage, type BrandKey } from "@/lib/db";
import {
  DEFAULT_LANDING_THEME_OPTION,
  NO_LANDING_THEME,
  findLandingTheme,
  findProductLandingTheme,
  landingThemeDescription,
  landingThemeLabel,
  landingThemeOptionsForBrand,
  type LandingAssets,
  type LandingSection,
} from "@/lib/landingThemes";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

interface Props {
  theme: string;
  assets: LandingAssets;
  brand: BrandKey;
  productSlug: string;
  savedSlug?: string;
  onThemeChange: (theme: string) => void;
  onAssetsChange: (assets: LandingAssets) => void;
}

const ASPECT_CLASS: Record<LandingSection["aspect"], string> = {
  "16/9": "aspect-video",
  "1/1": "aspect-square",
};

export function LandingThemeCard({
  theme,
  assets,
  brand,
  productSlug,
  savedSlug,
  onThemeChange,
  onAssetsChange,
}: Props) {
  const tr = useAdminText();
  const { lang } = useI18n();
  const options = landingThemeOptionsForBrand(brand);
  const selected = findProductLandingTheme(theme, brand);
  const displayedAssets = productLandingAssets(selected, brand, savedSlug ?? "", assets);
  // A style the brand cannot use (saved before the brand was restricted)
  // renders as the default page; say so instead of showing an empty dropdown.
  const unavailable = !selected && theme ? findLandingTheme(theme) : null;
  const unknown = !!theme && !selected && !unavailable;

  const setSection = (sectionId: string, urls: string[]) =>
    onAssetsChange({ ...assets, [sectionId]: urls });

  const selectTheme = (next: string) => {
    // Keep all uploads, even sections hidden by the next style.
    onThemeChange(next === DEFAULT_LANDING_THEME_OPTION ? NO_LANDING_THEME : next);
  };

  return (
    <Card className="p-6 space-y-4">
      <div className="flex items-center gap-2">
        <Layout className="h-4 w-4 text-brand" />
        <h2 className="font-semibold">{tr("Landing page")}</h2>
      </div>

      <div className="space-y-1.5">
        <Label className="text-xs">{tr("Page layout")}</Label>
        <Select
          value={unknown ? "" : selected?.id ?? DEFAULT_LANDING_THEME_OPTION}
          onValueChange={selectTheme}
        >
          <SelectTrigger aria-label={tr("Page layout")}>
            <SelectValue placeholder={tr("Unrecognized layout")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={DEFAULT_LANDING_THEME_OPTION}>{tr("Default product page")}</SelectItem>
            {options.map((themeOption) => (
              <SelectItem key={themeOption.id} value={themeOption.id}>
                {landingThemeLabel(themeOption, lang)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-[11px] text-muted-foreground">
          {unknown
            ? tr("Open the latest editor to see this layout, or select a replacement.")
            : selected
            ? landingThemeDescription(selected, lang)
            : tr("The standard two-column product page with gallery, price and details.")}
        </p>
        {unavailable && (
          <p className="text-[11px] text-destructive">
            {landingThemeLabel(unavailable, lang)} — {tr("this saved style isn't available for this brand, so the product shows the default page. Saving resets it to Default.")}
          </p>
        )}
      </div>

      {selected && (
        <div className="space-y-5 border-t border-border pt-4">
          <p className="text-[11px] text-muted-foreground">
            {tr("Section headings and text come from this product's own fields — name, short description, Benefits, Ingredients and How to use. Upload the imagery for each section below. Sections with no images are skipped.")}
          </p>
          {selected.sections.map((section) => (
            <SectionUploader
              key={section.id}
              section={section}
              urls={displayedAssets[section.id] ?? []}
              brand={brand}
              productSlug={productSlug}
              onChange={(urls) => setSection(section.id, urls)}
            />
          ))}
        </div>
      )}
    </Card>
  );
}

function SectionUploader({
  section,
  urls,
  brand,
  productSlug,
  onChange,
}: {
  section: LandingSection;
  urls: string[];
  brand: BrandKey;
  productSlug: string;
  onChange: (urls: string[]) => void;
}) {
  const tr = useAdminText();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const full = urls.length >= section.max;

  const upload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (!files.length) return;
    const room = section.max - urls.length;
    if (files.length > room) {
      toast.info(`${section.label} holds ${section.max} image(s) — using the first ${room}.`);
    }
    setBusy(true);
    try {
      const uploaded = await Promise.all(
        files.slice(0, room).map((file) =>
          uploadProductImage(file, {
            brand,
            productSlug,
            subfolder: `landing/${section.id}`,
          }),
        ),
      );
      onChange([...urls, ...uploaded]);
      toast.success(`${uploaded.length} image(s) added to ${section.label}`);
    } catch (err) {
      toast.error((err as Error).message || "Upload failed");
    } finally {
      setBusy(false);
    }
  };

  const move = (from: number, to: number) => {
    if (to < 0 || to >= urls.length) return;
    const next = [...urls];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    onChange(next);
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium">{tr(section.label)}</p>
          <p className="text-[11px] text-muted-foreground">{tr(section.hint)}</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
            {section.aspect} · {urls.length}/{section.max}
          </span>
          <input
            type="file"
            ref={input}
            accept="image/*"
            multiple={section.max > 1}
            onChange={upload}
            className="hidden"
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy || full}
            onClick={() => input.current?.click()}
            className="gap-1.5"
          >
            <Plus className="h-3.5 w-3.5" /> {busy ? tr("Uploading…") : tr("Upload")}
          </Button>
        </div>
      </div>

      {urls.length === 0 ? (
        <p className="rounded-lg bg-muted/30 p-4 text-center text-xs text-muted-foreground">
          {tr("No images — this section will not appear on the page.")}
        </p>
      ) : (
        <div className={cn("grid gap-2", section.max > 1 ? "grid-cols-3" : "grid-cols-1")}>
          {urls.map((src, i) => (
            <div
              key={src}
              className={cn(
                "group relative overflow-hidden rounded-lg border border-border bg-muted",
                ASPECT_CLASS[section.aspect],
              )}
            >
              <img src={src} alt="" className="h-full w-full object-cover" />
              <span className="absolute top-1 left-1 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-bold text-white">
                {i + 1}
              </span>
              <div className="absolute inset-x-0 bottom-0 flex flex-wrap items-center justify-center gap-1 bg-black/55 py-1 transition-opacity [@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">
                {section.max > 1 && (
                  <>
                    <Button
                      type="button"
                      size="icon"
                      variant="secondary"
                      className="h-7 w-7"
                      disabled={busy || i === 0}
                      onClick={() => move(i, i - 1)}
                      title={tr("Move earlier")}
                    >
                      <ArrowLeft className="h-3 w-3" />
                    </Button>
                    <Button
                      type="button"
                      size="icon"
                      variant="secondary"
                      className="h-7 w-7"
                      disabled={busy || i === urls.length - 1}
                      onClick={() => move(i, i + 1)}
                      title={tr("Move later")}
                    >
                      <ArrowRight className="h-3 w-3" />
                    </Button>
                  </>
                )}
                <Button
                  type="button"
                  size="icon"
                  variant="destructive"
                  className="h-7 w-7"
                  disabled={busy}
                  onClick={() => onChange(urls.filter((_, idx) => idx !== i))}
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
  );
}
