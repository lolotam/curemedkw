import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { I18nProvider } from "@/lib/i18n";
import AdminProducts from "./AdminProducts";
import AdminUsers from "./AdminUsers";

const data = vi.hoisted(() => {
  const products = Array.from({ length: 22 }, (_, index) => {
    const number = String(index + 1).padStart(2, "0");
    return {
      id: `product-${number}`, slug: `fixture-${number}`, name: `Product ${number}`,
      sku: `SKU-${number}`, brand: "flexitol", category: "Skin care",
      categoryId: null, categoryIds: [], price: 12, originalPrice: 15,
      stockStatus: "in_stock", featured: false, updatedAt: `2026-01-${String(22 - index).padStart(2, "0")}`,
    };
  });
  const users = Array.from({ length: 22 }, (_, index) => {
    const number = String(index + 1).padStart(2, "0");
    return {
      profile: { id: `user-${number}`, fullName: `Customer ${number}`, phone: `555010${number}`, isBlocked: false },
      isAdmin: false,
      orderCount: index,
    };
  });
  return {
    products, users,
    categories: [{ id: "fixture-category", nameEn: "Fixture category", nameAr: "فئة", sortOrder: 0 }],
    remove: vi.fn(), bulkRemove: vi.fn(), bulkStyle: vi.fn(), update: vi.fn().mockResolvedValue(undefined),
    role: vi.fn().mockResolvedValue(undefined), block: vi.fn().mockResolvedValue(undefined),
    notify: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock("@/lib/db", () => ({
  useProducts: () => ({ data: data.products }),
  useCategories: () => ({ data: data.categories }),
  useDeleteProduct: () => ({ mutate: data.remove }),
  useBulkDeleteProducts: () => ({ mutate: data.bulkRemove }),
  useBulkUpdateLandingTheme: () => ({ mutate: data.bulkStyle, isPending: false }),
  useUpdateProduct: () => ({ mutateAsync: data.update }),
  useAdminUsers: () => ({ data: data.users }),
  useToggleAdminRole: () => ({ mutateAsync: data.role }),
  useToggleUserBlock: () => ({ mutateAsync: data.block }),
  useCreateNotification: () => ({ mutateAsync: data.notify }),
  useUnreadMessageCount: () => ({}),
  useBrandingLogo: () => ({}),
  useBrandingLogoRemoveBg: () => ({}),
}));
vi.mock("@/lib/admin", () => ({ useAdminSession: () => ({ user: { id: "fixture-admin" }, isAdmin: true }), adminLogout: vi.fn() }));
vi.mock("@/lib/theme", () => ({ useTheme: () => ({ theme: "light", toggle: vi.fn() }) }));
vi.mock("@/components/admin/EvolutionStatusBanner", () => ({ EvolutionStatusBanner: () => null }));

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  data.update.mockResolvedValue(undefined);
  data.role.mockResolvedValue(undefined);
  data.block.mockResolvedValue(undefined);
  data.notify.mockResolvedValue(undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  document.documentElement.removeAttribute("dir");
  document.documentElement.removeAttribute("lang");
});

const routerFlags = { v7_startTransition: true, v7_relativeSplatPath: true };

function renderProducts() {
  return render(<MemoryRouter future={routerFlags}><AdminProducts /></MemoryRouter>);
}

function resultRow(name: string) {
  const row = screen.getByText(name, { exact: true }).closest("tr");
  expect(row).not.toBeNull();
  return within(row!);
}

describe("Products results", { timeout: 15000 }, () => {
  it("paginates the sorted results and searches all products from a later page", () => {
    renderProducts();
    expect(screen.getByRole("status")).toHaveTextContent("1–20 of 22");
    expect(screen.queryByText("Product 22", { exact: true })).toBeNull();

    fireEvent.click(screen.getByLabelText("Next page"));
    expect(screen.getByRole("status")).toHaveTextContent("21–22 of 22");
    expect(screen.getByLabelText("Next page")).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Search products"), { target: { value: "SKU-02" } });
    expect(screen.getByRole("status")).toHaveTextContent("1–1 of 1");
    expect(screen.getByText("Product 02", { exact: true })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Search products"), { target: { value: "missing fixture" } });
    expect(screen.getByText("No products found.")).toBeInTheDocument();
  });

  it("keeps product details, row actions and selection available on the last page", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderProducts();
    fireEvent.click(screen.getByLabelText("Next page"));
    const row = resultRow("Product 22");
    expect(row.getByText("In stock")).toBeInTheDocument();
    expect(row.getByRole("link", { name: "View product page" })).toHaveAttribute("href", "/flexitol/product/fixture-22");
    expect(row.getByRole("link", { name: "Edit product" })).toHaveAttribute("href", "/admin/products/fixture-22");
    fireEvent.click(row.getByRole("button", { name: "Delete product" }));
    expect(data.remove).toHaveBeenCalledWith("product-22", expect.any(Object));
    fireEvent.click(row.getByRole("button", { name: "Click to feature on home page" }));
    await waitFor(() => expect(data.update).toHaveBeenCalledWith({ id: "product-22", patch: { featured: true } }));
    fireEvent.click(row.getByRole("checkbox", { name: "Select Product 22" }));
    fireEvent.click(screen.getByLabelText("Previous page"));
    fireEvent.click(screen.getByRole("button", { name: "Delete 1" }));
    expect(data.bulkRemove).toHaveBeenCalledWith(["product-22"], expect.any(Object));
  });

  it("shares sorting between the compact control and desktop headers and selects all filtered pages", () => {
    renderProducts();
    fireEvent.click(screen.getByLabelText("Next page"));
    fireEvent.change(screen.getByLabelText("Sort by"), { target: { value: "name:desc" } });
    expect(screen.getByRole("status")).toHaveTextContent("1–20 of 22");
    expect(screen.getByText("Product 22", { exact: true })).toBeInTheDocument();
    const productHeader = screen.getByText("Product", { selector: "th button" });
    expect(productHeader.closest("th")).toHaveAttribute("aria-sort", "descending");
    fireEvent.click(productHeader);
    expect(screen.getByLabelText("Sort by")).toHaveValue("");
    fireEvent.click(screen.getByLabelText("Select all filtered products"));
    fireEvent.click(screen.getByLabelText("Next page"));
    expect(screen.getByLabelText("Select Product 22")).toBeChecked();
  });

  it("never includes hidden selections when deleting filtered products", () => {
    renderProducts();
    fireEvent.click(screen.getByLabelText("Select Product 01"));
    fireEvent.change(screen.getByLabelText("Search products"), { target: { value: "SKU-22" } });
    expect(screen.queryByRole("button", { name: "Delete 1" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Select all filtered products"));
    expect(screen.getByRole("button", { name: "Delete 1" })).toBeInTheDocument();
  });

  it("edits prices, brand and categories for the displayed product", async () => {
    renderProducts();
    fireEvent.change(screen.getByLabelText("Search products"), { target: { value: "SKU-22" } });
    const row = resultRow("Product 22");
    fireEvent.click(row.getByLabelText("Edit price: KD 12.00"));
    const price = row.getByLabelText("Price");
    fireEvent.change(price, { target: { value: "13" } });
    await act(async () => { fireEvent.blur(price); });
    expect(data.update).toHaveBeenCalledWith({ id: "product-22", patch: { price: 13 } });

    fireEvent.click(row.getByLabelText("Edit original price: KD 15.00"));
    const originalPrice = row.getByLabelText("Original price");
    fireEvent.change(originalPrice, { target: { value: "" } });
    await act(async () => { fireEvent.blur(originalPrice); });
    expect(data.update).toHaveBeenCalledWith({ id: "product-22", patch: { originalPrice: null } });

    fireEvent.keyDown(row.getByLabelText("Brand: Flexitol"), { key: "Enter" });
    await act(async () => { fireEvent.click(screen.getByRole("option", { name: "Kapiva" })); });
    expect(data.update).toHaveBeenCalledWith({ id: "product-22", patch: { brand: "kapiva" } });

    fireEvent.click(row.getByTitle("Click to edit categories"));
    fireEvent.click(screen.getByRole("button", { name: "Fixture category" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Done" })); });
    expect(data.update).toHaveBeenCalledWith({ id: "product-22", patch: { categoryIds: ["fixture-category"] } });
  });
});

it("keeps admin navigation available while Products and Users inherit RTL", async () => {
  localStorage.setItem("curemed.lang", "ar");
  render(
    <I18nProvider>
      <MemoryRouter future={routerFlags} initialEntries={["/admin/users"]}>
        <Routes>
          <Route path="/admin" element={<AdminLayout />}>
            <Route path="products" element={<AdminProducts />} />
            <Route path="users" element={<AdminUsers />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </I18nProvider>,
  );
  expect(screen.getByLabelText("نتائج المستخدمين").closest("[dir]")).toHaveAttribute("dir", "rtl");
  const menu = screen.getByLabelText("فتح قائمة الإدارة");
  expect(menu).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(menu);
  expect(menu).toHaveAttribute("aria-expanded", "true");
  const navigation = within(screen.getByLabelText("قائمة الإدارة"));
  const styles = navigation.getByRole("link", { name: "تصاميم الصفحات" });
  expect(styles).toHaveAttribute("href", "/admin/page-styles");
  expect(styles.previousElementSibling).toBe(navigation.getByRole("link", { name: "صفحات الهبوط" }));
  fireEvent.click(within(screen.getByLabelText("قائمة الإدارة")).getByRole("link", { name: "المنتجات" }));
  expect(await screen.findByLabelText("نتائج المنتجات")).toBeInTheDocument();
  expect(screen.getByLabelText("نتائج المنتجات").closest("[dir]")).toHaveAttribute("dir", "rtl");
  expect(menu).toHaveAttribute("aria-expanded", "false");
  expect(screen.getByRole("main")).toHaveFocus();
}, 15000);

describe("Users results", () => {
  it("paginates and searches by phone and name across the full set", () => {
    render(<AdminUsers />);
    expect(screen.getByRole("status")).toHaveTextContent("1–20 of 22");
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByRole("status")).toHaveTextContent("21–22 of 22");
    const search = screen.getByRole("searchbox", { name: "Search users" });
    fireEvent.change(search, { target: { value: "55501002" } });
    expect(screen.getByRole("row", { name: /Customer 02/ })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("1–1 of 1");
    fireEvent.change(search, { target: { value: "customer 22" } });
    expect(screen.getByRole("row", { name: /Customer 22/ })).toBeInTheDocument();
  });

  it("shows user details and targets the selected last-page user for every row action", async () => {
    render(<AdminUsers />);
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    const row = within(screen.getByRole("row", { name: /Customer 22/ }));
    expect(row.getByText("55501022")).toBeInTheDocument();
    expect(row.getByText("21")).toBeInTheDocument();
    expect(row.getByText("Active")).toBeInTheDocument();
    expect(row.getByText("Customer")).toBeInTheDocument();
    fireEvent.click(row.getByRole("button", { name: "Make admin" }));
    fireEvent.click(row.getByRole("button", { name: "Block" }));
    fireEvent.click(row.getByRole("button", { name: "Send notification" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Send notification to Customer 22" }));
    fireEvent.change(dialog.getByLabelText("Title"), { target: { value: "Fixture notice" } });
    fireEvent.click(dialog.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(data.notify).toHaveBeenCalledWith({
      userId: "user-22", title: "Fixture notice", body: "", type: "system",
    }));
    expect(data.role).toHaveBeenCalledWith({ userId: "user-22", makeAdmin: true });
    expect(data.block).toHaveBeenCalledWith({ userId: "user-22", blocked: true });
  });
});
