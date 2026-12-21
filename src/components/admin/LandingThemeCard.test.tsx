import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LandingThemeCard } from "@/components/admin/LandingThemeCard";
import { LANDING_THEMES, type LandingAssets } from "@/lib/landingThemes";

const GOLD = LANDING_THEMES[0];
const AQUA = LANDING_THEMES.find((theme) => theme.id === "flexitol_aqua")!;
const UPLOADS: LandingAssets = { benefits: ["/b.png"], highlights: ["/h.png"] };

function renderCard(theme: string, brand: "flexitol" | "kapiva" | "abc" | "lafes" | "hualunhongli" = "kapiva") {
  const onThemeChange = vi.fn();
  const onAssetsChange = vi.fn();
  render(
    <LandingThemeCard
      theme={theme}
      assets={UPLOADS}
      brand={brand}
      productSlug="a-product"
      onThemeChange={onThemeChange}
      onAssetsChange={onAssetsChange}
    />,
  );
  return { onThemeChange, onAssetsChange };
}

function openLayout() {
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Page layout" }), { key: "Enter" });
}

function optionNames() {
  openLayout();
  return screen.getAllByRole("option").map((option) => option.textContent);
}

async function choose(name: string) {
  openLayout();
  await act(async () => {
    fireEvent.click(screen.getByRole("option", { name }));
  });
}

describe("LandingThemeCard", () => {
  it.each([
    ["hartington", "lazolex"], ["phytophar", "lyso-syrup-100ml"],
    ["lafes", "lafe-s-deodorant-stick-lavender-aloe-soothe"],
    ["hualunhongli", "hualun-self-heating-fir-theraplast-last-12-hours-4pcs"],
  ] as const)(
    "shows all six removable default photos for %s", (brand, slug) => {
      const onAssetsChange = vi.fn();
      const { container } = render(
        <LandingThemeCard theme={brand + "_showcase"} assets={{}} brand={brand}
          productSlug={slug} savedSlug={slug} onThemeChange={vi.fn()} onAssetsChange={onAssetsChange} />,
      );
      expect(container.querySelectorAll(`img[src^="/landing/${brand}/${slug}/"]`)).toHaveLength(6);
      fireEvent.click(screen.getAllByTitle("Remove")[0]);
      expect(onAssetsChange).toHaveBeenCalledWith({ hero: [] });
    },
  );
  it("shows the saved Heel Balm product's supplied artwork and permits individual removals", () => {
    const onAssetsChange = vi.fn();
    const { container } = render(
      <LandingThemeCard theme={AQUA.id} assets={{}} brand="flexitol"
        productSlug="edited-display-name" savedSlug="heel-balm"
        onThemeChange={vi.fn()} onAssetsChange={onAssetsChange} />,
    );
    expect(container.querySelectorAll('img[src^="/landing/flexitol-heel-balm/"]')).toHaveLength(6);
    fireEvent.click(screen.getAllByTitle("Remove")[0]);
    expect(onAssetsChange).toHaveBeenCalledWith({ highlights: [] });
  });

  // The upload fields are the whole point of the card, and the requirement is
  // that they appear only once a theme is chosen.
  it("shows an upload field for every section once a theme is selected", () => {
    renderCard(GOLD.id);
    for (const section of GOLD.sections) {
      expect(screen.getByText(section.label)).toBeInTheDocument();
    }
  });

  it("hides the upload fields while the default layout is selected", () => {
    renderCard("");
    for (const section of GOLD.sections) {
      expect(screen.queryByText(section.label)).not.toBeInTheDocument();
    }
    expect(screen.getByText("Default product page")).toBeInTheDocument();
  });

  it("offers a Flexitol product exactly four choices", () => {
    renderCard("", "flexitol");
    expect(optionNames()).toEqual([
      "Default product page",
      "Aqua",
      "Care routine",
      "Quick shop",
    ]);
  });

  it("requires an explicit selection to replace an unknown style with Default", async () => {
    const { onThemeChange } = renderCard("lafes_future", "lafes");
    expect(screen.getByText("Unrecognized layout")).toBeInTheDocument();
    expect(onThemeChange).not.toHaveBeenCalled();
    await choose("Default product page");
    expect(onThemeChange).toHaveBeenCalledWith("");
  });

  it("selects Thermal Flow without discarding existing media", async () => {
    const { onThemeChange, onAssetsChange } = renderCard("", "hualunhongli");
    expect(optionNames()).toEqual(["Default product page", "Gold landing page", "Thermal Flow", "Care routine", "Quick shop"]);
    await act(async () => { fireEvent.click(screen.getByRole("option", { name: "Thermal Flow" })); });
    expect(onThemeChange).toHaveBeenCalledWith("hualunhongli_showcase");
    expect(onAssetsChange).not.toHaveBeenCalled();
  });

  it("offers the five Lafe's layouts and retains uploaded artwork", async () => {
    const { onThemeChange, onAssetsChange } = renderCard("gold_landing", "lafes");
    expect(optionNames()).toEqual(["Default product page", "Gold landing page", "Fresh Air", "Care routine", "Quick shop"]);
    await act(async () => { fireEvent.click(screen.getByRole("option", { name: "Fresh Air" })); });
    expect(onThemeChange).toHaveBeenCalledWith("lafes_showcase");
    expect(onAssetsChange).not.toHaveBeenCalled();
  });

  it("offers all five Kapiva choices in order", () => {
    renderCard("", "kapiva");
    expect(optionNames()).toEqual(["Default product page", "Gold landing page", "Gold Peaks", "Care routine", "Quick shop"]);
  });

  it.each([["Care routine", "kapiva_routine"], ["Quick shop", "kapiva_quick"]])(
    "switches Gold Peaks to %s without altering the uploads", async (name, id) => {
      const { onThemeChange, onAssetsChange } = renderCard("kapiva_peaks", "kapiva");
      await choose(name);
      expect(onThemeChange).toHaveBeenCalledWith(id);
      expect(onAssetsChange).not.toHaveBeenCalled();
    },
  );

  it("offers an ABC product Gold plus its Botanical Pure style", () => {
    renderCard("", "abc");
    expect(optionNames()).toEqual([
      "Default product page",
      "Gold landing page",
      "Botanical Pure",
    ]);
  });

  it("shows the upload fields, hero and closing included, for the ABC botanical style", () => {
    const BOTANICAL = LANDING_THEMES.find((theme) => theme.id === "abc_botanical")!;
    renderCard(BOTANICAL.id, "abc");
    for (const section of BOTANICAL.sections) {
      expect(screen.getByText(section.label)).toBeInTheDocument();
    }
  });

  it("shows the upload fields for a Flexitol style", () => {
    renderCard(AQUA.id, "flexitol");
    for (const section of AQUA.sections) {
      expect(screen.getByText(section.label)).toBeInTheDocument();
    }
  });

  // Switching styles must never drop uploads: the admin can go back to a
  // style, or to the default page, without re-uploading anything.
  it.each([
    ["Care routine", "flexitol_routine"],
    ["Default product page", ""],
  ])("keeps every uploaded image when switching to %s", async (option, stored) => {
    const { onThemeChange, onAssetsChange } = renderCard(AQUA.id, "flexitol");
    await choose(option);
    expect(onThemeChange).toHaveBeenCalledWith(stored);
    expect(onAssetsChange).not.toHaveBeenCalled();
  });

  it.each([
    ["Gold landing page", GOLD.id, "flexitol"],
    ["Aqua", AQUA.id, "kapiva"],
  ])("shows the default page and says why when %s is saved on the wrong brand", (label, theme, brand) => {
    renderCard(theme, brand as "flexitol" | "kapiva");
    for (const section of GOLD.sections) {
      expect(screen.queryByText(section.label)).not.toBeInTheDocument();
    }
    expect(screen.getByText("Default product page")).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`^${label} — this saved style isn't available`))).toBeInTheDocument();
  });
});
