import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { I18nProvider } from "@/lib/i18n";
import { ThemeProvider } from "@/lib/theme";
import { AdminPreferences } from "./AdminPreferences";
import { MailEditor } from "./mail/MailEditor";

it("translates formatting controls without translating the message", () => {
  render(
    <ThemeProvider><I18nProvider>
      <AdminPreferences />
      <MailEditor value="Bold" onChange={() => {}} disabled={false} label="Body" />
    </I18nProvider></ThemeProvider>,
  );
  expect(screen.getByRole("button", { name: "Bold" })).toHaveAttribute("title", "Bold");
  fireEvent.click(screen.getByRole("button", { name: "التبديل إلى العربية" }));
  expect(screen.getByRole("button", { name: "عريض" })).toHaveAttribute("title", "عريض");
  expect(screen.getByRole("textbox")).toHaveValue("Bold");
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  document.documentElement.removeAttribute("dir");
  document.documentElement.removeAttribute("lang");
  document.documentElement.classList.remove("dark");
});

it("restores the selected admin direction and theme and switches back without a refresh", () => {
  const mount = () => render(
    <ThemeProvider><I18nProvider><AdminPreferences /></I18nProvider></ThemeProvider>,
  );
  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  const view = mount();
  click("التبديل إلى العربية");
  click("تفعيل المظهر الداكن");
  expect(localStorage.getItem("curemed.lang")).toBe("ar");
  expect(localStorage.getItem("curemed.theme")).toBe("dark");
  view.unmount();
  mount();
  expect(document.documentElement.dir).toBe("rtl");
  expect(document.documentElement.lang).toBe("ar");
  expect(document.documentElement).toHaveClass("dark");
  click("Switch to English");
  click("Switch to light mode");
  expect(document.documentElement.dir).toBe("ltr");
  expect(document.documentElement).not.toHaveClass("dark");
});
