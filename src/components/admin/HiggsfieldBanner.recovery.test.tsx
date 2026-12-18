import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { higgsfieldJobStorageKey } from "@/hooks/useHiggsfieldJob";
import type { Action } from "@/lib/higgsfieldLanding";
import { HiggsfieldBanner } from "./HiggsfieldBanner";

const sdk = vi.hoisted(() => ({ invoke: vi.fn(), lang: "en" }));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ functions: { invoke: sdk.invoke } }),
}));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { id: "admin-one" } }) }));
vi.mock("@/lib/i18n", () => ({ useI18n: () => ({ lang: sdk.lang }) }));

const storageKey = higgsfieldJobStorageKey("admin-one", "product");
const ok = (data: unknown) => ({ data, error: null });
const failed = (code?: string) => ({
  data: null, error: new Error("Edge function failed"), response: code && Response.json({ error: code }),
});
const calls = (action: Action["action"]) => sdk.invoke.mock.calls
  .map(([, { body }]) => body as Action).filter((body) => body.action === action);

beforeEach(() => {
  sdk.invoke.mockReset();
  sdk.lang = "en";
  sessionStorage.clear();
});

async function openBanner() {
  render(<MemoryRouter><QueryClientProvider client={new QueryClient()}>
    <HiggsfieldBanner productId="product" onSelect={vi.fn()} />
  </QueryClientProvider></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: /Generate with Higgsfield|توليد باستخدام Higgsfield/ }));
}

it.each([
  ["job_not_found", true],
  ["connection_changed", true],
  ["not_connected", false],
])("retains the stored job after %s until the admin resets it", async (code, connected) => {
  sessionStorage.setItem(storageKey, "previous-job");
  let isConnected = connected;
  sdk.invoke.mockImplementation(async (_name: string, { body }: { body: Action }) => {
    switch (body.action) {
      case "connection": return ok({ connected: isConnected, connectionId: isConnected ? "current" : undefined });
      case "models": return ok({ items: [{ id: "example", name: "Example model" }], next: null });
      case "job": return failed(code);
      default: throw new Error("Unexpected action: " + body.action);
    }
  });

  await openBanner();
  expect(await screen.findByRole("alert")).toHaveTextContent("may already have used credits");
  const reset = screen.getByRole("button", { name: "Start a new request" });
  expect(sessionStorage.getItem(storageKey)).toBe("previous-job");
  if (connected) {
    expect(screen.getByLabelText("Image model")).toBeDisabled();
  } else {
    expect(screen.getByRole("link", { name: "Manage Higgsfield in Image Models" })).toBeVisible();
  }

  isConnected = true;
  fireEvent.click(reset);
  expect(sessionStorage.getItem(storageKey)).toBeNull();
  await screen.findByRole("option", { name: "Example model" });
  expect(screen.getByLabelText("Image model")).toBeEnabled();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(calls("job")).toEqual([{ action: "job", id: "previous-job" }]);
  expect(calls("quote")).toEqual([]);
  expect(calls("generate")).toEqual([]);
});

it("keeps the original job available for a status check after reconnecting", async () => {
  sessionStorage.setItem(storageKey, "previous-job");
  let reauthorized = false;
  sdk.invoke.mockImplementation(async (_name: string, { body }: { body: Action }) => {
    switch (body.action) {
      case "connection": return ok({ connected: true, connectionId: "current" });
      case "models": return ok({ items: [], next: null });
      case "job": return reauthorized ? ok({ id: "previous-job", status: "running", outputs: [] }) : failed("reconnect_required");
      default: throw new Error("Unexpected action: " + body.action);
    }
  });
  await openBanner();
  expect(await screen.findByRole("alert")).toHaveTextContent("Reconnect the original Higgsfield account");
  expect(screen.getByRole("link", { name: "Manage Higgsfield in Image Models" })).toHaveAttribute("href", "/admin/models?tab=image");
  expect(screen.queryByRole("button", { name: "Start a new request" })).toBeNull();
  reauthorized = true;
  fireEvent.click(screen.getByRole("button", { name: "Check generation status" }));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(sessionStorage.getItem(storageKey)).toBe("previous-job");
  expect(calls("job")).toEqual(Array(2).fill({ action: "job", id: "previous-job" }));
  expect(calls("generate")).toEqual([]);
});

it("localizes the previous-charge warning and reset action in Arabic", async () => {
  sdk.lang = "ar";
  sessionStorage.setItem(storageKey, "previous-job");
  sdk.invoke.mockImplementation(async (_name: string, { body }: { body: Action }) =>
    body.action === "job" ? failed("job_not_found") : ok({ connected: false }));

  await openBanner();
  expect(await screen.findByRole("alert")).toHaveTextContent("ربما خُصمت تكلفته من رصيدك بالفعل");
  expect(screen.getByRole("button", { name: "ابدأ طلبًا جديدًا" })).toBeEnabled();
  expect(sessionStorage.getItem(storageKey)).toBe("previous-job");
});

it("clears the previous form and requires a fresh estimate and confirmation after an ambiguous submission", async () => {
  let quoteCount = 0;
  sdk.invoke.mockImplementation(async (_name: string, { body }: { body: Action }) => {
    switch (body.action) {
      case "connection": return ok({ connected: true, connectionId: "current" });
      case "models": return ok({ items: [{ id: "example", name: "Example model" }], next: null });
      case "model": return ok({ id: "example", fields: [{ name: "quality", type: "number", default: 2 }], referenceRoles: [] });
      case "quote": return ok({ id: `quote-${++quoteCount}`, credits: 3, expiresAt: new Date(Date.now() + 60_000).toISOString(), adjusted: [] });
      case "generate": return body.id === "quote-1" ? failed() : ok({ id: body.id, status: "running", outputs: [] });
      case "job": return body.id === "quote-1" ? failed("job_not_found") : ok({ id: body.id, status: "running", outputs: [] });
      default: throw new Error("Unexpected action: " + body.action);
    }
  });

  await openBanner();
  await screen.findByRole("option", { name: "Example model" });
  const model = screen.getByLabelText("Image model");
  const estimate = screen.getByRole("button", { name: "Estimate cost" });
  fireEvent.change(model, { target: { value: "example" } });
  fireEvent.change(await screen.findByLabelText("Prompt"), { target: { value: "Old prompt" } });
  fireEvent.change(screen.getByLabelText("quality"), { target: { value: "4" } });
  fireEvent.click(estimate);
  fireEvent.click(await screen.findByRole("button", { name: "Confirm and generate" }));
  const reset = await screen.findByRole("button", { name: "Start a new request" });
  expect(sessionStorage.getItem(storageKey)).toBe("quote-1");
  expect(calls("generate")).toEqual([{ action: "generate", id: "quote-1", credits: 3 }]);

  fireEvent.click(reset);
  expect(sessionStorage.getItem(storageKey)).toBeNull();
  expect(model).toHaveValue("");
  expect(estimate).toBeDisabled();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByRole("button", { name: "Confirm and generate" })).toBeNull();
  expect(calls("quote")).toHaveLength(1);
  expect(calls("generate")).toHaveLength(1);

  fireEvent.change(model, { target: { value: "example" } });
  const prompt = await screen.findByLabelText("Prompt");
  expect(prompt).toHaveValue("");
  expect(screen.getByLabelText("quality")).toHaveValue(2);
  fireEvent.change(prompt, { target: { value: "New prompt" } });
  fireEvent.click(estimate);
  const confirm = await screen.findByRole("button", { name: "Confirm and generate" });
  expect(calls("generate")).toHaveLength(1);
  fireEvent.click(confirm);
  await waitFor(() => expect(calls("generate")).toEqual([
    { action: "generate", id: "quote-1", credits: 3 },
    { action: "generate", id: "quote-2", credits: 3 },
  ]));
});

it("keeps the stored job and uses only a status check after a network failure", async () => {
  sessionStorage.setItem(storageKey, "previous-job");
  let recovered = false;
  sdk.invoke.mockImplementation(async (_name: string, { body }: { body: Action }) => {
    if (body.action === "connection") return ok({ connected: false });
    if (body.action === "job") return recovered
      ? ok({ id: "previous-job", status: "running", outputs: [] }) : failed();
    throw new Error("Unexpected action: " + body.action);
  });

  await openBanner();
  expect(await screen.findByRole("alert")).toHaveTextContent("Higgsfield request failed");
  expect(screen.queryByRole("button", { name: "Start a new request" })).toBeNull();
  recovered = true;
  fireEvent.click(screen.getByRole("button", { name: "Check generation status" }));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(sessionStorage.getItem(storageKey)).toBe("previous-job");
  expect(calls("job")).toEqual([
    { action: "job", id: "previous-job" }, { action: "job", id: "previous-job" },
  ]);
  expect(calls("generate")).toEqual([]);
});
