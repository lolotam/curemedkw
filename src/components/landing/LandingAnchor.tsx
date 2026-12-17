import type { ComponentPropsWithoutRef } from "react";
import { Link } from "react-router-dom";
import { safeLandingLink } from "@/lib/landingBuilder";
import { useLandingPreview } from "./LandingPreviewContext";

type LandingAnchorProps = Omit<ComponentPropsWithoutRef<"a">, "href"> & {
  href?: string;
  preview?: boolean;
};

export function LandingAnchor({ href, preview, ...props }: LandingAnchorProps) {
  const draftPreview = useLandingPreview();
  const destination = safeLandingLink(href);
  if (!destination) return null;
  if ((preview ?? draftPreview) && !destination.startsWith("#")) {
    return <a {...props} aria-disabled="true" />;
  }
  return destination.startsWith("/")
    ? <Link {...props} to={destination} />
    : <a {...props} href={destination} />;
}
