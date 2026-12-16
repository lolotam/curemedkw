import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { AdminChannels, ChannelRedirect } from "./AdminChannels";

function Location() {
  const { pathname, search, hash } = useLocation();
  return <output>{pathname}{search}{hash}</output>;
}

function mount(path: string) {
  render(<MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/admin/order-inbox" element={<ChannelRedirect to="/admin/email" />} />
      <Route path="/admin/whatsapp" element={<ChannelRedirect to="/admin/integrations/whatsapp" />} />
      <Route element={<AdminChannels section="Messages" />}>
        {["messages", "email", "whatsapp/inbox"].map((item) =>
          <Route key={item} path={"/admin/" + item} element={<Location />} />)}
      </Route>
      <Route element={<AdminChannels section="Integrations" />}>
        <Route path="/admin/integrations/:key" element={<Location />} />
      </Route>
    </Routes>
  </MemoryRouter>);
}

describe("Admin channels", () => {
  it("keeps legacy search and hash, and makes all three conversations siblings", () => {
    mount("/admin/order-inbox?thread=one#last");
    expect(screen.getByRole("status")).toHaveTextContent("/admin/email?thread=one#last");
    const nav = within(screen.getByRole("navigation", { name: "Messages" }));
    expect(nav.getAllByRole("link")).toHaveLength(3);
    expect(nav.getByRole("link", { name: "Email" })).toHaveAttribute("aria-current", "page");
    fireEvent.click(nav.getByRole("link", { name: "WhatsApp" }));
    const content = screen.getByRole("status");
    expect(content).toHaveTextContent("/admin/whatsapp/inbox");
    expect(content.parentElement).toHaveClass("min-h-0", "flex-1", "overflow-hidden");
    expect(content.parentElement?.parentElement).toHaveClass("h-full", "overflow-hidden");
    fireEvent.click(nav.getByRole("link", { name: "Website" }));
    expect(screen.getByRole("status")).toHaveTextContent("/admin/messages");
  });

  it("keeps integration settings outside the conversations group", () => {
    mount("/admin/whatsapp?tab=pair");
    expect(screen.getByRole("status")).toHaveTextContent("/admin/integrations/whatsapp?tab=pair");
    const nav = within(screen.getByRole("navigation", { name: "Integrations" }));
    expect(nav.getAllByRole("link")).toHaveLength(2);
    fireEvent.click(nav.getByRole("link", { name: "Shipa" }));
    expect(screen.getByRole("status")).toHaveTextContent("/admin/integrations/shipa");
  });
});
