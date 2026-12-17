import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n";
import { ThemeProvider } from "@/lib/theme";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectTrigger } from "@/components/ui/select";
import { AdminLayout } from "./AdminLayout";

vi.mock("@/lib/admin", () => ({ useAdminSession: () => ({ user: {}, isAdmin: true }) }));
vi.mock("@/lib/db", () => ({
  useUnreadMessageCount: () => ({}),
  useBrandingLogo: () => ({}),
  useBrandingLogoRemoveBg: () => ({}),
}));
vi.mock("./EvolutionStatusBanner", () => ({ EvolutionStatusBanner: () => null }));

afterEach(() => {
  cleanup();
  localStorage.clear();
  document.documentElement.removeAttribute("dir");
  document.documentElement.removeAttribute("lang");
});

function NestedControls() {
  return (
    <Tabs defaultValue="email">
      <TabsList aria-label="Channel"><TabsTrigger value="email">Email</TabsTrigger></TabsList>
      <Tabs defaultValue="first">
        <TabsList aria-label="Audience">
          <TabsTrigger value="first">Customer</TabsTrigger>
          <TabsTrigger value="second">Admin</TabsTrigger>
          <TabsTrigger value="third">Team</TabsTrigger>
        </TabsList>
      </Tabs>
      <Select><SelectTrigger aria-label="Status" /></Select>
    </Tabs>
  );
}

it("updates nested Radix controls and arrow navigation without resetting the selected tab", async () => {
  render(
    <I18nProvider><ThemeProvider><MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route element={<AdminLayout />}><Route index element={<NestedControls />} /></Route>
      </Routes>
    </MemoryRouter></ThemeProvider></I18nProvider>,
  );
  const tabs = within(screen.getByRole("tablist", { name: "Audience" })).getAllByRole("tab");
  const checkDirection = (dir: string) => {
    for (const list of screen.getAllByRole("tablist")) expect(list.parentElement).toHaveAttribute("dir", dir);
    expect(screen.getByRole("combobox")).toHaveAttribute("dir", dir);
  };
  checkDirection("ltr");
  fireEvent.click(screen.getByRole("button", { name: "التبديل إلى العربية" }));
  checkDirection("rtl");
  act(() => tabs[0].focus());
  fireEvent.keyDown(tabs[0], { key: "ArrowLeft" });
  await waitFor(() => expect(tabs[1]).toHaveAttribute("aria-selected", "true"));
  fireEvent.click(screen.getByRole("button", { name: "Switch to English" }));
  checkDirection("ltr");
  expect(tabs[1]).toHaveAttribute("aria-selected", "true");
  act(() => tabs[1].focus());
  fireEvent.keyDown(tabs[1], { key: "ArrowRight" });
  await waitFor(() => expect(tabs[2]).toHaveAttribute("aria-selected", "true"));
});
