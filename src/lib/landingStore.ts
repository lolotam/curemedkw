import { safeLandingMedia } from "./landingBuilder";
export { PUBLISHED_LANDING_QUERY } from "./landingBuilder";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/clientRuntime";
import type { Database, Json } from "@/integrations/supabase/types";

type Draft = { version: number; document: unknown | null };
type Revision = { id: string; createdAt: string };

type LandingDatabase = Database & {
  public: {
    Functions: {
      landing_get_draft: { Args: never; Returns: Draft };
      landing_get_published: { Args: never; Returns: Json };
      landing_save_draft: {
        Args: { p_expected_version: number; p_document: Json };
        Returns: number;
      };
      landing_publish: { Args: { p_expected_version: number }; Returns: number };
      landing_unpublish: { Args: never; Returns: undefined };
      landing_list_revisions: { Args: never; Returns: Revision[] };
      landing_restore_to_draft: {
        Args: { p_id: string; p_expected_version: number };
        Returns: number;
      };
    };
  };
};

const client = supabase as unknown as SupabaseClient<LandingDatabase>;
const bucket = "landing-media";
const maxMediaBytes = 50 * 1024 * 1024;
const allowedMedia = new Set([
  "image/jpeg", "image/png", "image/webp", "image/avif", "image/gif", "video/mp4", "video/webm",
]);
const assetRef = /^asset:([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;

export async function getDraft(): Promise<Draft> {
  const { data, error } = await client.rpc("landing_get_draft");
  if (error) throw error;
  return data;
}

export async function getPublished(): Promise<unknown | null> {
  const { data, error } = await client.rpc("landing_get_published");
  if (error) throw error;
  return data;
}

export async function saveDraft(expectedVersion: number, document: unknown): Promise<number> {
  const { data, error } = await client.rpc("landing_save_draft", {
    p_expected_version: expectedVersion,
    // The database validates the submitted JSON before a revision is committed.
    p_document: document as Json,
  });
  if (error) throw error;
  return data;
}

export async function publish(expectedVersion: number): Promise<number> {
  const { data, error } = await client.rpc("landing_publish", { p_expected_version: expectedVersion });
  if (error) throw error;
  return data;
}

export async function unpublish(): Promise<void> {
  const { error } = await client.rpc("landing_unpublish");
  if (error) throw error;
}

export async function listRevisions(): Promise<Revision[]> {
  const { data, error } = await client.rpc("landing_list_revisions");
  if (error) throw error;
  return data;
}

export async function restoreToDraft(id: string, expectedVersion: number): Promise<number> {
  const { data, error } = await client.rpc("landing_restore_to_draft", {
    p_id: id,
    p_expected_version: expectedVersion,
  });
  if (error) throw error;
  return data;
}

export async function uploadLandingMedia(file: File): Promise<string> {
  if (!allowedMedia.has(file.type) || file.size === 0 || file.size > maxMediaBytes) {
    throw new Error("Unsupported landing media type or size");
  }

  const id = crypto.randomUUID();
  const { error } = await client.storage.from(bucket).upload(id, file, {
    upsert: false,
    cacheControl: "0",
    contentType: file.type,
  });
  if (error) throw error;
  return "asset:" + id;
}

/** The caller owns the lifetime of returned blob URLs and should revoke them when released. */
export async function resolveLandingMedia(ref: string): Promise<string> {
  if (!safeLandingMedia(ref)) return "";
  const id = assetRef.exec(ref)?.[1];
  if (id) {
    // A regular private download checks the current publication for each request.
    // A signed Storage URL could outlive the publication that authorized it.
    const { data, error } = await client.storage.from(bucket).download(id);
    if (error) throw error;
    return URL.createObjectURL(data);
  }

  return new URL(ref).href;
}
