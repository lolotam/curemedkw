import { deepStrictEqual as assertEquals, equal as assertEqual, ok as assert } from "node:assert/strict";
import {
  catalogRetry,
  catalogToolNames,
  exploreGetArguments,
  exploreItems,
  exploreNextToken,
  findCatalogModel,
  modelsExploreListArgs,
  normalizeExplorePage,
  sameJson,
} from "./catalog-discovery.ts";

type Row = Record<string, unknown>;

function objectSchema(properties: Row, required: string[] = [], extra: Row = {}): Row {
  return {
    type: "object",
    properties,
    additionalProperties: false,
    ...(required.length ? { required } : {}),
    ...extra,
  };
}

Deno.test("sameJson compares parsed JSON structurally, ignoring key order", () => {
  assert(sameJson({ a: 1, b: { c: [1, "x", null] } }, { b: { c: [1, "x", null] }, a: 1 }));
  assert(sameJson([], []));
  assert(!sameJson([1, 2], [2, 1]));
  assert(!sameJson({ a: 1 }, { a: 1, b: undefined }));
  assert(!sameJson({ a: "1" }, { a: 1 }));
  assert(!sameJson(null, {}));
  assert(!sameJson([], {}));
  assert(!sameJson({ a: { b: 1 } }, { a: { b: 2 } }));
});

Deno.test("models_explore list fallback uses the exact read-only catalog arguments", () => {
  assertEquals(modelsExploreListArgs, { action: "list", type: "image", limit: 100 });
  assert(Object.isFrozen(modelsExploreListArgs));
  assert(catalogToolNames.models_list.includes("models_explore"));
});

Deno.test("catalog retry accepts every allowlisted alias with a compatible advertised schema", () => {
  for (const alias of ["models.list", "list_models"]) {
    const schemas = new Map<string, unknown>([[alias, objectSchema({
      type: { const: "image" },
      limit: { type: "integer", minimum: 1, maximum: 20 },
      after: { type: "string" },
      context: { type: "string", maxLength: 200 },
    }, ["type", "limit", "context"])]]);
    const retry = catalogRetry("models_list", { type: "image", limit: 40, after: "page-2" }, schemas);
    assertEquals(retry, {
      request: {
        name: alias,
        arguments: {
          type: "image",
          limit: 20,
          after: "page-2",
          context: "Browse available image models",
        },
      },
    });
  }

  for (const alias of ["models.get", "get_model"]) {
    const schemas = new Map<string, unknown>([[alias, objectSchema({
      id: { type: "string", minLength: 1 },
      context: { type: "string" },
    }, ["id", "context"])]]);
    const retry = catalogRetry("models_get", { model_id: "mock_image" }, schemas);
    assertEquals(retry, {
      request: {
        name: alias,
        arguments: { id: "mock_image", context: "Browse available image models" },
      },
    });
  }

  const palettes = new Map<string, unknown>([["models_explore", objectSchema({
    action: { type: "string", enum: ["list", "get"] },
    output_type: { type: "string", enum: ["image"] },
    page_size: { type: "integer", minimum: 1, maximum: 50 },
    cursor: { type: "string" },
  }, ["action", "output_type", "page_size"])]]);
  assertEquals(catalogRetry("models_list", { type: "image", limit: 40, after: "p2" }, palettes), {
    request: {
      name: "models_explore",
      arguments: { action: "list", output_type: "image", page_size: 40, cursor: "p2" },
    },
  });
});

Deno.test("catalog retry clamps limits to advertised bounds and requires pagination support", () => {
  const attempt = (properties: Row, required: string[] = ["type", "limit"], original: Row = { type: "image", limit: 40 }) =>
    catalogRetry("models_list", original, new Map([["models.list", objectSchema(properties, required)]]));

  assertEquals(attempt({
    type: { type: "string", enum: ["image"] },
    limit: { type: "integer", minimum: 1, maximum: 25 },
  }), { request: { name: "models.list", arguments: { type: "image", limit: 25 } } });

  assertEquals(attempt({
    type: { type: "string", enum: ["image"] },
    limit: { type: "integer", minimum: 50, maximum: 100 },
  }), { request: { name: "models.list", arguments: { type: "image", limit: 50 } } });

  assertEquals(attempt({
    type: { type: "string", enum: ["image"] },
    page_size: { type: "number", exclusiveMaximum: 10 },
  }, ["type", "page_size"]), { request: { name: "models.list", arguments: { type: "image", page_size: 9 } } });

  assertEquals(attempt({
    type: { type: "string", enum: ["image"] },
    limit: { type: "integer", minimum: 1, maximum: 100 },
  }, ["type", "limit"], { type: "image", limit: 40, after: "page-2" }), { reason: "incompatible_input_schema" });

  assertEquals(attempt({
    type: { type: "string", enum: ["video"] },
    limit: { type: "integer", minimum: 1, maximum: 100 },
  }), { reason: "incompatible_input_schema" });

  assertEquals(attempt({
    type: { type: "string", enum: ["image"] },
    limit: { type: "integer", minimum: 1, maximum: 100 },
  }, ["type", "limit", "project_id"]), { reason: "incompatible_input_schema" });
});

Deno.test("catalog retry skips identical and already attempted requests and reports absence", () => {
  const schema = objectSchema({
    type: { type: "string", enum: ["image"] },
    limit: { type: "integer", minimum: 1, maximum: 100 },
  }, ["type", "limit"]);

  assertEquals(catalogRetry("models_list", { type: "image", limit: 40 }, new Map([["models_list", schema]])), {
    reason: "unchanged_arguments",
  });

  assertEquals(catalogRetry("models_list", { type: "image", limit: 40 }, new Map([["models.list", schema]]), [
    { name: "models.list", arguments: { type: "image", limit: 40 } },
  ]), { reason: "unchanged_arguments" });

  assertEquals(catalogRetry("models_get", { model_id: "mock_image" }, new Map([["get_model", objectSchema({
    id: { type: "string" },
  }, ["id"])]]), [
    { name: "get_model", arguments: { id: "mock_image" } },
  ]), { reason: "unchanged_arguments" });

  assertEquals(catalogRetry("models_list", { type: "image", limit: 40 }, new Map([
    ["models.list", schema],
    ["list_models", schema],
  ]), [
    { name: "models.list", arguments: { type: "image", limit: 40 } },
  ]), { request: { name: "list_models", arguments: { type: "image", limit: 40 } } });

  assertEquals(catalogRetry("models_list", { type: "image", limit: 40 }, new Map([
    ["generate_image", schema],
  ])), { reason: "tool_absent" });

  assertEquals(catalogRetry("models_get", { model_id: "mock_image" }, new Map()), { reason: "tool_absent" });
});

Deno.test("catalog retry rejects malformed or unsupported advertised input schemas", () => {
  const cases: unknown[] = [
    null,
    { type: "string" },
    { type: "object" },
    objectSchema({ type: { type: "string" }, limit: { type: "integer" } }, ["type", "limit"], { additionalProperties: "false" }),
    objectSchema({ type: { type: "string" }, limit: { type: "integer" } }, ["missing"]),
    objectSchema({ type: { type: "string" }, limit: { type: "integer" } }, ["type", "type"]),
    objectSchema({ type: { type: "string", pattern: "^image$" }, limit: { type: "integer" } }, ["type", "limit"]),
    objectSchema({ type: { type: "string" }, limit: { type: "integer", multipleOf: 5 } }, ["type", "limit"]),
    objectSchema({ type: { anyOf: [{ type: "string" }, { type: "number" }, { type: "null" }] }, limit: { type: "integer" } }, ["type", "limit"]),
    objectSchema({ type: { type: ["string", "integer"] }, limit: { type: "integer" } }, ["type", "limit"]),
    objectSchema({ type: { type: "string" }, limit: { type: "integer" } }, ["type", "limit"], { $schema: "https://example.test/schema" }),
    objectSchema({ type: { type: "string", enum: "image" }, limit: { type: "integer" } }, ["type", "limit"]),
  ];
  for (const schema of cases) {
    assertEquals(catalogRetry("models_list", { type: "image", limit: 40 }, new Map([["models.list", schema]])), {
      reason: "incompatible_input_schema",
    });
  }

  const nullable = objectSchema({
    type: { anyOf: [{ type: "string", const: "image" }, { type: "null" }] },
    limit: { type: ["integer", "null"], minimum: 1, maximum: 100 },
  }, ["type", "limit"]);
  assertEquals(catalogRetry("models_list", { type: "image", limit: 40 }, new Map([["models.list", nullable]])), {
    request: { name: "models.list", arguments: { type: "image", limit: 40 } },
  });
});

Deno.test("models_explore helpers normalize pages, bound cursors and match exact descriptors", () => {
  const first = { id: "first", output_type: "image" };
  assertEquals(exploreItems({ items: [first] }), [first]);
  assertEqual(exploreItems({}), undefined);
  assertEquals(normalizeExplorePage({ items: [first], next_page_token: "page-2" }), {
    items: [first],
    next_page_token: "page-2",
  });
  assertEquals(normalizeExplorePage({ items: [first], next_page_token: "page-2" }, "page-2"), { items: [first] });
  assertEquals(normalizeExplorePage({ nextCursor: "page-2", items: [] }), { items: [], next_page_token: "page-2" });
  assertEquals(exploreNextToken({ next_cursor: "page-3" }), "page-3");
  assertEquals(exploreNextToken({ next_page_token: "page-2", has_more: false }), null);
  assertEquals(exploreNextToken({ next_page_token: "page-2", has_more: true }), "page-2");
  assertEquals(exploreNextToken({ next_page_token: "x".repeat(2001) }), null);
  assertEquals(exploreNextToken({ next_page_token: 123 }), null);
  assertEquals(exploreNextToken({ next_page_token: "  " }), null);
  assertEquals(exploreNextToken({ next_page_token: "same" }, "same"), null);

  assertEquals(findCatalogModel([first, { id: "second" }], "second"), { status: "found", item: { id: "second" } });
  assertEquals(findCatalogModel([first], "missing"), { status: "missing" });
  assertEquals(findCatalogModel([{ id: "same", name: "A" }, { id: "same", name: "B" }], "same"), { status: "conflict" });
  assertEquals(findCatalogModel([{ id: "same", name: "A" }, { id: "same", name: "A" }], "same"), {
    status: "found",
    item: { id: "same", name: "A" },
  });
});

Deno.test("models_explore get action is only constructed from an explicitly supporting schema", () => {
  const schema = objectSchema({
    action: { type: "string", enum: ["list", "get"] },
    type: { type: "string", enum: ["image", "video"] },
    model_id: { type: "string", minLength: 1 },
    context: { type: "string" },
  }, ["action", "model_id", "context"]);
  assertEquals(exploreGetArguments(schema, "mock_image"), {
    action: "get",
    type: "image",
    model_id: "mock_image",
    context: "Browse available image models",
  });

  assertEquals(exploreGetArguments(objectSchema({
    action: { type: "string", const: "get" },
    id: { type: "string" },
  }, ["action", "id"]), "mock_image"), { action: "get", id: "mock_image" });

  assertEquals(exploreGetArguments(objectSchema({
    action: { type: "string" },
    model_id: { type: "string" },
  }, ["action", "model_id"]), "mock_image"), undefined);
  assertEquals(exploreGetArguments(objectSchema({
    action: { type: "string", enum: ["list"] },
    model_id: { type: "string" },
  }, ["action", "model_id"]), "mock_image"), undefined);
  assertEquals(exploreGetArguments(objectSchema({
    action: { type: "string", enum: ["list", "get"] },
    model_id: { type: "string" },
  }, ["action", "model_id", "context"]), "mock_image"), undefined);
  assertEquals(exploreGetArguments(schema, ""), undefined);
  assertEquals(exploreGetArguments(schema, 123 as unknown as string), undefined);
  assertEquals(exploreGetArguments({ type: "object", properties: { action: { type: "string", enum: ["get"] } } }, "m1"), undefined);
});
