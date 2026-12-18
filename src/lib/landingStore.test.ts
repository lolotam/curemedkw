import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getDraft, getPublished, listRevisions, publish, resolveLandingMedia,
  restoreToDraft, saveDraft, unpublish, uploadLandingMedia,
} from "./landingStore";

const { rpc, storageFrom, upload, download } = vi.hoisted(() => ({
  rpc: vi.fn(),
  storageFrom: vi.fn(),
  upload: vi.fn(),
  download: vi.fn(),
}));

vi.mock("@/integrations/supabase/clientRuntime", () => ({
  supabase: { rpc, storage: { from: storageFrom } },
}));

const id = "12345678-1234-4321-8123-123456789abc";
const ref = "asset:" + id;
const document = { schemaVersion: 1, pageKey: "curemed", sections: [] };

beforeEach(() => {
  vi.resetAllMocks();
  storageFrom.mockReturnValue({ upload, download });
});

describe("landingStore RPCs", () => {
  it("reads the initial and published states", async () => {
    const initial = { version: 0, document: null };
    rpc.mockResolvedValueOnce({ data: initial }).mockResolvedValueOnce({ data: null })
      .mockResolvedValueOnce({ data: document });
    await expect(getDraft()).resolves.toEqual(initial);
    await expect(getPublished()).resolves.toBeNull();
    await expect(getPublished()).resolves.toEqual(document);
    expect(rpc.mock.calls).toEqual([
      ["landing_get_draft"], ["landing_get_published"], ["landing_get_published"],
    ]);
  });

  it("forwards CAS versions and keeps publishing explicit", async () => {
    rpc.mockResolvedValueOnce({ data: 1 }).mockResolvedValueOnce({ data: 1 })
      .mockResolvedValueOnce({ data: 2 });
    await expect(saveDraft(0, document)).resolves.toBe(1);
    await expect(publish(1)).resolves.toBe(1);
    await expect(restoreToDraft(id, 1)).resolves.toBe(2);
    expect(rpc.mock.calls).toEqual([
      ["landing_save_draft", { p_expected_version: 0, p_document: document }],
      ["landing_publish", { p_expected_version: 1 }],
      ["landing_restore_to_draft", { p_id: id, p_expected_version: 1 }],
    ]);
  });

  it("unpublishes through the admin RPC and surfaces its errors", async () => {
    const denied = { code: "42501", message: "permission denied" };
    rpc.mockResolvedValueOnce({ data: null }).mockResolvedValueOnce({ error: denied });
    await expect(unpublish()).resolves.toBeUndefined();
    expect(rpc).toHaveBeenCalledWith("landing_unpublish");
    await expect(unpublish()).rejects.toBe(denied);
  });

  it("preserves history metadata and database conflict errors", async () => {
    const revisions = [{ id, createdAt: "2026-12-18T00:00:00Z" }];
    const conflict = { code: "PT409", message: "Landing draft version conflict" };
    rpc.mockResolvedValueOnce({ data: revisions }).mockResolvedValueOnce({ error: conflict });
    await expect(listRevisions()).resolves.toEqual(revisions);
    expect(rpc).toHaveBeenCalledWith("landing_list_revisions");
    await expect(saveDraft(0, document)).rejects.toBe(conflict);
  });
});

describe("landingStore media", () => {
  it("uploads an immutable object under a new UUID without publishing", async () => {
    const file = new File(["fixture"], "unused-name.png", { type: "image/png" });
    upload.mockResolvedValue({});
    const result = await uploadLandingMedia(file);
    expect(result).toMatch(/^asset:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
    expect(storageFrom).toHaveBeenCalledWith("landing-media");
    expect(upload).toHaveBeenCalledWith(result.slice(6), file, {
      upsert: false, cacheControl: "0", contentType: "image/png",
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("rejects empty, disallowed and oversized files before uploading", async () => {
    const empty = new File([], "empty.webp", { type: "image/webp" });
    const svg = new File(["<svg/>"], "icon.svg", { type: "image/svg+xml" });
    const large = new File(["fixture"], "video.mp4", { type: "video/mp4" });
    Object.defineProperty(large, "size", { value: 50 * 1024 * 1024 + 1 });
    for (const file of [empty, svg, large]) {
      await expect(uploadLandingMedia(file)).rejects.toThrow("Unsupported landing media type or size");
    }
    expect(upload).not.toHaveBeenCalled();
  });

  it("downloads private media through Storage and throws access errors", async () => {
    const blob = new Blob(["fixture"], { type: "image/png" });
    const createObjectURL = vi.fn().mockReturnValue("blob:fixture");
    const OriginalURL = URL;
    vi.stubGlobal("URL", class extends OriginalURL {
      static createObjectURL = createObjectURL;
    });
    try {
      const forbidden = { status: 403, message: "Forbidden" };
      download.mockResolvedValueOnce({ data: blob }).mockResolvedValueOnce({ error: forbidden });
      await expect(resolveLandingMedia(ref)).resolves.toBe("blob:fixture");
      expect(storageFrom).toHaveBeenCalledWith("landing-media");
      expect(download).toHaveBeenCalledWith(id);
      expect(createObjectURL).toHaveBeenCalledWith(blob);
      await expect(resolveLandingMedia(ref)).rejects.toBe(forbidden);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("passes through safe HTTPS and ignores invalid or credentialed references", async () => {
    const safe = "https://example.invalid/photo.png?width=400";
    await expect(resolveLandingMedia(safe)).resolves.toBe(safe);
    for (const invalid of [
      "asset:../unsafe", "data:image/png;base64,aa", "http://example.invalid/photo.png",
      "https://user:fixture@example.invalid/asset", "https://example.invalid/asset?%74oken=fixture",
      "https://example.invalid/storage/v1/object/sign/landing-media/example",
    ]) {
      await expect(resolveLandingMedia(invalid)).resolves.toBe("");
    }
    expect(download).not.toHaveBeenCalled();
  });
});
