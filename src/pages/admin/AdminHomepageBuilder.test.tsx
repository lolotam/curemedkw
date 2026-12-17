import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nPreview } from "@/lib/i18n";
import { copy, createLandingDocument, readLandingDocument } from "@/lib/landingBuilder";
import { getDraft, listRevisions, publish, restoreToDraft, saveDraft } from "@/lib/landingStore";
import AdminHomepageBuilder from "./AdminHomepageBuilder";

vi.mock("@/lib/landingStore", () => ({
  getDraft: vi.fn(), listRevisions: vi.fn(), publish: vi.fn(), restoreToDraft: vi.fn(), saveDraft: vi.fn(),
  resolveLandingMedia: vi.fn(), uploadLandingMedia: vi.fn(),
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
};

function renderEditor(lang: "en" | "ar" = "en") {
  const queryClient = new QueryClient();
  return render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <QueryClientProvider client={queryClient}>
      <I18nPreview lang={lang} setLang={vi.fn()}><AdminHomepageBuilder /></I18nPreview>
    </QueryClientProvider>
  </MemoryRouter>);
}

beforeEach(() => {
  vi.clearAllMocks();
  store.draft.mockResolvedValue({ version: 0, document: null });
  store.revisions.mockResolvedValue([]);
  store.save.mockResolvedValue(1);
  store.publish.mockResolvedValue(1);
});
afterEach(cleanup);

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
