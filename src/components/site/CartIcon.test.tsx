import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { CartProvider } from "@/lib/cart";
import { I18nPreview } from "@/lib/i18n";
import { CartIcon } from "@/components/site/CartIcon";

const setting = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ useSiteSetting: setting }));

describe("CartIcon", () => {
  it.each([
    ["default", "/checkout", "Checkout"],
    ["unknown", "/checkout", "Checkout"],
    ["coast", "/cart", "Your cart"],
    ["oasis", "/cart", "Your cart"],
    ["express", "/cart", "Your cart"],
    [undefined, "/cart", "Your cart"],
  ])("opens the expected route for %s", (data, href, label) => {
    setting.mockReturnValue({ data, isPending: data === undefined });
    render(
      <MemoryRouter>
        <I18nPreview lang="en" setLang={() => {}}>
          <CartProvider><CartIcon /></CartProvider>
        </I18nPreview>
      </MemoryRouter>,
    );
    expect(setting).toHaveBeenCalledWith("branding_cart_page_style", "default");
    expect(screen.getByRole("link", { name: label })).toHaveAttribute("href", href);
  });
});
