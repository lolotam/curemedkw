import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nPreview } from "@/lib/i18n";
import { resolveLandingMedia } from "@/lib/landingStore";
import { LandingPreviewContext } from "./LandingPreviewContext";
import { LandingReels } from "./LandingReels";

vi.mock("@/lib/landingStore", () => ({ resolveLandingMedia: vi.fn() }));

let playing: Set<HTMLMediaElement>;
const resolveMedia = vi.mocked(resolveLandingMedia);
const revoke = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  resolveMedia.mockReset();
  revoke.mockReset();
  vi.stubGlobal("URL", Object.assign(class extends URL {}, { revokeObjectURL: revoke }));
  playing = new Set();
  vi.stubGlobal("matchMedia", (media: string) => ({
    matches: media.includes("pointer: coarse"), addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(390);
  vi.spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(844);
  const getStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((element, pseudoElement) => {
    const style = getStyle(element, pseudoElement);
    style.overflowX ||= "visible";
    style.overflowY ||= "visible";
    return style;
  });
  vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockImplementation(function (this: HTMLMediaElement) {
    return !playing.has(this);
  });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (this: HTMLMediaElement) {
    playing.add(this);
    fireEvent.play(this);
    return Promise.resolve();
  });
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (this: HTMLMediaElement) {
    if (playing.delete(this)) fireEvent.pause(this);
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function mountReels() {
  const { container, getByRole } = render(<I18nPreview lang="en" setLang={vi.fn()}>
    <LandingReels items={[1, 2].map((id) => ({
      id: String(id), href: `https://www.instagram.com/reel/ABC${id}/`, video: `https://example.com/reel${id}.mp4`,
    }))} />
  </I18nPreview>);
  const rail = getByRole("region", { name: "Instagram reels" });
  const [first, second] = container.querySelectorAll("video");
  const positions = [35, 320];
  let top = 200;
  for (const [index, video] of [first, second].entries()) {
    vi.spyOn(video, "getBoundingClientRect").mockImplementation(() => ({
      left: positions[index], right: positions[index] + 140, top, bottom: top + 230, width: 140, height: 230,
    } as DOMRect));
  }
  return {
    first, second,
    scroll(firstLeft: number, secondLeft: number, videoTop = 200) {
      positions.splice(0, 2, firstLeft, secondLeft);
      top = videoTop;
      fireEvent.scroll(rail);
      settle();
    },
  };
}

function settle() {
  act(() => vi.advanceTimersByTime(200));
}

function mountUploads({ count = 24, preview = false } = {}) {
  const references = Array.from({ length: count }, (_, index) =>
    `asset:00000000-0000-0000-0000-${String(index + 1).padStart(12, "0")}`);
  const view = render(<I18nPreview lang="en" setLang={vi.fn()}>
    <LandingPreviewContext.Provider value={preview}>
      <LandingReels items={references.map((video, index) => ({
        id: String(index), href: `https://www.instagram.com/reel/UPLOAD${index}/`, video,
      }))} />
    </LandingPreviewContext.Provider>
  </I18nPreview>);
  return { ...view, references, videos: Array.from(view.container.querySelectorAll("video")) };
}

it("selects one visible video after scroll settles, landing exit and reentry", () => {
  const { first, second, scroll } = mountReels();
  settle();
  expect([...playing]).toEqual([first]);
  scroll(-100, 165);
  expect([...playing]).toEqual([second]);
  scroll(35, 320, -500);
  expect(playing.size).toBe(0);
  scroll(35, 320);
  expect([...playing]).toEqual([first]);
});

it("uses center distance and then document order when videos are equally visible", () => {
  const { first, second, scroll } = mountReels();
  scroll(0, 180);
  expect([...playing]).toEqual([second]);
  scroll(0, 250);
  expect([...playing]).toEqual([first]);
});

it("retries on media readiness and respects manual pause through visibility changes", () => {
  const { first, second, scroll } = mountReels();
  const play = vi.mocked(HTMLMediaElement.prototype.play);
  play.mockRejectedValueOnce(new DOMException("Interrupted", "AbortError"));
  settle();
  expect(playing.size).toBe(0);
  fireEvent.canPlay(first);
  expect([...playing]).toEqual([first]);
  first.pause();
  fireEvent.canPlay(first);
  scroll(35, 320);
  expect(playing.size).toBe(0);
  scroll(-100, 165);
  expect([...playing]).toEqual([second]);
  scroll(35, 320);
  expect(playing.size).toBe(0);
  void first.play();
  expect([...playing]).toEqual([first]);
  vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  fireEvent(document, new Event("visibilitychange"));
  expect(playing.size).toBe(0);
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  fireEvent(document, new Event("visibilitychange"));
  expect([...playing]).toEqual([first]);
});

it("requests only visible uploads in a 24-reel rail and releases exited, late and unmounted blobs", async () => {
  const observations = new Set<{ targets: Set<Element>; notify: (target: Element, ratio: number) => void }>();
  vi.stubGlobal("IntersectionObserver", class {
    readonly targets = new Set<Element>();

    constructor(private readonly callback: IntersectionObserverCallback) {}

    observe(target: Element) {
      this.targets.add(target);
      observations.add(this);
    }

    notify(target: Element, intersectionRatio: number) {
      this.callback([{ target, intersectionRatio } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
    }

    disconnect() {
      this.targets.clear();
      observations.delete(this);
    }
  });
  let finishHiddenDownload: (url: string) => void = () => {};
  resolveMedia.mockResolvedValueOnce("blob:first")
    .mockImplementationOnce(() => new Promise((resolve) => { finishHiddenDownload = resolve; }))
    .mockResolvedValueOnce("blob:last");
  const { references, videos, unmount } = mountUploads();
  const [first, second] = videos;
  const last = videos[23];
  vi.spyOn(first, "getBoundingClientRect").mockReturnValue({
    left: 35, right: 175, top: 200, bottom: 430, width: 140, height: 230,
  } as DOMRect);
  const setVisibility = (video: HTMLVideoElement, ratio: number) => {
    observations.forEach((observer) => {
      if (observer.targets.has(video)) observer.notify(video, ratio);
    });
  };

  expect(videos).toHaveLength(24);
  await act(async () => videos.forEach((video) => setVisibility(video, 0)));
  settle();
  expect(resolveMedia).not.toHaveBeenCalled();

  await act(async () => setVisibility(first, 1));
  expect(resolveMedia).toHaveBeenCalledExactlyOnceWith(references[0]);
  expect(first).toHaveAttribute("src", "blob:first");
  expect([...playing]).toEqual([first]);

  await act(async () => {
    setVisibility(first, 0);
    setVisibility(second, 1);
  });
  expect(first).not.toHaveAttribute("src");
  expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:first");
  expect(playing.size).toBe(0);

  await act(async () => {
    setVisibility(second, 0);
    setVisibility(last, 1);
    finishHiddenDownload("blob:late");
  });
  expect(second).not.toHaveAttribute("src");
  expect(last).toHaveAttribute("src", "blob:last");
  expect(revoke.mock.calls).toEqual([["blob:first"], ["blob:late"]]);
  expect(resolveMedia.mock.calls).toEqual([[references[0]], [references[1]], [references[23]]]);

  await act(async () => unmount());
  expect(revoke.mock.calls).toEqual([["blob:first"], ["blob:late"], ["blob:last"]]);
  expect(observations.size).toBe(0);
});

it("loads on demand without IntersectionObserver and keeps preview links and reduced motion intact", async () => {
  vi.stubGlobal("IntersectionObserver", undefined);
  vi.stubGlobal("matchMedia", (media: string) => ({
    matches: media.includes("pointer: coarse") || media.includes("reduced-motion"),
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
  resolveMedia.mockResolvedValueOnce("blob:preview-first").mockResolvedValueOnce("blob:preview-second");
  const { container, videos, references, getAllByRole, unmount } = mountUploads({ count: 2, preview: true });
  const [first, second] = videos;
  for (const video of videos) {
    vi.spyOn(video, "getBoundingClientRect").mockReturnValue({
      left: 35, right: 175, top: 200, bottom: 430, width: 140, height: 230,
    } as DOMRect);
  }
  settle();
  expect(resolveMedia).not.toHaveBeenCalled();
  expect(container.querySelector("a")).not.toHaveAttribute("href");
  const [loadFirst, loadSecond] = getAllByRole("button", { name: "Load video" });

  await act(async () => fireEvent.click(loadFirst));
  expect(first).toHaveAttribute("src", "blob:preview-first");
  expect(first.controls).toBe(true);
  expect(playing.size).toBe(0);

  await act(async () => fireEvent.click(loadSecond));
  expect(first).not.toHaveAttribute("src");
  expect(second).toHaveAttribute("src", "blob:preview-second");
  expect(playing.size).toBe(0);
  expect(resolveMedia.mock.calls).toEqual([[references[0]], [references[1]]]);
  expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:preview-first");

  await act(async () => unmount());
  expect(revoke).toHaveBeenLastCalledWith("blob:preview-second");
});
