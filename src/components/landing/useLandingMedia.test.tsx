import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resolveLandingMedia } from "@/lib/landingStore";
import { LandingPreviewContext } from "./LandingPreviewContext";
import { useLandingMedia } from "./useLandingMedia";

vi.mock("@/lib/landingStore", () => ({ resolveLandingMedia: vi.fn() }));
const resolve = vi.mocked(resolveLandingMedia);
const revoke = vi.fn();
const a = "asset:00000000-0000-0000-0000-000000000001";
const b = "asset:00000000-0000-0000-0000-000000000002";

function Media({ reference }: { reference: string }) {
  return <img alt="" src={useLandingMedia(reference)} />;
}

beforeEach(() => {
  resolve.mockReset();
  revoke.mockReset();
  vi.stubGlobal("URL", Object.assign(class extends URL {}, { revokeObjectURL: revoke }));
});
afterEach(async () => {
  cleanup();
  await Promise.resolve();
  vi.unstubAllGlobals();
});

it("keeps a shared blob until the last mounted consumer releases it", async () => {
  resolve.mockResolvedValue("blob:shared");
  const first = render(<Media reference={a} />);
  const second = render(<Media reference={a} />);
  await waitFor(() => expect(second.container.querySelector("img")).toHaveAttribute("src", "blob:shared"));
  expect(resolve).toHaveBeenCalledTimes(1);
  first.unmount();
  expect(revoke).not.toHaveBeenCalled();
  second.unmount();
  await waitFor(() => expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:shared"));
});

it("releases late/replaced blobs and separates preview from published lookups", async () => {
  let finish: (value: string) => void;
  resolve.mockImplementationOnce(() => new Promise((done) => { finish = done; }))
    .mockResolvedValueOnce("blob:replacement").mockResolvedValueOnce("blob:draft");
  const view = render(<Media reference={a} />);
  view.rerender(<Media reference={b} />);
  await waitFor(() => expect(view.container.querySelector("img")).toHaveAttribute("src", "blob:replacement"));
  finish("blob:late");
  await waitFor(() => expect(revoke).toHaveBeenCalledWith("blob:late"));
  const preview = render(<LandingPreviewContext.Provider value><Media reference={b} /></LandingPreviewContext.Provider>);
  await waitFor(() => expect(preview.container.querySelector("img")).toHaveAttribute("src", "blob:draft"));
  expect(view.container.querySelector("img")).toHaveAttribute("src", "blob:replacement");
  expect(revoke).not.toHaveBeenCalledWith("blob:replacement");
});
