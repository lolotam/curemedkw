import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminProducts from "./AdminProducts";

const data = vi.hoisted(() => {
  const product = (id: string, brand: string, landingTheme: string, isOfferRelease = false) => ({
    id, slug: id, name: id, sku: id.toUpperCase(), brand, category: "Skin care",
    categoryId: null, categoryIds: [], price: 12, originalPrice: null,
    stockStatus: "in_stock", featured: false, updatedAt: "2026-01-01",
    landingTheme, landingAssets: { benefits: ["/b.png"] }, isOfferRelease,
  });
  return {
    products: [
      product("flex-1", "flexitol", "", true),
      product("flex-2", "flexitol", "flexitol_routine", false),
      product("kap-1", "kapiva", "gold_landing", false),
      product("kap-2", "kapiva", "kapiva_peaks", true),
    ],
    categories: [],
    update: vi.fn(),
    bulkStyle: vi.fn(),
    remove: vi.fn(),
    bulkRemove: vi.fn(),
  };
});

vi.mock("@/lib/db", () => ({
  useProducts: () => ({ data: data.products }),
  useCategories: () => ({ data: data.categories }),
  useDeleteProduct: () => ({ mutate: data.remove }),
  useBulkDeleteProducts: () => ({ mutate: data.bulkRemove }),
  useUpdateProduct: () => ({ mutateAsync: data.update }),
  useBulkUpdateLandingTheme: () => ({ mutate: data.bulkStyle, isPending: false }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const routerFlags = { v7_startTransition: true, v7_relativeSplatPath: true };

function renderProducts() {
  return render(<MemoryRouter future={routerFlags}><AdminProducts /></MemoryRouter>);
}

function row(name: string) {
  return within(screen.getByText(name, { exact: true }).closest("tr")!);
}

function open(trigger: HTMLElement) {
  fireEvent.keyDown(trigger, { key: "Enter" });
}

function optionNames() {
  return screen.getAllByRole("option").map((option) => option.textContent);
}

async function pick(name: string) {
  await act(async () => {
    fireEvent.click(screen.getByRole("option", { name }));
  });
}

function select(...names: string[]) {
  for (const name of names) fireEvent.click(screen.getByLabelText(`Select ${name}`));
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  data.update.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Style column", () => {
  it.each([
    ["hartington", "Studio", "Care journal", "Essentials"],
    ["phytophar", "Spectrum", "Daily guide", "At a glance"],
    ["lafes", "Fresh Air", "Care routine", "Quick shop"],
    ["hualunhongli", "Thermal Flow", "Care routine", "Quick shop"],
  ])("offers brand-specific single and bulk updates for %s", async (brand, first, routine, quick) => {
    const ids = ["item-a", "item-b"];
    const original = data.products;
    data.products = ids.map(id => ({ ...original[0], id, name: id, brand }));
    try {
      renderProducts();
      open(row(ids[0]).getByLabelText("Style: Default"));
      expect(optionNames()).toEqual(["Default", "Gold landing page", first, routine, quick]);
      await pick(first);
      expect(data.update).toHaveBeenCalledWith({ id: ids[0], patch: { landingTheme: brand + "_showcase" } });
      vi.spyOn(window, "confirm").mockReturnValue(true);
      select(...ids);
      open(screen.getByLabelText("Set style for selected products"));
      await pick(routine);
      expect(data.bulkStyle).toHaveBeenCalledWith(
        { ids: expect.arrayContaining(ids), brand, theme: brand + "_routine" }, expect.any(Object),
      );
      expect(data.bulkStyle.mock.calls[0][0].ids).toHaveLength(2);
    } finally {
      data.products = original;
    }
  });

  it("offers a Flexitol product exactly four choices", () => {
    renderProducts();
    open(row("flex-1").getByLabelText("Style: Default"));
    expect(optionNames()).toEqual(["Default", "Aqua", "Care routine", "Quick shop"]);
  });

  it("saves the Kapiva routine from its five choices", async () => {
    renderProducts();
    open(row("kap-1").getByLabelText("Style: Gold landing page"));
    expect(optionNames()).toEqual(["Default", "Gold landing page", "Gold Peaks", "Care routine", "Quick shop"]);
    await pick("Care routine");
    expect(data.update).toHaveBeenCalledWith({ id: "kap-1", patch: { landingTheme: "kapiva_routine" } });
  });

  it("shows a Flexitol product its current style", () => {
    renderProducts();
    expect(row("flex-2").getByLabelText("Style: Care routine")).toBeInTheDocument();
  });

  it("saves the chosen style for that product only, without touching its images", async () => {
    renderProducts();
    open(row("flex-1").getByLabelText("Style: Default"));
    await pick("Aqua");
    expect(data.update).toHaveBeenCalledWith({ id: "flex-1", patch: { landingTheme: "flexitol_aqua" } });
    expect(toast.success).toHaveBeenCalledWith("Style updated");
  });

  it("reports a failed style change", async () => {
    data.update.mockRejectedValueOnce(new Error("write denied"));
    renderProducts();
    open(row("flex-1").getByLabelText("Style: Default"));
    await pick("Quick shop");
    expect(toast.error).toHaveBeenCalledWith("write denied");
  });

  it("resets a style the new brand cannot use when the brand changes", async () => {
    renderProducts();
    open(row("flex-2").getByLabelText("Brand: Flexitol"));
    await pick("Kapiva");
    expect(data.update).toHaveBeenCalledWith({ id: "flex-2", patch: { brand: "kapiva", landingTheme: "" } });
  });

  it("keeps a style the new brand can still use when the brand changes", async () => {
    renderProducts();
    open(row("kap-1").getByLabelText("Brand: Kapiva"));
    await pick("NADA");
    expect(data.update).toHaveBeenCalledWith({ id: "kap-1", patch: { brand: "nada" } });
  });
});

describe("bulk style change", () => {
  it("blocks a selection that mixes brands and keeps bulk deletion available", () => {
    renderProducts();
    select("flex-1", "kap-1");
    expect(screen.queryByLabelText("Set style for selected products")).not.toBeInTheDocument();
    expect(screen.getByText("Mixed brands selected — pick products from one brand to change style")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete 2" })).toBeInTheDocument();
    expect(data.bulkStyle).not.toHaveBeenCalled();
  });

  it("applies the Kapiva Quick shop ID only after count confirmation", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    renderProducts();
    select("kap-1", "kap-2");
    open(screen.getByLabelText("Set style for selected products"));
    expect(optionNames()).toEqual(["Default", "Gold landing page", "Gold Peaks", "Care routine", "Quick shop"]);
    await pick("Quick shop");
    expect(confirm).toHaveBeenCalledWith('Apply "Quick shop" to 2 Kapiva products?');
    expect(data.bulkStyle).toHaveBeenCalledWith(
      { ids: expect.arrayContaining(["kap-1", "kap-2"]), brand: "kapiva", theme: "kapiva_quick" }, expect.any(Object),
    );
    expect(data.bulkStyle.mock.calls[0][0].ids).toHaveLength(2);
  });

  it("confirms the count, then applies the style to the selected ids only", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    renderProducts();
    select("flex-1", "flex-2");
    open(screen.getByLabelText("Set style for selected products"));
    await pick("Aqua");
    expect(confirm).toHaveBeenCalledWith('Apply "Aqua" to 2 Flexitol products?');
    expect(data.bulkStyle).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    open(screen.getByLabelText("Set style for selected products"));
    await pick("Aqua");
    expect(data.bulkStyle).toHaveBeenCalledWith(
      {
        ids: expect.arrayContaining(["flex-1", "flex-2"]),
        brand: "flexitol",
        theme: "flexitol_aqua",
      },
      expect.any(Object),
    );
    expect(data.bulkStyle.mock.calls[0][0].ids).toHaveLength(2);
  });

  it("applies the default page through the same confirmation", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderProducts();
    select("flex-2");
    open(screen.getByLabelText("Set style for selected products"));
    await pick("Default");
    expect(window.confirm).toHaveBeenCalledWith('Apply "Default" to 1 Flexitol product?');
    expect(data.bulkStyle).toHaveBeenCalledWith(
      { ids: ["flex-2"], brand: "flexitol", theme: "" },
      expect.any(Object),
    );
  });

  it("clears the selection after a complete update", async () => {
    data.bulkStyle.mockImplementation((_vars, options) => options.onSuccess({ requested: 2, updated: 2 }));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderProducts();
    select("flex-1", "flex-2");
    open(screen.getByLabelText("Set style for selected products"));
    await pick("Care routine");
    expect(toast.success).toHaveBeenCalledWith('Applied "Care routine" to 2 products');
    expect(screen.queryByRole("button", { name: "Delete 2" })).not.toBeInTheDocument();
  });

  it("reports a partial update and keeps the selection for a retry", async () => {
    data.bulkStyle.mockImplementation((_vars, options) => options.onSuccess({ requested: 2, updated: 1 }));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderProducts();
    select("flex-1", "flex-2");
    open(screen.getByLabelText("Set style for selected products"));
    await pick("Aqua");
    expect(toast.error).toHaveBeenCalledWith(
      "Only 1 of 2 products were updated. The list was refreshed — review it and try again.",
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Delete 2" })).toBeInTheDocument();
  });

  it("reports a failed update", async () => {
    data.bulkStyle.mockImplementation((_vars, options) => options.onError(new Error("write denied")));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderProducts();
    select("flex-1");
    open(screen.getByLabelText("Set style for selected products"));
    await pick("Quick shop");
    expect(toast.error).toHaveBeenCalledWith("write denied");
    expect(screen.getByRole("button", { name: "Delete 1" })).toBeInTheDocument();
  });
});

describe("Releases & Sales row pill", () => {
  it("shows static Offer pill inside .admin-result-product as a shrink-proof sibling after <Link> on selected rows only", () => {
    renderProducts();
    const headerCells = screen.getAllByRole("columnheader");
    expect(headerCells).toHaveLength(10);

    for (const selectedId of ["flex-1", "kap-2"]) {
      const cell = row(selectedId).getByText(selectedId, { exact: true }).closest(".admin-result-product");
      expect(cell).not.toBeNull();
      const link = cell!.querySelector("a");
      expect(link).not.toBeNull();
      const pill = within(cell as HTMLElement).getByText(/^(Offer|عرض)$/);
      expect(pill).toHaveClass("shrink-0", "bg-red-700", "text-white");
      expect(link!.contains(pill)).toBe(false);
    }

    for (const unselectedId of ["flex-2", "kap-1"]) {
      const cell = row(unselectedId).getByText(unselectedId, { exact: true }).closest(".admin-result-product");
      expect(cell).not.toBeNull();
      expect(within(cell as HTMLElement).queryByText(/^(Offer|عرض)$/)).toBeNull();
    }
  });
});
