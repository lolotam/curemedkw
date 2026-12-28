import { useEffect, useState } from "react";
import { resolveLandingMedia } from "@/lib/landingStore";
import { safeLandingMedia } from "@/lib/landingBuilder";
import { useLandingPreview } from "./LandingPreviewContext";

type MediaRequest = { consumers: number; url: Promise<string> };
const requests = new Map<string, MediaRequest>();

export function useLandingMedia(reference: string | undefined): string | undefined {
  const safe = safeLandingMedia(reference);
  const asset = safe?.startsWith("asset:") ? safe : undefined;
  const preview = useLandingPreview();
  const key = asset ? `${preview ? "draft" : "published"}:${asset}` : undefined;
  const [resolved, setResolved] = useState<{ key: string; url: string; request: MediaRequest }>();

  useEffect(() => {
    if (!key || !asset) return;
    let request = requests.get(key);
    if (!request) {
      request = { consumers: 0, url: resolveLandingMedia(asset).catch(() => "") };
      requests.set(key, request);
    }
    request.consumers += 1;
    let mounted = true;
    void request.url.then((url) => { if (mounted) setResolved({ key, url, request }); });
    return () => {
      mounted = false;
      request.consumers -= 1;
      if (request.consumers === 0) {
        requests.delete(key);
        void request.url.then((url) => { if (url.startsWith("blob:")) URL.revokeObjectURL(url); });
      }
    };
  }, [asset, key]);

  // The document requires HTTPS, but the bundled banner art ships with each web build.
  if (!key) return safe?.replace(/^https:\/\/curemedkw\.com(\/landing\/hero\/[\w-]+\.webp)$/, "$1");
  if (resolved?.key === key && requests.get(key) === resolved.request) return resolved.url || undefined;
}
