import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { transferableAbortController } from "node:util";
import { createMemoryRouter, Link, Outlet, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nPreview } from "@/lib/i18n";
import { copy, createLandingDocument, readLandingDocument, safeLandingLink, safeLandingMedia } from "@/lib/landingBuilder";
import { getDraft, getPublished, listRevisions, publish, restoreToDraft, saveDraft, unpublish } from "@/lib/landingStore";
import AdminHomepageBuilder from "./AdminHomepageBuilder";

vi.mock("@/lib/landingStore", () => ({
  getDraft: vi.fn(), getPublished: vi.fn(), listRevisions: vi.fn(), publish: vi.fn(), restoreToDraft: vi.fn(), saveDraft: vi.fn(),
  unpublish: vi.fn(),
  resolveLandingMedia: vi.fn().mockResolvedValue(""), uploadLandingMedia: vi.fn(),
}));
vi.mock("@/lib/heroSlides", () => ({ listSlidesForPage: vi.fn().mockResolvedValue([]) }));
vi.mock("@/lib/db", () => ({ useProducts: () => ({ data: [{
  id: "heel-balm", slug: "heel-balm", brand: "flexitol", name: "Heel Balm", nameAr: "بلسم الكعب", sku: "HB",
}] }) }));
vi.mock("@/components/landing/LandingPage", () => ({ LandingPage: () => null }));
vi.mock("@/components/admin/HiggsfieldBanner", () => ({ HiggsfieldBanner: () => null }));

const store = {
  draft: vi.mocked(getDraft), revisions: vi.mocked(listRevisions), save: vi.mocked(saveDraft),
  publish: vi.mocked(publish), restore: vi.mocked(restoreToDraft),
  published: vi.mocked(getPublished), unpublish: vi.mocked(unpublish),
};

const editorPath = "/admin/landing/homepage";
const listPath = "/admin/landing/all";

function renderEditor(lang: "en" | "ar" = "en") {
  const queryClient = new QueryClient();
  const router = createMemoryRouter([{
    element: <><aside><Link to="/admin/products">Products</Link></aside><Outlet /></>,
    children: [
      { path: editorPath, element: <AdminHomepageBuilder /> },
      { path: listPath, element: <h1>Landing pages list</h1> },
      { path: "/admin/products", element: <h1>Products list</h1> },
    ],
  }], { initialEntries: [listPath, editorPath, "/admin/products"], initialIndex: 1,
    future: { v7_relativeSplatPath: true } });
  render(<QueryClientProvider client={queryClient}>
    <I18nPreview lang={lang} setLang={vi.fn()}><RouterProvider router={router} future={{ v7_startTransition: true }} /></I18nPreview>
  </QueryClientProvider>);
  return router;
}

beforeEach(() => {
  // Match Node's Request with a native AbortSignal for data-router navigation in JSDOM.
  vi.stubGlobal("AbortController", transferableAbortController().constructor);
  vi.clearAllMocks();
  store.draft.mockResolvedValue({ version: 0, document: null });
  store.revisions.mockResolvedValue([]);
  store.save.mockResolvedValue(1);
  store.publish.mockResolvedValue(1);
  store.published.mockResolvedValue(null);
  store.unpublish.mockResolvedValue();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const button = (text: string) => screen.getByText(text, { selector: "button" });

it.each(["Destination or product URL", "Image"])("blocks saving a whitespace-only %s", async (label) => {
  const draft = createLandingDocument();
  draft.sections[0].items = [{ id: "slide" }];
  store.draft.mockResolvedValue({ version: 3, document: draft });
  renderEditor();
  const field = await screen.findByLabelText(label);
  fireEvent.change(field, { target: { value: "   " } });
  expect(field).toHaveAttribute("aria-invalid", "true");
  fireEvent.click(button("Save draft"));
  expect(store.save).not.toHaveBeenCalled();
  expect(screen.getByText("Check the highlighted media and links.")).toHaveAttribute("role", "alert");

  fireEvent.change(field, { target: { value: "" } });
  expect(field).toHaveAttribute("aria-invalid", "false");
  fireEvent.click(button("Save draft"));
  await screen.findByText("Draft saved.");
  expect(store.save).toHaveBeenCalledOnce();
});

it("blocks an unsafe mobile image and reopens the two independent image values after saving", async () => {
  const draft = createLandingDocument();
  const hero = draft.sections.find(({ type }) => type === "hero")!;
  const image = "https://example.com/desktop.webp";
  const asset = "asset:00000000-0000-4000-8000-000000000007";
  hero.items = [{ id: "legacy-slide", image }];
  store.draft.mockResolvedValue({ version: 3, document: draft });
  renderEditor();

  const mobile = await screen.findByLabelText("Mobile image");
  expect(mobile).toHaveValue("");
  fireEvent.change(mobile, { target: { value: "https://example.com/mobile.webp?token=placeholder" } });
  expect(mobile).toHaveAttribute("aria-invalid", "true");
  fireEvent.click(button("Save draft"));
  expect(store.save).not.toHaveBeenCalled();
  expect(screen.getByText("Check the highlighted media and links.")).toHaveAttribute("role", "alert");

  fireEvent.change(mobile, { target: { value: asset } });
  expect(mobile).toHaveAttribute("aria-invalid", "false");
  fireEvent.click(button("Save draft"));
  await screen.findByText("Draft saved.");
  expect(store.save).toHaveBeenCalledOnce();
  const [version, document] = store.save.mock.calls[0];
  expect(version).toBe(3);
  expect(readLandingDocument(document)?.sections.find(({ type }) => type === "hero")?.items).toEqual([
    expect.objectContaining({ id: "legacy-slide", image, mobile: { image: asset } }),
  ]);

  cleanup();
  store.draft.mockResolvedValue({ version: 4, document: readLandingDocument(JSON.parse(JSON.stringify(document))) });
  renderEditor();
  expect(await screen.findByLabelText("Mobile image")).toHaveValue(asset);
  expect(screen.getByLabelText("Image")).toHaveValue(image);
});

it.each([false, true])("loads ten editable banners only on request (existing items: %s)", async (populated) => {
  const draft = createLandingDocument();
  const hero = draft.sections.find(({ type }) => type === "hero")!;
  hero.items = populated ? [{ id: "existing", title: copy("Existing slide", "شريحة موجودة") }] : [];
  store.draft.mockResolvedValue({ version: 3, document: draft });
  store.save.mockResolvedValue(4);
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  try {
    renderEditor();
    const load = await screen.findByRole("button", { name: "Load 10 banners" });
    expect(confirm).not.toHaveBeenCalled();
    if (populated) {
      fireEvent.click(load);
      expect(confirm).toHaveBeenCalledOnce();
      expect(screen.getByLabelText("Title · English")).toHaveValue("Existing slide");
      expect(within(screen.getByLabelText("Selected item")).getAllByRole("option")).toHaveLength(1);
      confirm.mockReturnValue(true);
    } else {
      expect(screen.queryByLabelText("Selected item")).not.toBeInTheDocument();
    }

    fireEvent.click(load);
    expect(confirm).toHaveBeenCalledTimes(populated ? 2 : 0);
    const picker = screen.getByLabelText("Selected item");
    const options = within(picker).getAllByRole("option").map((option) => (option as HTMLOptionElement).value);
    expect(options).toHaveLength(10);
    expect(options).not.toContain("existing");
    fireEvent.change(picker, { target: { value: options[9] } });
    fireEvent.change(screen.getByLabelText("Title · English"), { target: { value: "Edited tenth banner" } });
    expect(store.save).not.toHaveBeenCalled();
    expect(store.publish).not.toHaveBeenCalled();

    fireEvent.click(button("Save draft"));
    await screen.findByText("Draft saved.");
    const [version, document] = store.save.mock.calls[0];
    expect(version).toBe(3);
    const saved = readLandingDocument(document)!;
    const savedHero = saved.sections.find(({ type }) => type === "hero")!;
    expect(savedHero.settings.limit).toBe(10);
    expect(saved.sections.filter(({ type }) => type !== "hero")).toEqual(
      readLandingDocument(draft)?.sections.filter(({ type }) => type !== "hero"),
    );
    expect(savedHero.items.map(({ id }) => id)).toEqual(options);
    expect(savedHero.items[9].title?.en).toBe("Edited tenth banner");
    for (const item of savedHero.items) {
      for (const text of [item.title, item.description, item.label]) {
        expect(text?.en?.trim()).toBeTruthy();
        expect(text?.ar?.trim()).toBeTruthy();
      }
      expect(safeLandingLink(item.href)).toBeTruthy();
      expect(safeLandingMedia(item.image)).toMatch(/^https:\/\/curemedkw\.com\/landing\/hero\//);
      expect(item).toHaveProperty("mobile.image", expect.stringMatching(/^https:\/\/curemedkw\.com\/landing\/hero\//));
    }
    fireEvent.click(button("Publish homepage"));
    expect(store.publish).not.toHaveBeenCalled();
    fireEvent.click(button("Confirm publish"));
    await screen.findByText("Homepage published.");
    expect(store.publish).toHaveBeenCalledExactlyOnceWith(4);
  } finally {
    confirm.mockRestore();
  }
});

it("starts with a draft only, saves explicit edits and confirms publication", async () => {
  renderEditor();
  const field = await screen.findByLabelText("Section title · English");
  const publishButton = button("Publish homepage");
  expect(publishButton).toBeDisabled();
  fireEvent.change(field, { target: { value: "Shop CureMed" } });
  expect(store.save).not.toHaveBeenCalled();
  expect(store.publish).not.toHaveBeenCalled();
  fireEvent.click(button("Save draft"));
  await screen.findByText("Draft saved.");
  expect(publishButton).toBeEnabled();
  expect(store.save.mock.calls[0][0]).toBe(0);
  expect(store.save.mock.calls[0][1]).toHaveProperty("sections.0.settings.title.en", "Shop CureMed");

  fireEvent.click(publishButton);
  expect(store.publish).not.toHaveBeenCalled();
  fireEvent.click(button("Cancel"));
  expect(store.publish).not.toHaveBeenCalled();
  fireEvent.click(publishButton);
  fireEvent.click(button("Confirm publish"));
  await screen.findByText("Homepage published.");
  expect(store.publish).toHaveBeenCalledExactlyOnceWith(1);
});

it.each([
  { lang: "en", empty: false, notice: "Show at least one section before publishing.", save: "Save draft", publish: "Publish homepage", saved: "Draft saved." },
  { lang: "ar", empty: true, notice: "اعرض قسم واحد على الأقل قبل النشر.", save: "احفظ المسودة", publish: "انشر الصفحة الرئيسية", saved: "اتحفظت المسودة." },
] as const)("allows saving an unpublished $lang draft without visible sections", async ({ lang, empty, notice, save, publish, saved }) => {
  const document = createLandingDocument();
  document.sections = empty ? [] : [{ ...document.sections[0], enabled: true }];
  store.draft.mockResolvedValue({ version: 3, document });
  renderEditor(lang);
  await screen.findByRole("tab", { name: lang === "ar" ? "الترويسة" : "Header" });
  if (empty) {
    fireEvent.mouseDown(screen.getByRole("tab", { name: "الترويسة" }), { button: 0 });
    fireEvent.click(await screen.findByRole("checkbox", { name: "اعرض الشعار" }));
  } else {
    fireEvent.click(screen.getByRole("button", { name: /^Hide ·/ }));
  }
  expect(screen.getByText(notice)).toHaveAttribute("role", "status");
  expect(button(publish)).toBeDisabled();
  fireEvent.click(button(save));
  await screen.findByText(saved);
  expect(button(publish)).toBeDisabled();
  expect(store.publish).not.toHaveBeenCalled();
  expect(store.save.mock.calls[0][1]).toHaveProperty("sections",
    empty ? [] : [expect.objectContaining({ enabled: false })]);
});

it.each(["sidebar", "editor link", "back", "forward"])("guards dirty navigation via %s", async (source) => {
  store.draft.mockResolvedValue({ version: 3, document: createLandingDocument() });
  const router = renderEditor();
  const title = await screen.findByLabelText("Section title · English");
  fireEvent.change(title, { target: { value: "Local draft" } });

  const leave = () => {
    if (source === "back" || source === "forward") {
      act(() => { void router.navigate(source === "back" ? -1 : 1); });
    } else {
      fireEvent.click(screen.getByRole("link", { name: source === "sidebar" ? "Products" : "Landing Pages" }));
    }
  };
  leave();
  expect(screen.getAllByRole("alertdialog")).toHaveLength(1);
  fireEvent.click(button("Cancel"));
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(router.state.location.pathname).toBe(editorPath);
  expect(title).toHaveValue("Local draft");
  expect(store.draft).toHaveBeenCalledOnce();

  leave();
  fireEvent.click(button("Discard and leave"));
  await screen.findByRole("heading", { name: source === "back" || source === "editor link" ? "Landing pages list" : "Products list" });
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  expect(store.save).not.toHaveBeenCalled();
});

it("lets the editor navigate after saving the latest changes", async () => {
  renderEditor();
  const title = await screen.findByLabelText("Section title · English");
  fireEvent.change(title, { target: { value: "Local draft" } });
  fireEvent.click(button("Save draft"));
  await screen.findByText("Draft saved.");
  fireEvent.click(screen.getByRole("link", { name: "Products" }));
  expect(await screen.findByRole("heading", { name: "Products list" })).toBeVisible();
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
});

it("keeps local edits on conflict and blocks a stale publish", async () => {
  store.draft.mockResolvedValue({ version: 3, document: createLandingDocument() });
  store.save.mockRejectedValueOnce({ code: "PT409", message: "Landing draft version conflict" });
  renderEditor();
  const title = await screen.findByLabelText("Section title · English");
  fireEvent.change(title, { target: { value: "Local draft" } });
  fireEvent.click(button("Save draft"));
  expect(await screen.findByText(/Another editor changed the saved draft/)).toHaveAttribute("role", "alert");
  expect(title).toHaveValue("Local draft");
  expect(button("Publish homepage")).toBeDisabled();
  expect(button("Save draft")).toBeDisabled();
});

it("restores a historical revision as a new draft and leaves publishing explicit", async () => {
  const document = createLandingDocument();
  const restored = createLandingDocument();
  restored.sections[0].settings.title = copy("Restored homepage", "الصفحة المسترجعة");
  store.draft.mockResolvedValueOnce({ version: 3, document }).mockResolvedValueOnce({ version: 4, document: restored });
  store.revisions.mockResolvedValue([{ id: "revision-id", createdAt: "2026-12-18T10:00:00Z" }]);
  store.restore.mockResolvedValue(4);
  renderEditor();
  await screen.findByText("Draft version 3");
  fireEvent.click(screen.getByText("Draft revisions"));
  fireEvent.click(button("Restore to draft"));
  fireEvent.click(button("Confirm"));
  await screen.findByText("Revision restored as a new draft.");
  expect(store.restore).toHaveBeenCalledExactlyOnceWith("revision-id", 3);
  expect(screen.getByLabelText("Section title · English")).toHaveValue("Restored homepage");
  expect(store.publish).not.toHaveBeenCalled();
});

it("uses RTL labels and keyboard navigation for the editor tabs", async () => {
  renderEditor("ar");
  const tab = await screen.findByRole("tab", { name: "الأقسام" });
  const header = within(screen.getByRole("tablist")).getByRole("tab", { name: "الترويسة" });
  expect(tab.closest("[dir]")).toHaveAttribute("dir", "rtl");
  act(() => tab.focus());
  fireEvent.keyDown(tab, { key: "ArrowLeft" });
  await waitFor(() => expect(header).toHaveAttribute("aria-selected", "true"), { timeout: 3000 });
  expect(screen.getByLabelText("تصميم الترويسة")).toBeInTheDocument();
});

it("retains manual items when a section switches to automatic and back", async () => {
  const draft = createLandingDocument();
  const categories = draft.sections.find(({ type }) => type === "categories")!;
  categories.settings.automatic = false;
  categories.items = [{ id: "manual", title: copy("Manual category", "") }];
  store.draft.mockResolvedValue({ version: 3, document: draft });
  renderEditor();
  await screen.findByText("Draft version 3");
  fireEvent.click(button("Explore by category"));
  const automatic = screen.getByLabelText("Use section’s automatic content");
  expect(screen.getByLabelText("Title · English")).toHaveValue("Manual category");
  fireEvent.click(automatic);
  expect(screen.queryByLabelText("Title · English")).not.toBeInTheDocument();
  fireEvent.click(button("Save draft"));
  await screen.findByText("Draft saved.");
  const saved = readLandingDocument(store.save.mock.calls[0][1]);
  expect(saved?.sections.find(({ type }) => type === "categories")).toMatchObject({
    settings: { automatic: true }, items: categories.items,
  });
  fireEvent.click(automatic);
  expect(screen.getByLabelText("Title · English")).toHaveValue("Manual category");

  for (const name of ["Customer reviews", "Recently viewed"]) {
    fireEvent.click(button(name));
    expect(screen.queryByLabelText("Use section’s automatic content")).not.toBeInTheDocument();
  }
});

it("marks text, numbers and unresolved manual shelf items, and applies numeric defaults on blur", async () => {
  const draft = createLandingDocument();
  const picks = draft.sections.find(({ type }) => type === "picks")!;
  picks.items = [{ id: "unavailable", productId: "missing-product" }];
  store.draft.mockResolvedValue({ version: 3, document: draft });
  renderEditor();
  const title = await screen.findByLabelText("Section title · English");
  const save = button("Save draft");
  fireEvent.change(title, { target: { value: "asset:01234567-89ab-cdef-0123-456789abcdef" } });
  expect(title).toHaveAttribute("aria-invalid", "true");
  fireEvent.click(save);
  expect(screen.getByText(/Use plain text/)).toHaveAttribute("role", "alert");
  fireEvent.change(title, { target: { value: "Homepage" } });

  const interval = screen.getByLabelText(/Slide duration/);
  fireEvent.change(interval, { target: { value: "2" } });
  expect(interval).toHaveAttribute("aria-invalid", "true");
  fireEvent.click(save);
  expect(screen.getByText(/Use 0 or a whole number from 3 to 30/)).toHaveAttribute("role", "alert");
  fireEvent.change(interval, { target: { value: "" } });
  expect(interval).toHaveValue(null);
  fireEvent.blur(interval);
  expect(interval).toHaveValue(0);

  fireEvent.click(button("CureMed picks"));
  const limit = screen.getByLabelText("Maximum items shown");
  fireEvent.change(limit, { target: { value: "25" } });
  expect(limit).toHaveAttribute("aria-invalid", "true");
  fireEvent.click(save);
  expect(screen.getByText(/Use a whole number from 1 to 24/)).toHaveAttribute("role", "alert");
  fireEvent.change(limit, { target: { value: "" } });
  expect(limit).toHaveValue(null);
  fireEvent.blur(limit);
  expect(limit).toHaveValue(8);

  const automatic = screen.getByLabelText("Use section’s automatic content");
  fireEvent.click(automatic);
  expect(screen.getByLabelText("Catalog product")).toHaveAttribute("aria-invalid", "true");
  expect(screen.queryByLabelText("Link label · English")).not.toBeInTheDocument();
  fireEvent.click(save);
  expect(screen.getByText(/Choose a catalog product/)).toHaveAttribute("role", "alert");
  expect(store.save).not.toHaveBeenCalled();

  const product = screen.getByLabelText("Catalog product");
  fireEvent.change(product, { target: { value: "" } });
  fireEvent.change(screen.getByLabelText("Destination or product URL"), { target: { value: "/flexitol/product/heel-balm" } });
  expect(product).toHaveAttribute("aria-invalid", "false");
  fireEvent.click(save);
  await screen.findByText("Draft saved.");
  expect(store.save).toHaveBeenCalledOnce();
});

it("returns to the classic homepage only after confirmation, and only while a page is published", async () => {
  store.draft.mockResolvedValue({ version: 2, document: createLandingDocument() });
  store.published.mockResolvedValue(createLandingDocument());
  renderEditor();
  const revert = await screen.findByText("Return to classic homepage", { selector: "button" });
  fireEvent.click(revert);
  fireEvent.click(button("Cancel"));
  expect(store.unpublish).not.toHaveBeenCalled();

  store.published.mockResolvedValue(null);
  fireEvent.click(revert);
  fireEvent.click(button("Confirm"));
  await screen.findByText("The classic homepage is live again.");
  expect(store.unpublish).toHaveBeenCalledOnce();
  await waitFor(() => expect(screen.queryByText("Return to classic homepage", { selector: "button" })).toBeNull());
});

it("preserves valid legacy header/footer logo references while toggling independent showLogo flags", async () => {
  const legacyHeaderLogo = "asset:00000000-0000-4000-8000-000000000001";
  const legacyFooterLogo = "https://cdn.example.com/legacy-footer.png";
  const draft = createLandingDocument();
  draft.header = { ...draft.header, showLogo: true, logo: legacyHeaderLogo };
  draft.footer = { ...draft.footer, showLogo: true, logo: legacyFooterLogo };
  store.draft.mockResolvedValue({ version: 5, document: draft });

  renderEditor("en");
  await screen.findByText("Draft version 5");

  // Header tab: no logo media field, toggle independently.
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Header" }), { button: 0 });
  const headerToggle = await screen.findByRole("checkbox", { name: "Show logo" });
  expect(screen.queryByLabelText("Header logo")).not.toBeInTheDocument();
  fireEvent.click(headerToggle);
  expect(headerToggle).not.toBeChecked();

  // Footer tab: no logo media field, remains checked independently.
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Footer" }), { button: 0 });
  const footerToggle = await screen.findByRole("checkbox", { name: "Show logo" });
  expect(screen.queryByLabelText("Footer logo")).not.toBeInTheDocument();
  expect(footerToggle).toBeChecked();

  // Save draft and verify both legacy references survive intact.
  fireEvent.click(button("Save draft"));
  await screen.findByText("Draft saved.");
  const savedDoc = readLandingDocument(store.save.mock.calls[0][1]);
  expect(savedDoc?.header.showLogo).toBe(false);
  expect(savedDoc?.header.logo).toBe(legacyHeaderLogo);
  expect(savedDoc?.footer.showLogo).toBe(true);
  expect(savedDoc?.footer.logo).toBe(legacyFooterLogo);

  // Reopen the saved draft and verify flags round-trip without error.
  cleanup();
  store.draft.mockResolvedValue({ version: 6, document: savedDoc });
  renderEditor("en");
  await screen.findByText("Draft version 6");
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Header" }), { button: 0 });
  expect(await screen.findByRole("checkbox", { name: "Show logo" })).not.toBeChecked();
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Footer" }), { button: 0 });
  expect(await screen.findByRole("checkbox", { name: "Show logo" })).toBeChecked();
});
