// deno-lint-ignore no-import-prefix
import { assert, assertEquals } from "jsr:@std/assert@1";
// deno-lint-ignore no-import-prefix
import { createClient } from "npm:@supabase/supabase-js@2";
import { createHandler } from "./handler.ts";

type Row = Record<string, unknown>;
const product = "10000000-0000-4000-8000-000000000001";
const quoteId = "10000000-0000-4000-8000-000000000002";
const main = "https://catalog.example/products/main.png";
const gallery = "https://catalog.example/products/gallery.jpg";
const output = "https://cdn.atlascloud.ai/generated/photo.png?signature=mock";
const edit = "openai/gpt-image-2/edit";
const text = "openai/gpt-image-2/text-to-image";
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
const json = (data: unknown, status = 200) => Response.json(data, { status });

function fixture() {
  const tables = new Map<string, Row[]>([
    ["products", [{ id: product, main_image: main, gallery: [gallery, "https://untrusted.example/saved.png"] }]],
    ["product_atlas_quotes", []],
    ["product_atlas_jobs", []],
  ]);
  const options = { key: "mock-key", output, ambiguous: false, image: png };
  const submissions: Row[] = [];
  const polls: string[] = [];
  let receiptWrites = 0;
  const faults: {
    prediction?: () => Response;
    beforeReceipt?: (index: number) => Promise<void>;
    receiptWrite?: (row: Row, patch: Row) => Response | undefined;
  } = {};
  const dbFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const headers = new Headers(init?.headers);
    const token = headers.get("Authorization");
    if (url.pathname === "/auth/v1/user") {
      if (token === "Bearer admin-one" || token === "Bearer admin-two" || token === "Bearer customer") {
        return json({ id: token.slice(7) });
      }
      return json({}, 401);
    }
    const body: Row = request.body ? await request.json() : {};
    const rows = tables.get(url.pathname.split("/").at(-1)!);
    if (url.pathname.endsWith("/user_roles")) {
      return json(url.searchParams.get("user_id")?.startsWith("eq.admin-") ? [{ role: "admin" }] : []);
    }
    if (url.pathname.endsWith("/rpc/reserve_product_atlas_job")) {
      const quote = tables.get("product_atlas_quotes")!.find((row) =>
        row.id === body.quote_id && row.owner_id === body.actor_id && String(row.expires_at) > new Date().toISOString());
      const jobs = tables.get("product_atlas_jobs")!;
      if (!quote || jobs.some((job) => job.id === quote.id)) return json([]);
      const job = { id: quote.id, owner_id: quote.owner_id, product_id: quote.product_id,
        status: "submitting", created_at: new Date().toISOString(), outputs: [] };
      jobs.push(job);
      return json([job]);
    }
    if (!rows) throw new Error("Unexpected database request: " + url.pathname);
    if (init?.method === "POST") {
      // The first inserted quote keeps the shared constant ID; batch tests need distinct rows.
      const row = { id: rows.length === 0 ? quoteId : crypto.randomUUID(), ...body };
      rows.push(row);
      return json(row, 201);
    }
    const matched = rows.filter((row) => [...url.searchParams].every(([key, filter]) => {
      if (filter.startsWith("eq.")) return String(row[key]) === filter.slice(3);
      if (filter.startsWith("gt.")) return String(row[key]) > filter.slice(3);
      return true;
    }));
    if (init?.method === "PATCH") {
      if (url.searchParams.get("status") === "eq.submitting") {
        receiptWrites++;
        if (matched[0]) {
          const failure = faults.receiptWrite?.(matched[0], body);
          if (failure) return failure;
        }
      }
      for (const row of matched) Object.assign(row, body);
    }
    return json(headers.get("Accept")?.includes("vnd.pgrst.object") ? matched[0] ?? null : matched);
  };

  const providerFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    assertEquals(init?.redirect, "error");
    if (url.hostname === "cdn.atlascloud.ai") {
      assertEquals(init?.headers, undefined);
      return new Response(options.image, { headers: { "Content-Type": "image/png" } });
    }
    assertEquals(url.origin, "https://api.atlascloud.ai");
    assertEquals(new Headers(init?.headers).get("Authorization"), "Bearer mock-key");
    if (url.pathname === "/api/v1/model/generateImage") {
      submissions.push(await request.json());
      await faults.beforeReceipt?.(submissions.length - 1);
      if (options.ambiguous) throw new Error("Connection lost after submission");
      return json({ data: { id: "mock-prediction", urls: { get: "https://ignored.example" } } });
    }
    assertEquals(url.pathname, "/api/v1/model/prediction/mock-prediction");
    polls.push(url.pathname);
    return faults.prediction?.() ??
      json({ data: { id: "mock-prediction", status: "completed", outputs: [options.output] } });
  };

  const client = createClient("https://db.example", "mock-service", {
    global: { fetch: dbFetch }, auth: { persistSession: false, autoRefreshToken: false },
  });
  const handler = createHandler(client, () => ({
    key: options.key, referenceHosts: ["catalog.example"], outputHosts: ["cdn.atlascloud.ai"],
  }), providerFetch);
  const send = (action: string, params: Row = {}, token = "admin-one", origin = "https://curemedkw.com") =>
    handler(new Request("https://app.example", {
      method: "POST", headers: { Authorization: "Bearer " + token, Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...params }),
    }));
  const call = async (...args: Parameters<typeof send>) => (await send(...args)).json();
  return { call, send, options, tables, submissions, polls, faults, get receiptWrites() { return receiptWrites; } };
}

const editQuote = { model: edit, prompt: " Product on white ", productId: product, references: [gallery, main],
  role: "image", settings: { size: "1536x1024", quality: "high" } };
const textQuote = { model: text, prompt: "Product concept", productId: product, settings: {} };

Deno.test("Atlas edit quote, confirmation, concurrent replay, polling and binary download", async () => {
  const t = fixture();
  const quote = await t.call("quote", editQuote);
  assertEquals(quote.id, quoteId);
  assertEquals(quote.credits, null);
  assert(Date.parse(quote.expiresAt) > Date.now());
  assertEquals(t.submissions.length, 0);
  assertEquals((await t.call("generate", { id: quoteId })).error, "quote_changed");
  assertEquals((await t.call("generate", { id: quoteId, credits: 0 })).error, "quote_changed");

  await Promise.all([t.call("generate", { id: quoteId, credits: null }), t.call("generate", { id: quoteId, credits: null })]);
  assertEquals(t.submissions, [{
    model: edit, prompt: "Product on white", size: "1536x1024", quality: "high", output_format: "png",
    images: [gallery, main], enable_sync_mode: false, enable_base64_output: false,
  }]);
  assertEquals(t.tables.get("product_atlas_jobs")?.[0].product_id, product);
  assertEquals((await t.call("job", { id: quoteId }, "admin-two")).error, "job_not_found");
  assertEquals(await t.call("job", { id: quoteId }), { id: quoteId, status: "succeeded", outputs: [output] });
  assertEquals((await t.call("download", { id: quoteId, index: 0 }, "admin-two")).error, "invalid_output");
  assertEquals((await t.call("download", { id: quoteId, index: -1 })).error, "invalid_output");
  const binary = await t.send("download", { id: quoteId, index: 0 });
  assertEquals(binary.headers.get("X-Image-Type"), "image/png");
  assertEquals(new Uint8Array(await binary.arrayBuffer()), png);
  t.options.image = new Uint8Array([1, 2, 3]);
  assertEquals((await t.call("download", { id: quoteId, index: 0 })).error, "invalid_output");
});

Deno.test("Atlas permits explicit text-to-image, rejects unsupported settings and requires admin authentication", async () => {
  const t = fixture();
  assertEquals((await t.send("connection", {}, "customer")).status, 403);
  assertEquals((await t.send("connection", {}, "admin-one", "https://untrusted.example")).status, 403);
  t.options.key = "";
  assertEquals(await t.call("connection"), { connected: false });
  assertEquals((await t.call("models")).error, "not_connected");
  t.options.key = "mock-key";
  assertEquals((await t.call("models")).items.map((item: Row) => item.id), [edit, text]);
  assertEquals((await t.call("model", { model: edit })).referenceRoles, [{ role: "image", required: true, min: 1, max: 10 }]);
  assertEquals((await t.call("model", { model: "chat-model" })).error, "invalid_model");
  assertEquals((await t.call("quote", { ...textQuote, references: [main], role: "image" })).error, "invalid_reference");
  assertEquals((await t.call("quote", { ...textQuote, settings: { n: 2 } })).error, "invalid_settings");
  assertEquals((await t.call("quote", { ...textQuote, settings: { quality: "auto" } })).error, "invalid_settings");
  assertEquals((await t.call("quote", { ...textQuote, productId: undefined })).error, "invalid_request");
  assertEquals((await t.call("quote", textQuote)).credits, null);
  await t.call("generate", { id: quoteId, credits: null });
  assertEquals(t.submissions, [{
    model: text, prompt: textQuote.prompt, size: "1024x1024", quality: "medium", output_format: "png",
    enable_sync_mode: false, enable_base64_output: false,
  }]);
});

Deno.test("Atlas rejects unauthorized, duplicate, unsafe and stale product references", async () => {
  const t = fixture();
  for (const references of [
    [], [main, main], ["https://untrusted.example/saved.png"], ["http://catalog.example/products/main.png"],
    [main + "?token=private"], ["https://catalog.example/products/other.png"], Array(11).fill(main),
  ]) {
    assertEquals((await t.call("quote", { ...editQuote, references })).error, "invalid_reference");
  }
  assertEquals((await t.call("quote", { ...editQuote, role: "start_image" })).error, "invalid_reference");
  assertEquals((await t.call("quote", editQuote)).credits, null);
  assertEquals((await t.call("generate", { id: quoteId, credits: null }, "admin-two")).error, "quote_expired");
  t.tables.get("products")![0].gallery = [];
  assertEquals((await t.call("generate", { id: quoteId, credits: null })).error, "invalid_reference");
  assertEquals(t.submissions.length, 0);
});

Deno.test("Atlas rejects unsafe provider output and never resubmits an ambiguous paid request", async () => {
  const bad = fixture();
  bad.options.output = "https://cdn.atlascloud.ai.untrusted.example/photo.png";
  await bad.call("quote", textQuote);
  await bad.call("generate", { id: quoteId, credits: null });
  assertEquals(await bad.call("job", { id: quoteId }), { id: quoteId, status: "failed", outputs: [] });

  const ambiguous = fixture();
  ambiguous.options.ambiguous = true;
  await ambiguous.call("quote", textQuote);
  const job = { id: quoteId, status: "unknown", outputs: [] };
  assertEquals(await ambiguous.call("generate", { id: quoteId, credits: null }), job);
  assertEquals(await ambiguous.call("generate", { id: quoteId, credits: null }), job);
  assertEquals(await ambiguous.call("job", { id: quoteId }), job);
  assertEquals(ambiguous.submissions.length, 1);
});

Deno.test("Atlas persists explicit terminal failures and accepts successful status aliases", async () => {
  for (const [status, outputs, expected] of [
    ["error", [output], "failed"],
    ["completed", [], "failed"],
    ["succeeded", undefined, "failed"],
    ["success", [null], "failed"],
    ["succeeded", [output], "succeeded"],
    ["success", [output], "succeeded"],
  ] as const) {
    const t = fixture();
    await t.call("quote", textQuote);
    await t.call("generate", { id: quoteId, credits: null });
    t.faults.prediction = () => json({ data: { id: "mock-prediction", status, outputs } });
    const job = { id: quoteId, status: expected, outputs: expected === "succeeded" ? [output] : [] };
    assertEquals(await t.call("job", { id: quoteId }), job);
    assertEquals(await t.call("job", { id: quoteId }), job);
    assertEquals(t.polls.length, 1);
  }
});

Deno.test("Atlas leaves malformed or ambiguous poll responses recoverable", async () => {
  const t = fixture();
  await t.call("quote", textQuote);
  await t.call("generate", { id: quoteId, credits: null });
  for (const response of [
    () => new Response("invalid JSON"),
    () => json({ data: { id: "different-prediction", status: "error" } }),
    () => json({ error: "upstream timeout" }, 503),
  ]) {
    t.faults.prediction = response;
    assertEquals((await t.send("job", { id: quoteId })).status, 502);
    assertEquals(t.tables.get("product_atlas_jobs")?.[0].status, "running");
  }
  t.faults.prediction = () => json({ data: { id: "mock-prediction", status: "unrecognized" } });
  assertEquals((await t.call("job", { id: quoteId })).status, "running");
  t.faults.prediction = undefined;
  assertEquals((await t.call("job", { id: quoteId })).status, "succeeded");
});

Deno.test("Atlas retries transient receipt failures with a bounded number of writes and one submission", async () => {
  for (const failedWrites of [2, 3]) {
    const t = fixture();
    t.faults.receiptWrite = () => t.receiptWrites <= failedWrites ? json({ message: "DB unavailable" }, 503) : undefined;
    await t.call("quote", textQuote);
    const result = await t.send("generate", { id: quoteId, credits: null });
    const recovered = failedWrites === 2;
    assertEquals(result.status, recovered ? 200 : 502);
    assertEquals((await t.call("generate", { id: quoteId, credits: null })).status, recovered ? "running" : "submitting");
    assertEquals(t.receiptWrites, 3);
    assertEquals(t.submissions.length, 1);
  }
});

Deno.test("Atlas reads back a committed receipt after response loss and preserves newer job state", async () => {
  for (const newerStatus of ["running", "succeeded"]) {
    const t = fixture();
    const outputs = newerStatus === "succeeded" ? [output] : [];
    t.faults.receiptWrite = (row, patch) => {
      Object.assign(row, patch, { status: newerStatus, outputs });
      return json({ message: "Response lost" }, 503);
    };
    await t.call("quote", textQuote);
    assertEquals(await t.call("generate", { id: quoteId, credits: null }), { id: quoteId, status: newerStatus, outputs });
    assertEquals(t.receiptWrites, 1);
    assertEquals(t.submissions.length, 1);
  }
});

Deno.test("Atlas batch validates the envelope, submits every item independently and replays safely", async () => {
  const t = fixture();
  const first = await t.call("quote", textQuote);
  const second = await t.call("quote", { ...textQuote, prompt: "Second concept" });
  const items = [
    { id: first.id, credits: null },
    { id: second.id, credits: null },
  ];
  const paid = () => t.submissions.length;
  const jobs = () => t.tables.get("product_atlas_jobs")?.length ?? 0;
  assertEquals(paid(), 0);

  for (const envelope of [
    { items: [] },
    { items: [items] },
    { items: [items[0], items[1], items[0]] },
    { items: [{ id: first.id, credits: 0 }, items[1]] },
    { items: [{ id: first.id }, items[1]] },
    { items: [{ id: first.id, credits: null, extra: 1 }, items[1]] },
    { items: [{ id: first.id, credits: null }, { id: "not-a-uuid", credits: null }] },
    { items: items[0] },
    { items: items, id: first.id },
  ]) {
    assertEquals(await t.call("generate_batch", envelope as Row), { error: "invalid_request" });
  }
  assertEquals(jobs(), 0);
  assertEquals(paid(), 0);

  // The legacy action must never carry batch fields.
  assertEquals(await t.call("generate", { id: first.id, credits: null, items }), { error: "invalid_request" });
  assertEquals(jobs(), 0);
  assertEquals(paid(), 0);

  // Uppercase IDs normalize to the stored quote ID, and results keep the request order.
  const reply = await t.call("generate_batch", { items: [items[0], { id: String(items[1].id).toUpperCase(), credits: null }] });
  assertEquals(reply, { results: [
    { id: first.id, outcome: "job", job: { id: first.id, status: "running", outputs: [] } },
    { id: second.id, outcome: "job", job: { id: second.id, status: "running", outputs: [] } },
  ] });
  assertEquals(jobs(), 2);
  assertEquals(paid(), 2);

  // A completed replay recovers both jobs without resubmitting either reserved quote.
  const replay = await t.call("generate_batch", { items });
  assertEquals(replay.results.every((result: Row) => result.outcome === "job"), true);
  assertEquals(paid(), 2);

  // A definite pre-reservation refusal maps per item only.
  const single = await t.call("quote", { ...textQuote, prompt: "Third concept" });
  const expired = await t.call("quote", { ...textQuote, prompt: "Fourth concept" });
  t.tables.get("product_atlas_quotes")!.at(-1)!.expires_at = new Date(Date.now() - 1000).toISOString();
  assertEquals(await t.call("generate_batch", { items: [{ id: single.id, credits: null }, { id: expired.id, credits: null }] }), {
    results: [
      { id: single.id, outcome: "job", job: { id: single.id, status: "running", outputs: [] } },
      { id: expired.id, outcome: "refused", code: "quote_expired" },
    ],
  });
  assertEquals(paid(), 3);
});

Deno.test("Atlas starts eight paid calls before any finishes, rejects nine and recovers in-flight replays", async () => {
  const t = fixture();
  const items = [];
  for (let i = 0; i < 8; i++) {
    const quote = await t.call("quote", textQuote);
    items.push({ id: quote.id, credits: null });
  }
  const denied = await t.send("generate_batch", { items: [...items, { id: crypto.randomUUID(), credits: null }] });
  assertEquals(denied.status, 400);
  assertEquals(await denied.json(), { error: "invalid_request" });
  assertEquals((await t.send("generate_batch", { items }, "customer")).status, 403);
  assertEquals(t.tables.get("product_atlas_jobs")!.length, 0);
  assertEquals(t.submissions.length, 0);

  const gates = items.map(() => Promise.withResolvers<void>());
  const started = Promise.withResolvers<void>();
  t.faults.beforeReceipt = (index) => {
    if (index === 7) started.resolve();
    return gates[index].promise;
  };
  const sending = t.call("generate_batch", { items });
  await started.promise;
  const replay = await t.call("generate_batch", { items });
  assertEquals(replay.results, items.map(({ id }) => ({
    id, outcome: "job", job: { id, status: "submitting", outputs: [] },
  })));
  for (const gate of gates.reverse()) gate.resolve();
  assertEquals((await sending).results, items.map(({ id }) => ({
    id, outcome: "job", job: { id, status: "running", outputs: [] },
  })));
  assertEquals(t.submissions.length, 8);
});

Deno.test("Atlas batch recovers a public job after receipt loss without resubmitting", async () => {
  const t = fixture();
  const { id } = await t.call("quote", textQuote);
  t.faults.receiptWrite = () => json({}, 503);
  const items = [{ id, credits: null }];
  const expected = { results: [{ id, outcome: "job", job: { id, status: "submitting", outputs: [] } }] };
  assertEquals(await t.call("generate_batch", { items }), expected);
  assertEquals(await t.call("generate_batch", { items }), expected);
  assertEquals(t.submissions.length, 1);
});
