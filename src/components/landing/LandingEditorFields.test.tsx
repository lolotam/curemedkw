import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nPreview, type Lang } from "@/lib/i18n";
import { copy, createLandingDocument } from "@/lib/landingBuilder";
import { FooterFields, HeaderFields, SectionFields } from "./LandingEditorFields";

vi.mock("@/lib/landingStore", () => ({
  resolveLandingMedia: vi.fn().mockResolvedValue(""),
  uploadLandingMedia: vi.fn(),
}));
vi.mock("@/components/admin/HiggsfieldBanner", () => ({
  HiggsfieldBanner: () => null,
}));

const LEGACY_HEADER_ASSET = "asset:00000000-0000-4000-8000-000000000001";
const LEGACY_FOOTER_URL = "https://cdn.example.com/legacy-footer-logo.png";

function wrap(lang: Lang, ui: React.ReactNode) {
  return render(
    <I18nPreview lang={lang} setLang={vi.fn()}>
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        {ui}
      </MemoryRouter>
    </I18nPreview>,
  );
}

afterEach(() => {
  cleanup();
});

describe("LandingEditorFields store logo controls", () => {
  it.each([
    { lang: "en" as const, showLogo: true, toggleLabel: "Show logo", logoField: "Header logo" },
    { lang: "en" as const, showLogo: false, toggleLabel: "Show logo", logoField: "Header logo" },
    { lang: "ar" as const, showLogo: true, toggleLabel: "اعرض الشعار", logoField: "شعار الترويسة" },
    { lang: "ar" as const, showLogo: false, toggleLabel: "اعرض الشعار", logoField: "شعار الترويسة" },
  ])("HeaderFields omits logo upload/URL field and patches only showLogo ($lang, showLogo=$showLogo)", ({ lang, showLogo, toggleLabel, logoField }) => {
    const doc = createLandingDocument();
    const header = { ...doc.header, showLogo, logo: LEGACY_HEADER_ASSET };
    const change = vi.fn();

    const { container } = wrap(lang, <HeaderFields header={header} change={change} />);

    expect(screen.queryByLabelText(logoField)).not.toBeInTheDocument();
    expect(container.querySelector('input[type="file"]')).toBeNull();
    expect(screen.getByText(/CureMed/)).toBeInTheDocument();

    const toggle = screen.getByRole("checkbox", { name: toggleLabel });
    if (showLogo) {
      expect(toggle).toBeChecked();
    } else {
      expect(toggle).not.toBeChecked();
    }

    fireEvent.click(toggle);
    expect(change).toHaveBeenCalledExactlyOnceWith({ showLogo: !showLogo });
  });

  it.each([
    { lang: "en" as const, showLogo: true, toggleLabel: "Show logo", logoField: "Footer logo" },
    { lang: "en" as const, showLogo: false, toggleLabel: "Show logo", logoField: "Footer logo" },
    { lang: "ar" as const, showLogo: true, toggleLabel: "اعرض الشعار", logoField: "شعار التذييل" },
    { lang: "ar" as const, showLogo: false, toggleLabel: "اعرض الشعار", logoField: "شعار التذييل" },
  ])("FooterFields omits logo upload/URL field and patches only showLogo ($lang, showLogo=$showLogo)", ({ lang, showLogo, toggleLabel, logoField }) => {
    const doc = createLandingDocument();
    const footer = { ...doc.footer, showLogo, logo: LEGACY_FOOTER_URL };
    const change = vi.fn();

    const { container } = wrap(lang, <FooterFields footer={footer} change={change} />);

    expect(screen.queryByLabelText(logoField)).not.toBeInTheDocument();
    expect(container.querySelector('input[type="file"]')).toBeNull();
    expect(screen.getByText(/CureMed/)).toBeInTheDocument();

    const toggle = screen.getByRole("checkbox", { name: toggleLabel });
    if (showLogo) {
      expect(toggle).toBeChecked();
    } else {
      expect(toggle).not.toBeChecked();
    }

    fireEvent.click(toggle);
    expect(change).toHaveBeenCalledExactlyOnceWith({ showLogo: !showLogo });
  });

  it("keeps the existing image field and exposes the nested image only for hero items", () => {
    const doc = createLandingDocument();
    const image = "https://example.com/desktop.webp";
    const mobile = { image: "asset:00000000-0000-4000-8000-000000000007" };
    const item = { id: "slide-1", image, mobile };
    const hero = { ...doc.sections.find((s) => s.type === "hero")!, items: [item] };
    wrap("en", <SectionFields section={hero} products={[]} change={vi.fn()} />);
    expect(screen.getByLabelText("Image")).toHaveValue(image);
    expect(screen.getByLabelText("Mobile image")).toHaveValue(mobile.image);

    cleanup();
    const film = { ...doc.sections.find((s) => s.type === "films")!, items: [item] };
    wrap("en", <SectionFields section={film} products={[]} change={vi.fn()} />);
    expect(screen.queryByLabelText("Mobile image")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load 10 banners" })).not.toBeInTheDocument();
  });

  it("retains ordinary section media controls in SectionFields", () => {
    const doc = createLandingDocument();
    const hero = doc.sections.find((s) => s.type === "hero")!;
    hero.items = [{ id: "slide-1", title: copy("Hero", "بطل") }];

    wrap("en", <SectionFields section={hero} products={[]} change={vi.fn()} />);

    expect(screen.getByLabelText("Image")).toBeInTheDocument();
  });
});
