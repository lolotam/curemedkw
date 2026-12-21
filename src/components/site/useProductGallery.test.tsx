import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FlexitolGallery } from "./FlexitolGallery";

const advance = (ms = 4000) => act(() => { vi.advanceTimersByTime(ms); });
const photo = () => document.querySelector(".fx-art img")?.getAttribute("src");
const gallery = () => document.querySelector(".fx-hero-art")!;
const images = ["/a", "/b", "/c"];
const show = (mode: "pack" | "photo" = "pack") =>
  render(<FlexitolGallery images={images} mode={mode} alt="Test" autoplay />);

describe("gallery motion", () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.useFakeTimers();
    vi.stubGlobal("PointerEvent", class extends MouseEvent {
      pointerType: string;
      constructor(name: string, init: PointerEventInit) {
        super(name, init);
        this.pointerType = init.pointerType ?? "mouse";
      }
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it("leaves a single distinct image static without a playback button", () => {
    render(<FlexitolGallery images={["/a", "", "/a"]} mode="pack" alt="Test" autoplay />);
    expect(photo()).toBe("/a");
    expect(document.querySelector(".gallery-playback")).toBeNull();
    advance(12000);
    expect(photo()).toBe("/a");
  });

  it("waits for hover and keyboard focus to both end, then starts a fresh delay", () => {
    show();
    const thumb = screen.getByRole("button", { name: "Image 2" });
    advance(3300);
    fireEvent.pointerEnter(gallery(), { pointerType: "mouse" });
    act(() => thumb.focus());
    fireEvent.pointerLeave(gallery(), { pointerType: "mouse" });
    advance(5000);
    expect(photo()).toBe("/a");
    act(() => thumb.blur());
    advance(3999);
    expect(photo()).toBe("/a");
    advance(1);
    expect(photo()).toBe("/b");
  });

  it.each(["pointerup", "pointercancel"])("resumes after a touch ends outside the gallery with %s", event => {
    show();
    fireEvent.pointerDown(gallery(), { pointerType: "touch" });
    advance(5000);
    expect(photo()).toBe("/a");
    fireEvent(window, new Event(event));
    advance();
    expect(photo()).toBe("/b");
  });

  it("resets on manual selection, even on a repeated click", () => {
    show();
    const thumb = screen.getByRole("button", { name: "Image 3" });
    fireEvent.click(thumb);
    advance(3000);
    fireEvent.click(thumb);
    advance(3999);
    expect(photo()).toBe("/c");
    advance(1);
    expect(photo()).toBe("/a");
  });

  it("pauses for the entire time the tab is hidden and reacts to motion preference changes", () => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const changes = new EventTarget();
    let reduced = true;
    vi.stubGlobal("matchMedia", () => ({ ...query, get matches() { return reduced; },
      addEventListener: changes.addEventListener.bind(changes),
      removeEventListener: changes.removeEventListener.bind(changes) }));
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    show();
    advance();
    expect(photo()).toBe("/a");
    expect(document.querySelector(".gallery-playback")).toBeNull();
    reduced = false;
    act(() => { changes.dispatchEvent(new Event("change")); });
    advance();
    expect(photo()).toBe("/b");
    hidden.mockReturnValue(true);
    fireEvent(document, new Event("visibilitychange"));
    advance();
    expect(photo()).toBe("/b");
    hidden.mockReturnValue(false);
    fireEvent(document, new Event("visibilitychange"));
    advance();
    expect(photo()).toBe("/c");
    reduced = true;
    act(() => { changes.dispatchEvent(new Event("change")); });
    advance();
    expect(photo()).toBe("/c");
  });

  it.each([".fx-art-photo", ".fx-medallion"])("holds the active image while zooming %s", selector => {
    show("photo");
    fireEvent.pointerEnter(gallery(), { pointerType: "mouse" });
    fireEvent.click(document.querySelector(selector + " img")!);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    advance(8500);
    expect(photo()).toBe("/b");
    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]);
    advance(1);
    expect(screen.queryByRole("dialog")).toBeNull();
    advance();
    expect(photo()).toBe("/c");
  });

  it("resumes when a failed pack image removes the open photo zoom", () => {
    const view = show("photo");
    fireEvent.click(document.querySelector(".fx-art-photo img")!);
    view.rerender(<FlexitolGallery images={[...images]} mode="photo" alt="Test" autoplay />);
    advance(4500);
    expect(photo()).toBe("/b");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.error(document.querySelector(".fx-medallion img")!);
    expect(screen.queryByRole("dialog")).toBeNull();
    advance(3999);
    expect(photo()).toBe("/b");
    advance(1);
    expect(photo()).toBe("/c");
  });

  it("remembers a shopper's pause for the tab and retains manual navigation", () => {
    const view = show();
    fireEvent.click(screen.getByRole("button", { name: "Pause product slideshow" }));
    view.unmount();
    show();
    fireEvent.click(screen.getByRole("button", { name: "Image 2" }));
    advance();
    expect(photo()).toBe("/b");
    fireEvent.click(screen.getByRole("button", { name: "Resume product slideshow" }));
    advance();
    expect(photo()).toBe("/c");
  });
});
