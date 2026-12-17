import { useAdminText } from "@/lib/adminText";
import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Loader2, Sparkles, Cpu, CheckCircle2, AlertCircle, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { useAiModels } from "@/lib/aiModels";
import { PROVIDER_LABELS } from "@/lib/aiProviders";
import { Link } from "react-router-dom";
import {
  DEFAULT_UPSCALE_TARGET_SIZE,
  UPSCALE_TARGET_OPTIONS,
  startUpscale,
  dismissUpscale,
  useUpscaleJob,
  type UpscaleEngine,
  type UpscaleTargetSize,
} from "@/lib/jobs/upscaleJobs";
import { useTick } from "@/lib/jobs/jobStore";
import { usePicsartEngineEnabled } from "@/lib/db";

type Mode = "standard" | "ultra";

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  imageUrl: string;
  onReplace: (newUrl: string) => void;
  storageContext?: { brand?: string; productSlug?: string };
}

function formatMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return m > 0 ? `${m}:${String(s).padStart(2, "0")}` : `0:${String(s).padStart(2, "0")}`;
}

function LiveTimerBadge({ startedAt }: { startedAt: number }) {
  useTick(1000);
  const ms = Date.now() - startedAt;
  return (
    <span className="absolute top-2 right-2 z-10 inline-flex items-center gap-1 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-mono font-medium text-white backdrop-blur-sm animate-pulse">
      <Loader2 className="h-3 w-3 animate-spin" />
      {formatMs(ms)}
    </span>
  );
}

export default function ImageUpscaleDialog({ open, onOpenChange, imageUrl, onReplace, storageContext }: Props) {
  const tr = useAdminText();
  const { data: picsartEnabled = true } = usePicsartEngineEnabled();
  const [engine, setEngine] = useState<UpscaleEngine>(picsartEnabled ? "picsart" : "ai");
  const [mode, setMode] = useState<Mode>("standard");
  const [targetSize, setTargetSize] = useState<UpscaleTargetSize>(DEFAULT_UPSCALE_TARGET_SIZE);
  const [format, setFormat] = useState<"JPG" | "PNG" | "WEBP">("JPG");
  const [extraInstructions, setExtraInstructions] = useState("");

  const { slots } = useAiModels();

  // Force AI engine when PICSART is disabled by admin flag.
  useEffect(() => {
    if (!picsartEnabled && engine === "picsart") setEngine("ai");
  }, [picsartEnabled, engine]);

  // 2K is PICSART-only; gpt-image-2's max edit canvas is 1536. Clamp on engine switch.
  useEffect(() => {
    if (engine === "ai" && targetSize === 2048) setTargetSize(1536);
  }, [engine, targetSize]);

  const job = useUpscaleJob(imageUrl);
  const loading = job?.status === "running";
  const resultUrl = job?.status === "done" ? job.resultUrl : undefined;
  const elapsedMs = job?.finishedAt && job.startedAt ? job.finishedAt - job.startedAt : null;
  useToastOnceRef(job);

  const handleGenerate = async () => {
    if (!imageUrl) return;
    void startUpscale(imageUrl, {
      engine,
      mode,
      targetSize,
      format,
      extraInstructions: extraInstructions.trim() || undefined,
      brand: storageContext?.brand,
      productSlug: storageContext?.productSlug,
    });
  };

  const handleSave = () => {
    if (!resultUrl) return;
    onReplace(resultUrl);
    toast.success(tr("Image replaced — remember to save the product"));
    dismissUpscale(imageUrl);
    onOpenChange(false);
  };

  const handleClear = () => {
    dismissUpscale(imageUrl);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-brand" /> {tr("Upscale image")}
          </DialogTitle>
          <DialogDescription>
            {tr("Increase resolution with PICSART, or use an AI image model with automatic fallback. Jobs continue running if you close this dialog or switch tabs.")}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <p className="text-sm font-medium">{tr("Original")}</p>
            <div className="aspect-square rounded-lg overflow-hidden border border-border bg-muted">
              {imageUrl ? <img src={imageUrl} alt={tr("Original")} className="h-full w-full object-contain" /> : null}
            </div>
          </div>
          <div className="space-y-2">
            <p className="text-sm font-medium">{tr("Result")}</p>
            <div className="relative aspect-square rounded-lg overflow-hidden border border-border bg-muted flex items-center justify-center">
              {loading ? (
                <>
                  <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                  <LiveTimerBadge startedAt={job!.startedAt} />
                </>
              ) : resultUrl ? (
                <>
                  <img src={resultUrl} alt={tr("Upscaled")} className="h-full w-full object-contain" />
                  {elapsedMs != null && (
                    <span className="absolute top-2 right-2 z-10 inline-flex items-center gap-1 rounded-full bg-emerald-600/80 px-2 py-0.5 text-[11px] font-mono font-medium text-white backdrop-blur-sm">
                      <CheckCircle2 className="h-3 w-3" />
                      {formatMs(elapsedMs)}
                    </span>
                  )}
                </>
              ) : job?.status === "error" ? (
                <div className="flex flex-col items-center gap-2 px-4 text-center">
                  <AlertCircle className="h-6 w-6 text-destructive" />
                  <span className="text-xs text-destructive line-clamp-3">{job.error}</span>
                  <Button variant="ghost" size="sm" onClick={handleClear} className="h-7 text-xs">
                    <RotateCcw className="h-3 w-3 mr-1" /> {tr("Clear")}
                  </Button>
                </div>
              ) : (
                <span className="text-xs text-muted-foreground">{tr("No result yet")}</span>
              )}
            </div>
            {job?.status === "done" && job.meta && (
              <p className="text-[11px] text-muted-foreground truncate">
                {job.meta}
                {elapsedMs != null && <span className="ml-1 font-mono text-muted-foreground/70">· {formatMs(elapsedMs)}</span>}
              </p>
            )}
          </div>
        </div>

        <div className="space-y-4 pt-2">
          <div className="space-y-2">
            <Label className="text-sm font-medium">{tr("Engine")}</Label>
            <RadioGroup
              value={engine}
              onValueChange={(v) => setEngine(v as UpscaleEngine)}
              className="grid grid-cols-1 sm:grid-cols-2 gap-2"
            >
              {picsartEnabled && (
                <label className="flex items-start gap-3 rounded-md border border-border p-3 cursor-pointer hover:bg-muted/40">
                  <RadioGroupItem value="picsart" id="e-pic" className="mt-0.5" />
                  <div>
                    <div className="text-sm font-medium">PICSART</div>
                    <div className="text-xs text-muted-foreground">{tr("Deterministic resolution increase. Best for sharp product-image upscaling.")}</div>
                  </div>
                </label>
              )}
              <label className="flex items-start gap-3 rounded-md border border-border p-3 cursor-pointer hover:bg-muted/40">
                <RadioGroupItem value="ai" id="e-ai" className="mt-0.5" />
                <div>
                  <div className="text-sm font-medium">{tr("AI image model")}</div>
                  <div className="text-xs text-muted-foreground">{tr("Uses Primary → Fallback #2 → #3 from /admin/models with the saved upscaling prompt.")}</div>
                </div>
              </label>
            </RadioGroup>
          </div>

          {engine === "picsart" ? (
            <>
              <div className="space-y-2">
                <Label className="text-sm font-medium">{tr("Mode")}</Label>
                <RadioGroup
                  value={mode}
                  onValueChange={(v) => setMode(v as Mode)}
                  className="grid grid-cols-1 sm:grid-cols-2 gap-2"
                >
                  <label className="flex items-start gap-3 rounded-md border border-border p-3 cursor-pointer hover:bg-muted/40">
                    <RadioGroupItem value="standard" id="m-std" className="mt-0.5" />
                    <div>
                      <div className="text-sm font-medium">{tr("Standard")}</div>
                      <div className="text-xs text-muted-foreground">{tr("For sharp images. Up to 8×.")}</div>
                    </div>
                  </label>
                  <label className="flex items-start gap-3 rounded-md border border-border p-3 cursor-pointer hover:bg-muted/40">
                    <RadioGroupItem value="ultra" id="m-ultra" className="mt-0.5" />
                    <div>
                      <div className="text-sm font-medium">Ultra</div>
                      <div className="text-xs text-muted-foreground">{tr("AI denoise. Best for low-res / faces. Up to 16×.")}</div>
                    </div>
                  </label>
                </RadioGroup>
              </div>
            </>
          ) : (
            <div className="space-y-3">
              <div className="rounded-md border border-border bg-muted/30 p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{tr("Model fallback chain")}</p>
                  <Link to="/admin/models" className="text-[11px] text-brand hover:underline">{tr("Edit in /admin/models")}</Link>
                </div>
                <ol className="space-y-1 text-xs">
                  {slots.image.map((s, i) => (
                    <li key={i} className="flex items-center gap-2">
                      <span className="inline-flex h-5 w-5 items-center justify-center rounded bg-background border border-border text-[10px] font-bold">{i + 1}</span>
                      <Cpu className="h-3 w-3 text-muted-foreground" />
                      <span className="font-medium">{PROVIDER_LABELS[s.provider]}</span>
                      <span className="font-mono text-muted-foreground truncate">{s.model || "(not set)"}</span>
                    </li>
                  ))}
                </ol>
              </div>
              <div className="space-y-2">
                <Label className="text-sm font-medium">{tr("Extra instructions (optional)")}</Label>
                <Textarea
                  value={extraInstructions}
                  onChange={(e) => setExtraInstructions(e.target.value)}
                  placeholder={tr("e.g. Keep the background pure white")}
                  rows={3}
                />
                <p className="text-[11px] text-muted-foreground">
                  {tr("Appended to the saved upscaling prompt. AI models do not change pixel dimensions deterministically.")}
                </p>
              </div>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label className="text-sm font-medium">{tr("Quality / target size")}</Label>
              <Select value={String(targetSize)} onValueChange={(v) => setTargetSize(Number(v) as UpscaleTargetSize)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {UPSCALE_TARGET_OPTIONS
                    .filter((option) => engine === "picsart" || option.value !== 2048)
                    .map((option) => (
                      <SelectItem key={option.value} value={String(option.value)}>
                        {option.label}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground">
                {engine === "picsart"
                  ? UPSCALE_TARGET_OPTIONS.find((o) => o.value === targetSize)?.description
                  : UPSCALE_TARGET_OPTIONS.find((o) => o.value === targetSize)?.aiDescription}
              </p>
            </div>
            {engine === "picsart" && (
              <div className="space-y-2">
                <Label className="text-sm font-medium">{tr("Output format")}</Label>
                <Select value={format} onValueChange={(v) => setFormat(v as "JPG" | "PNG" | "WEBP")}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="JPG">JPG</SelectItem>
                    <SelectItem value="PNG">PNG</SelectItem>
                    <SelectItem value="WEBP">WEBP</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {tr("Close")}
          </Button>
          <Button onClick={handleGenerate} disabled={loading || !imageUrl} variant="secondary">
            {loading ? <><Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> {tr("Upscaling…")}</> : <><Sparkles className="h-4 w-4 mr-1.5" /> {tr("Generate")}</>}
          </Button>
          <Button onClick={handleSave} disabled={!resultUrl}>
            {tr("Use this image")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Show a toast exactly once per finished job (when the dialog is open).
 * Avoids spamming on remounts.
 */
function useToastOnceRef(job: ReturnType<typeof useUpscaleJob>) {
  const [lastKey, setLastKey] = useState<string | null>(null);
  useEffect(() => {
    if (!job || job.status === "running") return;
    const key = `${job.startedAt}:${job.status}`;
    if (key === lastKey) return;
    setLastKey(key);
    if (job.status === "done") toast.success("Upscale complete");
    else if (job.status === "error") toast.error(job.error || "Upscale failed");
  }, [job?.status, job?.startedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  return lastKey;
}
