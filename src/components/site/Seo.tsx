import { Helmet } from "react-helmet-async";
import { absoluteImageUrl, absoluteUrl, serializeJsonLd } from "@/lib/siteSeo";

interface SeoProps {
  title: string;
  description: string;
  /** Route path starting with `/`. Used for canonical and og:url on the production origin (never the current host). */
  path: string;
  /** Optional JSON-LD object(s) to append. */
  jsonLd?: Record<string, unknown> | Record<string, unknown>[];
  /** Optional og:image override. */
  image?: string;
  ogType?: "website" | "article" | "product";
  /** When true, emit `<meta name="robots" content="noindex, follow">` and skip canonical/og:url. */
  noindex?: boolean;
}

/**
 * Per-route head: title, description, canonical, og:* and optional JSON-LD.
 * The server emits the initial Helmet tags. The SPA reconciles them on navigation.
 */
export function Seo({ title, description, path, jsonLd, image, ogType = "website", noindex = false }: SeoProps) {
  const url = absoluteUrl(path);
  const imageUrl = absoluteImageUrl(image);
  const schemas = jsonLd ? (Array.isArray(jsonLd) ? jsonLd : [jsonLd]) : [];
  return (
    <Helmet>
      <title>{title}</title>
      <meta name="description" content={description} />
      {noindex ? (
        <meta name="robots" content="noindex, follow" />
      ) : (
        <link rel="canonical" href={url} />
      )}
      <meta property="og:type" content={ogType} />
      {!noindex && <meta property="og:url" content={url} />}
      <meta property="og:title" content={title} />
      <meta property="og:description" content={description} />
      {imageUrl ? <meta property="og:image" content={imageUrl} /> : null}
      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:title" content={title} />
      <meta name="twitter:description" content={description} />
      {imageUrl ? <meta name="twitter:image" content={imageUrl} /> : null}
      {schemas.map((s, i) => (
        <script key={i} type="application/ld+json">{serializeJsonLd(s)}</script>
      ))}
    </Helmet>
  );
}

