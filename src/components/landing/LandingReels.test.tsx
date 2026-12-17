import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nPreview } from "@/lib/i18n";
import { LandingReels } from "./LandingReels";

vi.mock("@/lib/landingStore", () => ({ resolveLandingMedia: vi.fn() }));

let playing: Set<HTMLMediaElement>;

beforeEach(() => {
  vi.useFakeTimers();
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
