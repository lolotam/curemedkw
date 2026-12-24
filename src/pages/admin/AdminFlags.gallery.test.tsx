import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { GalleryAutoplayCard } from "./AdminFlags";
import { I18nPreview } from "@/lib/i18n";

const mocks = vi.hoisted(() => ({ read: vi.fn(), mutate: vi.fn() }));
vi.mock("@/lib/db", () => ({
  useSiteSetting: mocks.read, useUpdateSiteSetting: () => ({ mutate: mocks.mutate }),
}));
vi.mock("./AdminLandingPages", () => ({}));
vi.mock("@/components/admin/ImageCompressionCard", () => ({}));

it("updates only the global gallery default, including in Arabic", () => {
  mocks.read.mockReturnValue({ data: true });
  render(<I18nPreview lang="ar" setLang={() => {}}><GalleryAutoplayCard /></I18nPreview>);
  const toggle = screen.getByRole("switch", { name: "التشغيل التلقائي لصور المنتج" });
  expect(toggle).toBeChecked();
  expect(mocks.read).toHaveBeenCalledWith("product_gallery_autoplay", true);
  fireEvent.click(toggle);
  expect(mocks.mutate).toHaveBeenCalledWith({ key: "product_gallery_autoplay", value: false }, expect.any(Object));
});

it("waits for the default before showing a switch state", () => {
  mocks.read.mockReturnValue({ isPending: true });
  const view = render(<GalleryAutoplayCard />);
  expect(screen.getByRole("status")).toHaveTextContent("Loading");
  expect(screen.queryByRole("switch")).toBeNull();
  mocks.read.mockReturnValue({ data: true });
  view.rerender(<GalleryAutoplayCard />);
  expect(screen.getByRole("switch")).toBeChecked();
});

it("disables the switch when the setting cannot be read", () => {
  mocks.read.mockReturnValue({ isError: true });
  render(<GalleryAutoplayCard />);
  expect(screen.getByRole("switch")).toBeDisabled();
});

it("keeps gallery autoplay reads isolated from shipping_policy writes (OBJ-10)", () => {
  mocks.read.mockReturnValue({ data: true });
  render(<GalleryAutoplayCard />);
  expect(mocks.read).not.toHaveBeenCalledWith("shipping_policy", expect.anything());
});
