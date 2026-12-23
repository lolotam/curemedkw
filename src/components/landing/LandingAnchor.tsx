import type { ComponentPropsWithoutRef } from "react";
import { Link } from "react-router-dom";
import { safeLandingLink } from "@/lib/landingBuilder";
import { useLandingPreview } from "./LandingPreviewContext";

type LandingAnchorProps = Omit<ComponentPropsWithoutRef<"a">, "href"> & {
  href?: string;
  preview?: boolean;
};

export function LandingAnchor({ href, preview, onClick, ...props }: LandingAnchorProps) {
  const draftPreview = useLandingPreview();
  const destination = safeLandingLink(href);
  if (!destination) return null;
  // A preview anchor can never navigate: no href, no click handler, marked
  // aria-disabled. Section shortcuts (starting with "#") stay clickable so a
  // publisher can still scroll their draft.
  if ((preview ?? draftPreview) && !destination.startsWith("#")) {
    return <a {...props} aria-disabled="true" />;
  }
  return destination.startsWith("/")
    ? <Link {...props} to={destination} onClick={onClick} />
    : <a {...props} href={destination} onClick={onClick} />;
}
