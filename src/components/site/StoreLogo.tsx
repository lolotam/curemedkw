import defaultLogo from "@/assets/curemed-logo.png";
import { LandingAnchor } from "@/components/landing/LandingAnchor";
import { useBrandingLogo, useBrandingLogoRemoveBg } from "@/lib/db";
import { cn } from "@/lib/utils";

interface StoreLogoProps {
  /** Classes for the wrapping home link. */
  className?: string;
  /** Size and fit classes for the logo image. */
  imgClassName?: string;
  /** false renders the visible "CureMed" text instead of the image. */
  showImage?: boolean;
  /** Keeps the mark inert inside a draft preview (aria-disabled, no href). */
  preview?: boolean;
  width?: number;
  height?: number;
  loading?: "eager" | "lazy";
}

/**
 * The single CureMed store mark for every storefront position — shared
 * header, footer, sticky product bar and landing pages. It owns the site
 * logo lookup with its built-in fallback, the exact accessible name and the
 * one home destination, so callers choose presentation only and can never
 * substitute artwork, a name or a destination (Constitution VI).
 */
export function StoreLogo({
  className,
  imgClassName,
  showImage = true,
  preview,
  width,
  height,
  loading,
}: StoreLogoProps) {
  const { data: brandingLogo } = useBrandingLogo();
  const { data: removeBg } = useBrandingLogoRemoveBg();
  return (
    <LandingAnchor href="/curemed" preview={preview} className={className}>
      {showImage === false ? <strong>CureMed</strong> : (
        <img
          src={brandingLogo?.trim() || defaultLogo}
          alt="CureMed"
          width={width}
          height={height}
          loading={loading}
          className={cn("brand-logo-img", removeBg && "brand-logo-img--remove-white", imgClassName)}
        />
      )}
    </LandingAnchor>
  );
}
