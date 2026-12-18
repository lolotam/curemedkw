import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { connectionKey, type Action, type Model } from "@/lib/higgsfieldLanding";
import { ProductImageDefaultModel } from "./ProductImageDefaultModel";

const api = vi.hoisted(() => ({
  readSetting: vi.fn(),
  upsert: vi.fn(),
  connection: vi.fn(),
  productImages: vi.fn(),
  lang: "en",
}));

vi.mock("@/integrations/supabase/clientRuntime", () => ({
  supabase: {
    from: (table: string) => {
      expect(table).toBe("site_settings");
      return {
        select: (column: string) => {
          expect(column).toBe("value");
          return {
            eq: (column: string, key: string) => {
              expect([column, key]).toEqual(["key", "product_image_higgsfield_model"]);
              return { maybeSingle: api.readSetting };
            },
          };
        },
        upsert: api.upsert,
      };
    },
  },
}));
vi.mock("@/lib/i18n", () => ({ useI18n: () => ({ lang: api.lang }) }));
vi.mock("@/lib/higgsfieldLanding", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/higgsfieldLanding")>(),
  getHiggsfieldConnection: api.connection,
}));
vi.mock("@/lib/productImages", () => ({ productImages: api.productImages }));

const second: Model = { id: "second", name: "Second model", fields: [], referenceRoles: [] };
const atlas: Model = { id: "openai/gpt-image-2/edit", name: "Atlas Image Edit", fields: [], referenceRoles: [] };
const settingKey = "product_image_higgsfield_model";
const page = (model: Pick<Model, "id" | "name">, next: string | null = null) => ({ items: [model], next });

function renderSetting() {
  const cache = new QueryClient();
  render(<QueryClientProvider client={cache}><ProductImageDefaultModel /></QueryClientProvider>);
  return cache;
}

async function chooseProvider(provider: string) {
  fireEvent.change(await screen.findByLabelText("Image provider"), { target: { value: provider } });
}

function selectModel(id: string) {
  fireEvent.change(screen.getByLabelText("Product image model"), { target: { value: id } });
}

const saveButton = () => screen.getByRole("button", { name: "Save default model" });
const clearButton = () => screen.getByRole("button", { name: "Clear default model" });

beforeEach(() => {
  vi.resetAllMocks();
  api.lang = "en";
  api.readSetting.mockResolvedValue({ data: null, error: null });
  api.upsert.mockResolvedValue({ error: null });
  api.connection.mockResolvedValue({ connected: true, connectionId: "test-connection" });
  api.productImages.mockImplementation(async (provider: string, body: Action) => {
    if (provider === "atlascloud" && body.action === "connection") return { connected: true };
    if (body.action === "models") {
      if (provider === "atlascloud") return page(atlas);
      return body.after ? page(second) : page({ id: "first", name: "First model" }, "page-2");
    }
    if (body.action === "model") {
      if (provider === "atlascloud" && body.model === atlas.id) return atlas;
      if (provider === "higgsfield" && body.model === second.id) return second;
      throw new Error("invalid_model");
    }
    throw new Error("Unexpected action " + body.action);
  });
});

it("requires an explicit selection and validates a later-page Higgsfield model before saving its plain id", async () => {
  renderSetting();
  await screen.findByText("No default model set.");
  expect(saveButton()).toBeDisabled();
  expect(clearButton()).toBeDisabled();
  expect(api.productImages).not.toHaveBeenCalled();

  await chooseProvider("higgsfield");
  await screen.findByRole("option", { name: "First model" });
  fireEvent.click(screen.getByRole("button", { name: "Load more models" }));
  await screen.findByRole("option", { name: second.name });
  expect(api.productImages).toHaveBeenCalledWith("higgsfield", { action: "models", after: "page-2" });
  expect(screen.getByLabelText("Product image model")).toHaveValue("");
  selectModel(second.id);
  expect(api.upsert).not.toHaveBeenCalled();

  fireEvent.click(saveButton());
  await screen.findByText("Default model saved.");
  expect(api.productImages).toHaveBeenCalledWith("higgsfield", { action: "model", model: second.id });
  const validation = api.productImages.mock.calls.findIndex(([, body]) => body.action === "model");
  expect(api.productImages.mock.invocationCallOrder[validation]).toBeLessThan(api.upsert.mock.invocationCallOrder[0]);
  expect(api.upsert).toHaveBeenCalledWith({ key: settingKey, value: second.id }, { onConflict: "key" });
});

it("checks Atlas Cloud connectivity and stores a provider-prefixed model id", async () => {
  renderSetting();
  await chooseProvider("atlascloud");
  await screen.findByRole("option", { name: atlas.name });
  selectModel(atlas.id);
  fireEvent.click(saveButton());
  await screen.findByText("Default model saved.");
  expect(api.connection).not.toHaveBeenCalled();
  expect(api.productImages.mock.calls[0]).toEqual(["atlascloud", { action: "connection" }]);
  expect(api.productImages).toHaveBeenCalledWith("atlascloud", { action: "model", model: atlas.id });
  expect(api.upsert).toHaveBeenCalledWith({ key: settingKey, value: "atlascloud:" + atlas.id }, { onConflict: "key" });
});

it("allows saving a model with alternate roles for its required image slot", async () => {
  api.productImages.mockResolvedValueOnce({ connected: true });
  api.productImages.mockResolvedValueOnce(page(atlas));
  api.productImages.mockResolvedValueOnce({
    ...atlas,
    referenceRoles: [
      { role: "image", min: 1, max: 1, required: true },
      { role: "start_image", min: 1, max: 1, required: true },
    ],
  });
  renderSetting();
  await chooseProvider("atlascloud");
  await screen.findByRole("option", { name: atlas.name });
  selectModel(atlas.id);
  fireEvent.click(saveButton());
  expect(await screen.findByText("Default model saved.")).toBeVisible();
});

it("does not load Atlas models until connected", async () => {
  api.productImages.mockResolvedValueOnce({ connected: false });
  renderSetting();
  await chooseProvider("atlascloud");
  expect(await screen.findByRole("alert")).toHaveTextContent("Atlas Cloud is not connected");
  expect(api.productImages.mock.calls).toEqual([["atlascloud", { action: "connection" }]]);
  expect(saveButton()).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Retry checking connection" }));
  expect(await screen.findByRole("option", { name: atlas.name })).toBeInTheDocument();
});

it("keeps a stored Atlas default selected and supports explicit reset", async () => {
  api.readSetting.mockResolvedValue({ data: { value: "atlascloud:" + atlas.id }, error: null });
  renderSetting();
  await screen.findByRole("option", { name: atlas.name });
  expect(screen.getByLabelText("Image provider")).toHaveValue("atlascloud");
  expect(screen.getByLabelText("Product image model")).toHaveValue(atlas.id);
  expect(saveButton()).toBeDisabled();
  expect(api.upsert).not.toHaveBeenCalled();

  fireEvent.click(clearButton());
  await screen.findByText("Default model cleared.");
  expect(api.upsert).toHaveBeenCalledWith({ key: settingKey, value: "" }, { onConflict: "key" });
  expect(screen.getByLabelText("Image provider")).toHaveValue("");
});

it("reports a stale saved model and does not replace it during pagination", async () => {
  api.readSetting.mockResolvedValue({ data: { value: "retired" }, error: null });
  renderSetting();
  await screen.findByText("The saved model is no longer available for product galleries. Choose another model or clear the default.");
  expect(screen.getByText("retired")).toBeInTheDocument();
  await screen.findByRole("option", { name: "First model" });
  fireEvent.click(screen.getByRole("button", { name: "Load more models" }));
  await screen.findByRole("option", { name: second.name });
  expect(screen.getByLabelText("Product image model")).toHaveValue("");
  expect(saveButton()).toBeDisabled();
  expect(api.upsert).not.toHaveBeenCalled();
});

it("blocks saving on a failed page and retries that page without losing loaded models", async () => {
  renderSetting();
  await chooseProvider("higgsfield");
  await screen.findByRole("option", { name: "First model" });
  api.productImages.mockRejectedValueOnce(new Error("provider_unavailable"));
  fireEvent.click(screen.getByRole("button", { name: "Load more models" }));
  await screen.findByRole("alert");
  selectModel("first");
  expect(saveButton()).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Retry loading models" }));
  await screen.findByRole("option", { name: second.name });
  expect(screen.getByRole("option", { name: "First model" })).toBeInTheDocument();
  expect(api.productImages).toHaveBeenLastCalledWith("higgsfield", { action: "models", after: "page-2" });
  expect(api.upsert).not.toHaveBeenCalled();
});

it("blocks incompatible model details and preserves the prior default after a write failure", async () => {
  api.readSetting.mockResolvedValue({ data: { value: "atlascloud:" + atlas.id }, error: null });
  renderSetting();
  await screen.findByRole("option", { name: atlas.name });
  await waitFor(() => expect(api.productImages).toHaveBeenCalledWith("atlascloud", { action: "model", model: atlas.id }));
  await chooseProvider("higgsfield");
  await screen.findByRole("option", { name: "First model" });
  fireEvent.click(screen.getByRole("button", { name: "Load more models" }));
  await screen.findByRole("option", { name: second.name });
  selectModel(second.id);
  api.productImages.mockResolvedValueOnce({ ...second, unsupportedReference: true });

  fireEvent.click(saveButton());
  await screen.findByText("This model is unavailable or incompatible with product galleries.");
  expect(api.upsert).not.toHaveBeenCalled();

  api.upsert.mockResolvedValueOnce({ error: new Error("denied") });
  fireEvent.click(saveButton());
  await screen.findByText("The default could not be updated. Try again.");
  expect(screen.getByText(atlas.id)).toBeInTheDocument();
  expect(clearButton()).toBeEnabled();
});

it("can clear a saved Higgsfield default while disconnected, with Arabic controls", async () => {
  api.lang = "ar";
  api.readSetting.mockResolvedValue({ data: { value: second.id }, error: null });
  api.connection.mockResolvedValue({ connected: false });
  renderSetting();
  await screen.findByText("اربط Higgsfield أعلاه لعرض نماذج الصور.");
  expect(screen.getByRole("region", { name: "النموذج الافتراضي لمعرض صور المنتج" })).toBeInTheDocument();
  expect(screen.getByLabelText("نموذج صور المنتج")).toBeDisabled();
  expect(api.productImages).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "امسح النموذج الافتراضي" }));
  await screen.findByText("تم مسح النموذج الافتراضي.");
  expect(api.upsert).toHaveBeenCalledWith({ key: settingKey, value: "" }, { onConflict: "key" });
});

it("fails closed on a settings read error and lets the admin retry", async () => {
  api.readSetting.mockResolvedValueOnce({ data: null, error: new Error("read denied") });
  renderSetting();
  await screen.findByText("The saved default could not be loaded.");
  expect(screen.queryByLabelText("Image provider")).not.toBeInTheDocument();
  expect(api.upsert).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Retry loading default" }));
  await screen.findByText("No default model set.");
  expect(saveButton()).toBeDisabled();
});

it("does not save a Higgsfield model verified against a connection that was replaced", async () => {
  const cache = renderSetting();
  await chooseProvider("higgsfield");
  await screen.findByRole("option", { name: "First model" });
  fireEvent.click(screen.getByRole("button", { name: "Load more models" }));
  await screen.findByRole("option", { name: second.name });
  selectModel(second.id);

  let finishValidation: (model: Model) => void;
  api.productImages.mockReturnValueOnce(new Promise<Model>((resolve) => { finishValidation = resolve; }));
  fireEvent.click(saveButton());
  await waitFor(() => expect(api.productImages).toHaveBeenCalledWith("higgsfield", { action: "model", model: second.id }));
  act(() => { cache.setQueryData(connectionKey, { connected: true, connectionId: "new-connection" }); });
  finishValidation(second);

  await screen.findByText("The model could not be verified. Check the provider and try again.");
  expect(api.upsert).not.toHaveBeenCalled();
});
