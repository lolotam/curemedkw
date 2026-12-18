import { expect, it, vi } from "vitest";
import { safeLandingLink, safeLandingMedia } from "./landingBuilder";
import { resolveLandingMedia } from "./landingStore";

vi.mock("@/integrations/supabase/clientRuntime", () => ({ supabase: {} }));

it.each([
  "\thttps://example.invalid/photo.png",
  "https://example.invalid/photo.png\u0085",
  "https://example.invalid/" + "a".repeat(2048),
  "https://example.invalid:65536/photo.png",
  "https:///example.invalid/photo.png",
  "https://example.invalid/photo%ZZ.png",
  "https://example.invalid/storage/v1/o%62ject/sign/image",
  "https://example.invalid/storage/v1/render%252fimage//sign/image",
  "https://example.invalid/storage//v1/object//SIGN/image",
  "https://example.invalid/storage/v1/object/x/../sign/image",
  "https://example.invalid/image.png?%2574oken=fixture",
  "https://example.invalid/image.png?signature",
])("rejects invalid landing media consistently (%s)", async (value) => {
  expect(safeLandingMedia(value)).toBeUndefined();
  expect(safeLandingLink(value)).toBeUndefined();
  await expect(resolveLandingMedia(value)).resolves.toBe("");
});

it("accepts normal HTTPS images with encoded names and unsigned query keys", async () => {
  const url = "https://cdn.example.invalid:8443/images/photo%20one.png?%77idth=400#preview";
  expect(safeLandingMedia(url)).toBe(url);
  expect(safeLandingLink(url)).toBe(url);
  await expect(resolveLandingMedia(url)).resolves.toBe(url);
});
