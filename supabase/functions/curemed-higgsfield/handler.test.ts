import { assert, assertEquals, assertRejects, assertThrows } from "jsr:@std/assert@1";
import { createHandler } from "./handler.ts";
import { type Connection, referenceHosts, vault } from "./provider.ts";
import { modelSpec, validatedSettings } from "./schema.ts";

type Row = Record<string, unknown>;
const product = "00000000-0000-4000-8000-000000000001";
const remoteJob = "00000000-0000-4000-8000-000000000002";
const secondRemoteJob = "00000000-0000-4000-8000-000000000003";
const reference = "https://catalog.example/products/photo.png";
// The fake provider imports each reference URL and answers with a stable media ID per URL.
const importedMediaIds = new Map<string, string>();
function imported(url: string) {
  if (!importedMediaIds.has(url)) {
    importedMediaIds.set(url, `00000000-0000-4000-8000-${String(importedMediaIds.size + 1).padStart(12, "0")}`);
  }
  return importedMediaIds.get(url)!;
}
const output = "https://cdn.example/results/image.png";
const secondOutput = "https://cdn.example/results/second.png";
const callback = "https://curemed.example/admin/models";
const appOrigin = "https://curemedkw.com";
const clerkIssuer = "https://higgsfield.ai/_clerk";
const clerkMetadata = {
  issuer: clerkIssuer,
  authorization_endpoint: clerkIssuer + "/oauth/authorize",
  token_endpoint: clerkIssuer + "/oauth/token",
  registration_endpoint: clerkIssuer + "/oauth/register",
};

const mockClient = "test-credential";
const mockRefresh = "test-refresh";
const diagnosticSecret = "https://sensitive.example/test-code?token=test-access";

class FakeTable {
  private operation = "select";
  private filters: ((row: Row) => boolean)[] = [];
  private values: Row = {};
  private returning = false;

  constructor(
    private rows: Row[],
    private beforeUpdate: (values: Row) => boolean,
    private failureStatus?: number,
  ) {}
  select() { this.returning = true; return this; }
  delete() { this.operation = "delete"; return this; }
  insert(values: Row) { this.operation = "insert"; this.values = values; return this; }
  update(values: Row) { this.operation = "update"; this.values = values; return this; }
  eq(key: string, value: unknown) { this.filters.push((row) => row[key] === value); return this; }
  gt(key: string, value: string) { this.filters.push((row) => row[key] != null && String(row[key]) > value); return this; }
  lt(key: string, value: string) { this.filters.push((row) => row[key] != null && String(row[key]) < value); return this; }
  or(expression: string) {
    const alternatives = expression.split(",").map((clause) => {
      const first = clause.indexOf(".");
      const second = clause.indexOf(".", first + 1);
      const key = clause.slice(0, first);
      const operation = clause.slice(first + 1, second);
      const value = clause.slice(second + 1);
      if (operation === "is" && value === "null") return (row: Row) => row[key] === null;
      if (operation === "lt") return (row: Row) => row[key] != null && String(row[key]) < value;
      throw new Error("Unsupported test filter: " + clause);
    });
    this.filters.push((row) => alternatives.some((test) => test(row)));
    return this;
  }
  then(resolve: (result: { data: Row[] | null; error: Error | null }) => void) { resolve(this.run()); }
  maybeSingle() {
    if (this.failureStatus !== undefined) {
      return Promise.resolve({ data: null, error: new Error(diagnosticSecret), status: this.failureStatus });
    }
    const result = this.run();
    return Promise.resolve({ data: result.data?.[0] ?? null, error: result.error, status: result.error ? 503 : 200 });
  }
  single() { return this.maybeSingle(); }

  private run() {
    const matches = this.rows.filter((row) => this.filters.every((filter) => filter(row)));
    if (this.operation === "insert") {
      const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), outputs: [], provider_ids: [], ...this.values };
      this.rows.push(row);
      return { data: this.returning ? [row] : null, error: null };
    }
    if (this.operation === "delete") {
      for (const row of matches) this.rows.splice(this.rows.indexOf(row), 1);
    }
    if (this.operation === "update") {
      if (!this.beforeUpdate(this.values)) return { data: null, error: new Error("Transient test database failure") };
      matches.forEach((row) => Object.assign(row, this.values));
    }
    return { data: this.returning ? matches.map((row) => ({ ...row })) : null, error: null };
  }
}

const sampleModel = {
  id: "mock_image", name: "Mock Image", output_type: "image",
  aspect_ratios: ["1:1", "4:5"],
  parameters: [
    { name: "quality", type: "number", min: 1, max: 8, default: 3 },
    { name: "colors", type: "string_array", item_format: "hex_color", max: 2 },
    { name: "layers", type: "object_array" },
    { name: "seed", type: "number", nullable: true, required: "optional", default: null },
    { name: "filter", type: "string", required: "optional", default: null },
  ],
  medias: [{ type: "image", roles: ["image"] }],
};

const folderParameter = { name: "folder_id", type: "string", required: "optional", nullable: true, default: null };
const styleParameter = {
  name: "style_id", type: "string", required: "optional", format: "regex",
  pattern: "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$",
};
const boundingBoxes = { name: "bounding_boxes", type: "object_array", max: 2, default: [] };

function fixture(configuredHosts = ["catalog.example"], mainImage = reference, callbackUrl = callback, gallery: string[] = []) {
  const tables = new Map<string, Row[]>([["products", [{ id: product, main_image: mainImage, gallery }]]]);
  const rows = (name: string) => {
    if (!tables.has(name)) tables.set(name, name === "curemed_higgsfield_connection" ? [{
      singleton: true, generation: crypto.randomUUID(), connection_id: null, sealed: null,
      refresh_lease: null, refresh_until: null,
    }] : []);
    return tables.get(name)!;
  };
  let receiptFailures = 0;
  let receiptWrites = 0;
  let connectionWrites = 0;
  const databaseFailures = new Map<string, number>();
  const db = {
    from: (name: string) => new FakeTable(rows(name), (values) => {
      if (name !== "curemed_higgsfield_jobs" || !values.provider_ids) return true;
      receiptWrites++;
      return receiptWrites > receiptFailures;
    }, databaseFailures.get(name)),
    rpc: (name: string, args: Row) => {
      if (name === "curemed_higgsfield_change_connection") connectionWrites++;
      const failure = databaseFailures.get(name);
      if (failure !== undefined) return Promise.resolve({ data: null, error: new Error(diagnosticSecret), status: failure });
      const binding = rows("curemed_higgsfield_connection")[0];
      const jobs = rows("curemed_higgsfield_jobs");
      const recoverable = jobs.some((job) =>
        job.connection_id === binding.connection_id && ["submitting", "running"].includes(String(job.status)));
      const reply = (data: string | boolean) => Promise.resolve({ data, error: null, status: 200 });
      if (name === "curemed_higgsfield_has_recoverable_jobs") return reply(recoverable);
      if (name === "curemed_higgsfield_reserve_job") {
        if (jobs.some((job) => job.id === args.p_id && job.owner_id === args.p_owner_id)) return reply("existing");
        if (!binding.connection_id || binding.connection_id !== args.p_connection_id || binding.generation !== args.p_generation) {
          return reply("connection_changed");
        }
        if (!rows("curemed_higgsfield_quotes").some((quote) =>
          quote.id === args.p_id && quote.owner_id === args.p_owner_id && quote.connection_id === binding.connection_id &&
          Date.parse(String(quote.expires_at)) > Date.now())) return reply("quote_expired");
        jobs.push({
          id: args.p_id, owner_id: args.p_owner_id, connection_id: binding.connection_id, status: "submitting",
          created_at: new Date().toISOString(), outputs: [], provider_ids: [],
        });
        return reply("reserved");
      }
      if (binding.connection_id !== args.p_connection_id || binding.generation !== args.p_generation) return reply("connection_changed");
      const states = rows("curemed_higgsfield_states");
      if (name === "curemed_higgsfield_store_state") {
        states.push({ id: args.p_id, owner_id: args.p_owner_id, sealed: args.p_sealed, expires_at: args.p_expires_at });
        return reply("ok");
      }
      if (name !== "curemed_higgsfield_change_connection") throw new Error("Unexpected RPC " + name);
      if (recoverable && args.p_new_connection_id && args.p_reauthorized_sealed) {
        if (binding.sealed !== args.p_expected_sealed) return reply("connection_changed");
        if (Date.parse(String(binding.refresh_until)) > Date.now()) return reply("refresh_in_progress");
        Object.assign(binding, {
          generation: crypto.randomUUID(), sealed: args.p_reauthorized_sealed, refresh_lease: null, refresh_until: null,
        });
        states.length = 0;
        return reply("reauthorized");
      }
      if (args.p_new_connection_id === null || !recoverable) {
        binding.generation = crypto.randomUUID();
        states.length = 0;
      }
      if (recoverable) return reply("jobs_require_connection");
      Object.assign(binding, {
        connection_id: args.p_new_connection_id, sealed: args.p_sealed, refresh_lease: null, refresh_until: null,
      });
      return reply("ok");
    },
  } as unknown as Parameters<typeof createHandler>[0];
  const requests: { name: string; args: Row }[] = [];
  const oauthCalls: URLSearchParams[] = [];
  const providerUrls: string[] = [];
  let brokenGeneration = false;
  let generationRejected = false;
  let brokenSetup: string | undefined;
  let profile: Row = { id: "profile-1", email: "shared@example.test" };
  let profileReply: ((id: number) => Response) | undefined;
  let clerk = false;
  let clerkClaims: Row = { sub: "profile-1", email: "shared@example.test" };
  let refreshable = true;
  const gates = new Map<string, { enter: () => void; resume: Promise<void> }>();
  const pause = (stage: string) => {
    const entered = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    gates.set(stage, { enter: entered.resolve, resume: resume.promise });
    return { entered: entered.promise, wait: resume.promise, release: resume.resolve };
  };
  const waitAt = async (stage: string) => {
    const gate = gates.get(stage);
    if (!gate) return;
    gates.delete(stage);
    gate.enter();
    await gate.resume;
  };
  let brokenModelLookup = false;
  let descriptor: Row = sampleModel;
  let pollCount = 0;
  let batchGeneration = false;
  let authChecks = 0;
  let generationGates: { enter: () => void; entered: Promise<void>; wait: Promise<void>; release: () => void }[] = [];
  const providerReplies = new Map<string, (id?: number) => Response>();
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    providerUrls.push(url);
    assertEquals(init?.redirect, "error");
    if (url.endsWith("/oauth-protected-resource")) {
      return Response.json({ authorization_servers: [clerk ? clerkIssuer : "https://fnf-device-auth.higgsfield.ai"] });
    }
    if (url === "https://higgsfield.ai/.well-known/oauth-authorization-server/_clerk") return Response.json(clerkMetadata);
    if (url.endsWith("/oauth-authorization-server")) return Response.json({
      authorization_endpoint: "https://fnf-device-auth.higgsfield.ai/authorize",
      token_endpoint: "https://fnf-device-auth.higgsfield.ai/token",
      registration_endpoint: "https://fnf-device-auth.higgsfield.ai/register",
    });
    if (url.endsWith("/register")) {
      await waitAt("register");
      assertEquals(JSON.parse(String(init?.body)).redirect_uris, [callback]);
      return Response.json({ client_id: "test-client", client_secret: mockClient });
    }
    if (url.endsWith("/token")) {
      const args = new URLSearchParams(String(init?.body));
      oauthCalls.push(args);
      const refreshing = args.get("grant_type") === "refresh_token";
      await waitAt(refreshing ? "refresh" : "exchange");
      const reply = providerReplies.get("exchange");
      if (reply) return reply();
      return Response.json({
        access_token: refreshing ? "test-rotated-access" : "test-access",
        ...(refreshable && { refresh_token: mockRefresh }),
        expires_in: refreshing ? 3600 : 30,
      });
    }
    if (url === clerkIssuer + "/oauth/userinfo") {
      assertEquals(init?.method, "GET");
      assertEquals([...new Headers(init?.headers)], [["authorization", "Bearer test-access"]]);
      assertEquals(init?.body, undefined);
      assert(init?.signal instanceof AbortSignal && !init.signal.aborted);
      return providerReplies.get("userinfo")?.() ?? Response.json(clerkClaims);
    }
    if (url === output) return new Response(Uint8Array.of(137, 80, 78, 71), { headers: { "Content-Type": "image/png" } });
    assertEquals(url, "https://mcp.higgsfield.ai/mcp");
    const headers = new Headers(init?.headers);
    const rpc = JSON.parse(String(init?.body));
    const stage = rpc.params?.name ?? rpc.method;
    const args = rpc.params?.arguments ?? {};
    const name = rpc.params?.name;
    if (clerk) assertEquals(headers.get("authorization"), refreshable ? "Bearer test-rotated-access" : "Bearer test-access");
    await waitAt(stage);
    if (rpc.method === "tools/call") requests.push({ name, args });
    const reply = providerReplies.get(stage);
    if (reply) return reply(rpc.id);
    if (rpc.method === brokenSetup) return new Response(null, { status: 503 });
    if (rpc.method === "initialize") return Response.json({ jsonrpc: "2.0", id: rpc.id, result: { protocolVersion: "2025-06-18" } }, {
      headers: { "mcp-session-id": "test-session" },
    });
    assertEquals(headers.get("mcp-session-id"), "test-session");
    if (rpc.method === "notifications/initialized") return new Response(null, { status: 202 });
    if (rpc.method === "tools/list") {
      return Response.json({ jsonrpc: "2.0", id: rpc.id, result: { tools: [] } });
    }
    assertEquals(headers.get("authorization"), name === "get_profile" || !refreshable ? "Bearer test-access" : "Bearer test-rotated-access");
    let data;
    switch (name) {
      case "get_profile":
        assertEquals(args, {});
        if (profileReply) return profileReply(rpc.id);
        data = profile;
        break;
      case "models_list":
        assertEquals(Object.keys(args).filter((key) => key !== "after").sort(), ["limit", "type"]);
        assertEquals([args.type, args.limit], ["image", 40]);
        data = args.after ? { items: [{ ...sampleModel, id: "next_model" }], next_page_token: "" }
          : { items: [
            sampleModel,
            { id: "video_model", output_type: "video" },
            { id: "auto", output_type: "image" },
            { id: "invalid model", output_type: "image" },
          ], next_page_token: "page-2" };
        break;
      case "models_get":
        if (brokenModelLookup) return new Response(null, { status: 503 });
        data = descriptor;
        break;
      case "models_explore":
        if (args.action === "get") {
          data = descriptor;
          break;
        }
        data = args.after ? { items: [{ ...sampleModel, id: "next_model" }], next_page_token: "", has_more: false }
          : { items: [sampleModel], next_page_token: "", has_more: false };
        break;
      case "media_import_url":
        assertEquals(Object.keys(args).sort(), ["type", "url"]);
        assertEquals(args.type, "image");
        data = { media_id: imported(String(args.url)), type: "image", source_url: args.url };
        break;
      case "estimate_image_cost":
        for (const media of ((args.params as Row | undefined)?.medias as Row[] | undefined) ?? []) {
          assert(!String(media.value).startsWith("https://"), "estimate must receive media IDs, not URLs");
        }
        data = { quote_ref: "quote:test", cost: { credits_exact: 2.5 } };
        break;
      case "generate_image": {
        const gate = generationGates.shift();
        if (gate) {
          gate.enter();
          await gate.wait;
        }
        assertEquals(args, { params: { ref: "quote:test" } });
        if (brokenGeneration) throw new Error("Response lost");
        data = generationRejected ? { submitted: false, error: diagnosticSecret }
          : batchGeneration ? { job_ids: [remoteJob, secondRemoteJob] } : { job_id: remoteJob };
        break;
      }
      case "jobs_wait":
        if (batchGeneration) {
          assertEquals(args, { jobs: [{ index: 0, job_id: remoteJob }, { index: 1, job_id: secondRemoteJob }], timeout_seconds: 0 });
          data = { jobs: [
            { job_id: secondRemoteJob, status: "completed", type: "image", result_url: secondOutput },
            { job_id: remoteJob, status: ++pollCount === 1 ? "queued" : "completed", type: "image", result_url: output },
          ] };
          break;
        }
        assertEquals(args, { jobs: [{ index: 0, job_id: remoteJob }], timeout_seconds: 0 });
        data = { jobs: [{ job_id: remoteJob, status: ++pollCount === 1 ? "queued" : "completed", type: "image", result_url: output }] };
        break;
      default: throw new Error("Unexpected provider action");
    }
    const result = JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { content: [{ type: "text", text: JSON.stringify(data) }] } });
    return new Response("data: " + result + "\n\n", { headers: { "Content-Type": "text/event-stream" } });
  };
  const handle = createHandler(db, () => ({
    key: btoa("x".repeat(32)), callback: callbackUrl, referenceHosts: configuredHosts, outputHosts: ["cdn.example"],
  }), fetcher, (req) => {
    authChecks++;
    return Promise.resolve(req.headers.get("x-test-user"));
  });
  const send = (action: string, params: Row = {}, owner: string | null = "admin-one", origin?: string) => handle(new Request(callback, {
    method: "POST", headers: { ...(owner && { "x-test-user": owner }), ...(origin && { origin }) }, body: JSON.stringify({ action, ...params }),
  }));
  const json = async (action: string, params: Row = {}, owner?: string) => (await send(action, params, owner)).json();
  const snapshot = async () => {
    const binding = await json("connection");
    return { expectedConnectionId: binding.connectionId ?? null, expectedGeneration: binding.generation };
  };
  const start = async (owner?: string) => {
    const started = await json("connect", await snapshot(), owner);
    const authorization = new URL(started.url);
    if (clerk) {
      assertEquals(authorization.origin + authorization.pathname, clerkMetadata.authorization_endpoint);
      assert(authorization.searchParams.get("scope")?.split(" ").includes("openid"));
    }
    assertEquals(authorization.searchParams.get("code_challenge_method"), "S256");
    assert(authorization.searchParams.get("code_challenge"));
    return { state: authorization.searchParams.get("state"), code: "test-code" };
  };
  const connect = async () => {
    const { state, code } = await start();
    assertEquals((await json("finish", { state, code })).connected, true);
    assert(oauthCalls[0].get("code_verifier"));
    const stored = tables.get("curemed_higgsfield_connection")?.[0];
    assert(typeof stored?.sealed === "string" && !stored.sealed.includes("test-"));
  };
  const quote = (override: Row = {}) => json("quote", {
    model: sampleModel.id, prompt: "Product on a neutral background", settings: { colors: ["#123abc"], layers: [{ weight: 2 }] },
    productId: product, reference, role: "image", ...override,
  });
  return {
    handle, send, json, start, connect, quote, snapshot, requests, oauthCalls, providerUrls, tables, pause, authChecks: () => authChecks,
    databaseFailures, providerReplies, connectionWrites: () => connectionWrites,
    failReceipts: (count: number) => { receiptFailures = count; },
    receiptWrites: () => receiptWrites,
    failSetup: (stage?: string) => { brokenSetup = stage; },
    // Arms one gate per expected paid call so a batch can be observed starting before it finishes.
    holdGenerations: (count: number) => {
      generationGates = Array.from({ length: count }, () => {
        const entered = Promise.withResolvers<void>();
        const resume = Promise.withResolvers<void>();
        return { enter: entered.resolve, entered: entered.promise, wait: resume.promise, release: resume.resolve };
      });
      return [...generationGates];
    },
    setProfile: (value: Row) => { profile = value; },
    setProfileReply: (reply: (id: number) => Response) => { profileReply = reply; },
    useClerk: (value = true) => { clerk = value; },
    setClerkClaims: (value: Row) => { clerkClaims = value; },
    disableRefresh: () => { refreshable = false; },
    loseResponse: () => { brokenGeneration = true; },
    rejectGeneration: () => { generationRejected = true; },
    enableBatchGeneration: () => { batchGeneration = true; },
    modelUnavailable: () => { brokenModelLookup = true; },
    setModel: (model: Row) => { descriptor = model; },
  };
}

Deno.test("admin OAuth, refresh, paginated image models, quote, generation, poll and download", async () => {
  const t = fixture();
  assertEquals((await t.send("connect", {}, null)).status, 403);
  await t.connect();
  assertEquals(await t.json("models"), { items: [{ id: sampleModel.id, name: sampleModel.name }], next: "page-2" });
  assertEquals(await t.json("models", { after: "page-2" }), { items: [{ id: "next_model", name: sampleModel.name }], next: null });
  assertEquals(t.oauthCalls.length, 2);
  assertEquals(t.oauthCalls[1].get("refresh_token"), mockRefresh);
  const refused = await t.json("quote", { model: sampleModel.id, prompt: "Photo", productId: product, reference: "https://evil.example/image.png", role: "image" });
  assertEquals(refused.error, "invalid_reference");
  const quote = await t.quote();
  assertEquals(quote.credits, 2.5);
  const quoted = t.requests.find((req) => req.name === "estimate_image_cost")?.args.params as Row;
  assertEquals(quoted.quality, 3);
  assertEquals(quoted.seed, null);
  assertEquals(quoted.medias, [{ role: "image", value: imported(reference) }]);
  assertEquals(t.requests.filter((req) => req.name === "generate_image").length, 0);
  assertEquals((await t.json("generate", { id: quote.id, credits: 1 })).error, "quote_changed");
  await Promise.all([t.json("generate", quote), t.json("generate", quote)]);
  assertEquals(t.requests.filter((req) => req.name === "generate_image").length, 1);
  assertEquals((await t.json("job", { id: quote.id }, "admin-two")).error, "job_not_found");
  assertEquals((await t.json("job", { id: quote.id })).status, "running");
  assertEquals((await t.json("job", { id: quote.id })).outputs, [output]);
  const image = await t.send("download", { id: quote.id, index: 0 }, "admin-one", appOrigin);
  assertEquals(image.headers.get("Access-Control-Allow-Origin"), appOrigin);
  assertEquals(image.headers.get("Vary"), "Origin");
  assertEquals(image.headers.get("Content-Type"), "application/octet-stream");
  assertEquals(image.headers.get("Access-Control-Expose-Headers"), "Content-Length, X-Image-Type");
  assertEquals(image.headers.get("X-Image-Type"), "image/png");
  assertEquals(new Uint8Array(await image.arrayBuffer()), Uint8Array.of(137, 80, 78, 71));
});

Deno.test("only allowed browser origins get CORS and denied requests never reach authorization", async () => {
  const t = fixture();
  const preflight = (origin: string) => t.handle(new Request(callback, { method: "OPTIONS", headers: {
    origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization, apikey, x-client-info, content-type",
  } }));
  const allowed = await preflight(appOrigin);
  assertEquals(allowed.status, 204);
  assertEquals(allowed.headers.get("Access-Control-Allow-Origin"), appOrigin);
  assertEquals(allowed.headers.get("Vary"), "Origin");
  assert(allowed.headers.get("Access-Control-Allow-Methods")?.includes("POST"));
  for (const header of ["authorization", "apikey", "x-client-info", "content-type"]) {
    assert(allowed.headers.get("Access-Control-Allow-Headers")?.split(",").map((value) => value.trim()).includes(header));
  }
  for (const origin of ["https://attacker.example", "null", appOrigin + ".example"]) {
    for (const denied of [await preflight(origin), await t.send("connect", {}, "admin-one", origin)]) {
      assertEquals(denied.status, 403);
      assertEquals(denied.headers.get("Access-Control-Allow-Origin"), null);
      assertEquals(denied.headers.get("Vary"), "Origin");
    }
  }
  assertEquals(t.authChecks(), 0);
  assertEquals([...t.tables.keys()], ["products"]);
  const error = await t.send("connect", {}, null, appOrigin);
  assertEquals(error.status, 403);
  assertEquals(error.headers.get("Access-Control-Allow-Origin"), appOrigin);
  assertEquals(error.headers.get("Vary"), "Origin");
  const native = await t.send("connection");
  assertEquals(native.status, 200);
  assertEquals(native.headers.get("Access-Control-Allow-Origin"), null);
});

Deno.test("catalog references accept only exact configured HTTPS hosts", async () => {
  assertEquals(referenceHosts("https://catalog.example", undefined, " CATALOG.example, Extra.example "), ["catalog.example", "extra.example"]);
  assertEquals(referenceHosts("http://internal:8000", "https://catalog.example/gateway", "*.example, https://extra.example, catalog.example:8443"), ["catalog.example"]);
  assertEquals(referenceHosts("http://internal:8000", "http://catalog.example", ""), []);
  for (const hosts of [
    referenceHosts("https://catalog.example", undefined, ""),
    referenceHosts("http://internal:8000", "https://catalog.example", ""),
    referenceHosts("http://internal:8000", undefined, "catalog.example"),
  ]) {
    const t = fixture(hosts);
    await t.connect();
    assertEquals((await t.quote()).credits, 2.5);
  }
  const hostileReference = "https://curemedkw.com/products/photo.png";
  const t = fixture([], hostileReference);
  await t.connect();
  const denied = await t.send("quote", { model: sampleModel.id, prompt: "Photo", productId: product, reference: hostileReference, role: "image" }, "admin-one", appOrigin);
  assertEquals((await denied.json()).error, "invalid_reference");
  assertEquals(t.requests.filter(({ name }) => name === "estimate_image_cost").length, 0);
});

Deno.test("callback rejects a custom port before starting OAuth", async () => {
  const t = fixture([], reference, "https://curemed.example:8443/admin/models");
  assertEquals((await t.json("connect")).error, "not_configured");
  assertEquals([...t.tables.keys()], ["products"]);
});

Deno.test("an ambiguous provider submission never resubmits the quote", async () => {
  const t = fixture();
  await t.connect();
  const quote = await t.quote();
  t.loseResponse();
  assertEquals((await t.json("generate", quote)).status, "unknown");
  assertEquals((await t.json("generate", quote)).status, "unknown");
  assertEquals(t.requests.filter((req) => req.name === "generate_image").length, 1);
});

Deno.test("an explicit paid-tool rejection records a failed generation without resubmitting", async () => {
  const t = fixture();
  await t.connect();
  const quote = await t.quote();
  t.rejectGeneration();
  assertEquals((await t.json("generate", quote)).status, "failed");
  assertEquals((await t.json("generate", quote)).status, "failed");
  assertEquals(t.requests.filter(({ name }) => name === "generate_image").length, 1);
});

for (const stage of ["initialize", "notifications/initialized"]) {
  Deno.test(`failed MCP ${stage} allows the same confirmation to be retried once`, async () => {
    const t = fixture();
    await t.connect();
    const quote = await t.quote();
    t.failSetup(stage);
    assertEquals((await t.json("generate", quote)).error, "generation_setup_failed");
    assertEquals((await t.json("job", { id: quote.id })).error, "job_not_found");
    assertEquals(t.requests.filter(({ name }) => name === "generate_image").length, 0);
    t.failSetup();
    await Promise.all([t.json("generate", quote), t.json("generate", quote)]);
    assertEquals((await t.json("generate", quote)).status, "running");
    assertEquals(t.requests.filter(({ name }) => name === "generate_image").length, 1);
  });
}

Deno.test("a transient ID receipt write retries the receipt without calling generate again", async () => {
  const t = fixture();
  await t.connect();
  const quote = await t.quote();
  t.failReceipts(2);
  assertEquals((await t.json("generate", quote)).status, "running");
  assertEquals(t.receiptWrites(), 3);
  assertEquals((await t.json("job", { id: quote.id })).status, "running");
  assertEquals((await t.json("job", { id: quote.id })).outputs, [output]);
  assertEquals(t.requests.filter(({ name }) => name === "generate_image").length, 1);
});

Deno.test("receipt exhaustion leaves the paid reservation bound and prevents resubmission", async () => {
  const t = fixture();
  await t.connect();
  const quote = await t.quote();
  t.failReceipts(3);
  assertEquals((await t.json("generate", quote)).error, "provider_unavailable");
  assertEquals((await t.json("generate", quote)).status, "submitting");
  assertEquals((await t.json("disconnect", await t.snapshot())).error, "jobs_require_connection");
  assertEquals(t.receiptWrites(), 3);
  assertEquals(t.requests.filter(({ name }) => name === "generate_image").length, 1);
});

Deno.test("a generation reserved during OAuth keeps its binding through refresh and poll", async () => {
  const t = fixture();
  await t.connect();
  const quote = await t.quote();
  const original = await t.snapshot();
  const staleCallback = await t.start("admin-two");
  const callbackExchange = t.pause("exchange");
  const finishing = t.json("finish", staleCallback, "admin-two");
  await callbackExchange.entered;
  const call = t.pause("generate_image");
  const generating = t.json("generate", quote);
  await call.entered;
  t.setProfile({ id: "different", email: "shared@example.test" });
  callbackExchange.release();
  assertEquals((await finishing).error, "jobs_require_connection");
  assertEquals((await t.json("disconnect", original, "admin-two")).error, "jobs_require_connection");
  call.release();
  assertEquals((await generating).status, "running");
  const binding = t.tables.get("curemed_higgsfield_connection")![0];
  const crypt = await vault(btoa("x".repeat(32)));
  const credential = await crypt.open<{ tokens: { expires: number } }>(String(binding.sealed), String(binding.connection_id));
  credential.tokens.expires = 0;
  binding.sealed = await crypt.seal(credential, String(binding.connection_id));
  const refresh = t.pause("refresh");
  const polling = t.json("job", { id: quote.id });
  await refresh.entered;
  t.setProfile({ id: "profile-1" });
  await withDiagnosticLogs(async (logs) => {
    assertEquals((await t.json("finish", await t.start("admin-two"), "admin-two")).error, "refresh_in_progress");
    assertEquals(logs, [[{ stage: "save", status: 200 }]]);
  });
  assertEquals((await t.json("disconnect", await t.snapshot(), "admin-two")).error, "jobs_require_connection");
  refresh.release();
  assertEquals((await polling).status, "running");
  assertEquals((await t.json("job", { id: quote.id })).outputs, [output]);
  assertEquals((await t.snapshot()).expectedConnectionId, original.expectedConnectionId);
  await t.connect();
  assertEquals((await t.json("job", { id: quote.id })).outputs, [output]);
  assertEquals(t.requests.filter(({ name }) => name === "generate_image").length, 1);
});

Deno.test("expired credentials without refresh recover a running job only for the original profile", async () => {
  const t = fixture();
  t.disableRefresh();
  await t.connect();
  const quote = await t.quote();
  assertEquals((await t.json("generate", quote)).status, "running");
  const original = await t.snapshot();
  const binding = t.tables.get("curemed_higgsfield_connection")![0];
  const crypt = await vault(btoa("x".repeat(32)));
  const credential = await crypt.open<{ profileId?: string; tokens: { expires: number; refresh: string | null } }>(
    String(binding.sealed), String(binding.connection_id),
  );
  assertEquals(credential.profileId, "profile-1");
  assertEquals(credential.tokens.refresh, null);
  credential.tokens.expires = 0;
  binding.sealed = await crypt.seal(credential, String(binding.connection_id));
  const expired = binding.sealed;
  assertEquals((await t.json("job", { id: quote.id })).error, "reconnect_required");

  for (const [profile, error] of [
    [{ id: "profile-2", email: "shared@example.test" }, "jobs_require_connection"],
    [{ email: "shared@example.test" }, "account_identity_unverified"],
  ] as const) {
    t.setProfile(profile);
    assertEquals((await t.json("finish", await t.start())).error, error);
    assertEquals(await t.snapshot(), original);
    assertEquals(binding.sealed, expired);
  }

  delete credential.profileId;
  binding.sealed = await crypt.seal(credential, String(binding.connection_id));
  t.setProfile({ id: "profile-1", email: "changed@example.test" });
  assertEquals((await t.json("finish", await t.start())).error, "jobs_require_connection");
  binding.sealed = expired;

  const first = await t.start();
  const exchange = t.pause("exchange");
  const stale = t.json("finish", first);
  await exchange.entered;
  const current = await t.json("finish", await t.start());
  assertEquals(current, { connected: true, connectionId: original.expectedConnectionId });
  exchange.release();
  assertEquals((await stale).error, "connection_changed");
  assertEquals((await t.json("disconnect", original)).error, "connection_changed");
  assertEquals((await t.json("connect", original)).error, "connection_changed");
  assert((await t.snapshot()).expectedGeneration !== original.expectedGeneration);
  assertEquals((await t.json("generate", quote)).status, "running");
  assertEquals((await t.json("job", { id: quote.id })).status, "running");
  assertEquals((await t.json("job", { id: quote.id })).outputs, [output]);
  assertEquals(t.requests.filter(({ name }) => name === "generate_image").length, 1);
});

Deno.test("same-account reauthorization rejects a new reservation prepared under the old generation", async () => {
  const t = fixture();
  await t.connect();
  const running = await t.quote();
  assertEquals((await t.json("generate", running)).status, "running");
  const another = await t.quote();
  const setup = t.pause("initialize");
  const generating = t.json("generate", another);
  await setup.entered;
  const original = await t.snapshot();
  assertEquals((await t.json("finish", await t.start())).connectionId, original.expectedConnectionId);
  setup.release();
  assertEquals((await generating).error, "connection_changed");
  assertEquals(t.requests.filter(({ name }) => name === "generate_image").length, 1);
});

Deno.test("disconnect cancels other admins' OAuth before insert, after insert and during token exchange", async () => {
  const t = fixture();
  const initial = await t.snapshot();
  const waiting = await t.start("admin-two");
  const exchange = t.pause("exchange");
  const inCallback = t.json("finish", await t.start("admin-three"), "admin-three");
  await exchange.entered;
  const register = t.pause("register");
  const beforeInsert = t.json("connect", initial, "admin-four");
  await register.entered;
  assertEquals(await t.json("disconnect", initial), { connected: false });
  exchange.release();
  register.release();
  assertEquals((await beforeInsert).error, "connection_changed");
  assertEquals((await inCallback).error, "connection_changed");
  assertEquals((await t.json("finish", waiting, "admin-two")).error, "oauth_failed");
  assertEquals((await t.json("connection")).connected, false);
  assertEquals(t.tables.get("curemed_higgsfield_states"), []);
});

Deno.test("an older callback and stale admin controls cannot overwrite a newer binding", async () => {
  const t = fixture();
  const initial = await t.snapshot();
  const callback = await t.start("admin-two");
  const exchange = t.pause("exchange");
  const inCallback = t.json("finish", callback, "admin-two");
  await exchange.entered;
  await t.connect();
  const current = await t.snapshot();
  exchange.release();
  assertEquals((await inCallback).error, "connection_changed");
  assertEquals((await t.json("disconnect", initial, "admin-two")).error, "connection_changed");
  assertEquals((await t.json("connect", initial, "admin-two")).error, "connection_changed");
  assertEquals(await t.snapshot(), current);
});

Deno.test("replacement during MCP setup or refresh prevents a paid reservation on the old binding", async () => {
  for (const stage of ["initialize", "refresh"]) {
    const t = fixture();
    await t.connect();
    const quote = await t.quote();
    if (stage === "refresh") {
      const binding = t.tables.get("curemed_higgsfield_connection")![0];
      const crypt = await vault(btoa("x".repeat(32)));
      const credential = await crypt.open<{ tokens: { expires: number } }>(String(binding.sealed), String(binding.connection_id));
      credential.tokens.expires = 0;
      binding.sealed = await crypt.seal(credential, String(binding.connection_id));
    }
    const setup = t.pause(stage);
    const generating = t.json("generate", quote);
    await setup.entered;
    await t.connect();
    const current = await t.snapshot();
    setup.release();
    assertEquals((await generating).error, "connection_changed");
    assertEquals(await t.snapshot(), current);
    assertEquals(t.requests.filter(({ name }) => name === "generate_image").length, 0);
  }
});

Deno.test("field schema rejects invalid bounds, options, object values and unknown settings", () => {
  const fields = modelSpec(sampleModel, sampleModel.id).fields;
  assertEquals(validatedSettings(fields, { aspect_ratio: "4:5", layers: [{ weight: 2 }] }), {
    quality: 3, layers: [{ weight: 2 }], seed: null, aspect_ratio: "4:5",
  });
  for (const input of [{ quality: NaN }, { quality: 9 }, { aspect_ratio: "16:9" }, { prompt: "override" }, { colors: ["blue"] }, { layers: [{ url: "https://evil.example" }] }]) {
    assertThrows(() => validatedSettings(fields, input));
  }
});

Deno.test("model fields are projected and supported color patterns become fixed validators", () => {
  const spec = modelSpec({ ...sampleModel, parameters: [
    { name: "color", type: "string", pattern: "^#[0-9a-fA-F]{6}$", default: "#aabbcc", internal: { detail: "provider metadata" } },
    { name: "palette", type: "string_array", item_pattern: "^#?[0-9A-Fa-f]{6}$", options: ["123ABC", "#aabbcc"] },
  ] }, sampleModel.id);
  assertEquals(spec.fields[0], { name: "color", type: "string", format: "hex_color", default: "#aabbcc" });
  assertEquals(spec.fields[1], { name: "palette", type: "string_array", item_format: "hex_color_optional_hash", options: ["123ABC", "#aabbcc"] });
  assertEquals(validatedSettings(spec.fields, { palette: ["123ABC", "#aabbcc"] }), { color: "#aabbcc", palette: ["123ABC", "#aabbcc"] });
  for (const input of [{ color: "aabbcc" }, { color: "#aabbcc\n" }, { palette: ["#123"] }, { palette: ["#111111"] }, []]) {
    assertThrows(() => validatedSettings(spec.fields, input));
  }
});

for (const [id, required] of [
  ["ms_image", "required"],
  ["soul_cinema_studio", "optional"],
  ["recraft_v4_styles", "required"],
  ["marketing_studio_2_image", "optional"],
] as const) {
  Deno.test(`${id} supports plain style_id marked ${required}`, () => {
    const style = { name: "style_id", type: "string", required } as const;
    const { fields } = modelSpec({ id, output_type: "image", parameters: [style] }, id);
    assertEquals(fields, [style]);
    assertEquals(validatedSettings(fields, { style_id: "editorial-style" }), { style_id: "editorial-style" });
    assertThrows(() => validatedSettings(fields, { style_id: 17 }), Error, "Invalid model setting");
    if (required === "required") {
      assertThrows(() => validatedSettings(fields, {}), Error, "Missing required setting");
    } else {
      assertEquals(validatedSettings(fields, {}), {});
    }
  });
}

Deno.test("malformed provider settings fail closed before quoting", async () => {
  const t = fixture();
  await t.connect();
  for (const parameters of [
    [{ name: "prompt", type: "string" }],
    [{ name: "constructor", type: "bool" }],
    [{ name: "color", type: "string" }, { name: "color", type: "number" }],
    [{ name: "color", type: "string", pattern: "[" }],
    [{ name: "palette", type: "string_array", item_pattern: "^red$" }],
    [{ name: "color", type: "string", format: "unsupported" }],
    [{ name: "color", type: "string", item_format: "hex_color" }],
    [{ name: "quality", type: "number", min: "1" }],
    [{ name: "quality", type: "number", min: 4, max: 3 }],
    [{ name: "colors", type: "string_array", max: 0.5 }],
    [{ name: "quality", type: "number", options: ["3"] }],
    [{ name: "quality", type: "number", options: [] }],
    [{ name: "quality", type: "number", min: 4, default: 3 }],
    [{ name: "quality", type: "number", required: true }],
    [{ name: "quality", type: "number", nullable: "true" }],
    [{ name: "layers", type: "object_array", default: [{ constructor: {} }] }],
    [{ ...folderParameter, type: "number" }],
    [{ ...folderParameter, required: "required" }],
    [{ ...folderParameter, nullable: "false" }],
    [folderParameter, folderParameter],
    [{ ...folderParameter, default: "https://example.test" }],
    [{ ...styleParameter, pattern: "^.*$" }],
    [{ ...styleParameter, format: "unsupported", pattern: undefined }],
    [{ ...styleParameter, format: undefined, pattern: "^.*$" }],
    [{ ...styleParameter, format: undefined }],
    [{ ...styleParameter, pattern: undefined }],
    [{ name: "style_id", type: "number" }],
    [{ ...styleParameter, name: "other_id" }],
    [{ ...styleParameter, type: "string_array" }],
    [{ name: "run_id", type: "string" }],
    [{ name: "preset_session_id", type: "string" }],
  ]) {
    t.setModel({ ...sampleModel, parameters });
    assertEquals((await t.json("model", { model: sampleModel.id })).error, "invalid_model", JSON.stringify(parameters));
    assertEquals((await t.quote()).error, "invalid_model", JSON.stringify(parameters));
  }
  assertEquals(t.requests.filter(({ name }) => name === "estimate_image_cost").length, 0);
});

Deno.test("quotes an optional folder only through its dedicated input and validates style IDs before estimating", async () => {
  const t = fixture();
  await t.connect();
  const styleId = "01234567-89AB-7def-8ABC-0123456789ab";
  const boxes = [{ x: 0, y: 0, width: 50, height: 30 }];
  const estimates = () => t.requests.filter(({ name }) => name === "estimate_image_cost");
  assertEquals((await t.quote({ folderId: "folder-01" })).error, "invalid_settings");

  t.setModel({ ...sampleModel, parameters: [folderParameter, styleParameter, boundingBoxes] });
  const model = await t.json("model", { model: sampleModel.id });
  assertEquals(model.folderField?.name, "folder_id");
  assertEquals(model.fields.map((field: Row) => field.name), ["style_id", "bounding_boxes", "aspect_ratio"]);
  assertEquals((await t.quote({ folderId: "folder-01", settings: { style_id: styleId, bounding_boxes: boxes } })).credits, 2.5);
  assertEquals(estimates()[0].args.params, {
    model: sampleModel.id, prompt: "Product on a neutral background",
    medias: [{ role: "image", value: imported(reference) }], folder_id: "folder-01", style_id: styleId, bounding_boxes: boxes,
  });
  for (const id of ["00000000-0000-0000-0000-000000000000", "ffffffff-ffff-ffff-ffff-ffffffffffff"]) {
    assertEquals((await t.quote({ settings: { style_id: id } })).credits, 2.5);
    assertEquals((estimates().at(-1)?.args.params as Row).folder_id, null);
  }
  assertEquals((await t.quote({ folderId: null, settings: {} })).credits, 2.5);
  assertEquals((estimates().at(-1)?.args.params as Row).folder_id, null);
  const successful = estimates().length;
  for (const folderId of [17, {}, "", "   ", "https://example.test", "a".repeat(161)]) {
    assertEquals((await t.quote({ folderId, settings: {} })).error, "invalid_settings");
  }
  for (const settings of [
    { folder_id: "injected" }, { ref: "injected" }, { model: "injected" }, { prompt: "injected" },
    { medias: [] }, { run_id: "injected" }, { preset_session_id: "injected" },
    { style_id: 17 }, { style_id: "editorial-style" }, { style_id: styleId + "\n" }, { style_id: styleId.replace("-7def-", "-9def-") },
    { style_id: styleId.replace("-8ABC-", "-7ABC-") }, { style_id: "FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF" },
    { bounding_boxes: [1] }, { bounding_boxes: [null] }, { bounding_boxes: [boxes[0], boxes[0], boxes[0]] },
    { bounding_boxes: [{ folder_id: "injected" }] }, { bounding_boxes: [{ value: "https://example.test" }] },
  ]) assertEquals((await t.quote({ settings })).error, "invalid_settings", JSON.stringify(settings));
  assertEquals(estimates().length, successful);

  t.setModel({ ...sampleModel, parameters: [{ ...folderParameter, default: undefined }] });
  assertEquals((await t.quote({ settings: {} })).credits, 2.5);
  assertEquals(Object.hasOwn(estimates().at(-1)?.args.params as Row, "folder_id"), false);
});

Deno.test("ms_image accepts an optional non-null folder and quotes its image reference", async () => {
  const t = fixture();
  await t.connect();
  const folder = { name: "folder_id", required: "optional", type: "string", description: "Optional folder placement." };
  const medias = [{ name: "medias", type: "image", max: 14, roles: ["image"] }];
  const request = { model: "ms_image", settings: {} };
  const estimates = () => t.requests.filter(({ name }) => name === "estimate_image_cost");
  for (const parameter of [folder, { ...folder, nullable: false, default: null }]) {
    t.setModel({ id: request.model, output_type: "image", parameters: [parameter], medias });
    const model = await t.json("model", { model: request.model });
    assertEquals(model.folderField, { ...folder, nullable: false, min: 1, max: 160 });
    assertEquals((await t.quote(request)).credits, 2.5);
    assertEquals(estimates().at(-1)?.args.params, {
      model: "ms_image", prompt: "Product on a neutral background", medias: [{ role: "image", value: imported(reference) }],
    });
    assertEquals((await t.quote({ ...request, folderId: "folder-01" })).credits, 2.5);
    assertEquals((estimates().at(-1)?.args.params as Row).folder_id, "folder-01");
    assertEquals((await t.quote({ ...request, folderId: null })).error, "invalid_settings");
  }
  assertEquals(estimates().length, 4);
});

Deno.test("image_references from provider catalog descriptors quote as the image wire role", async () => {
  const t = fixture();
  await t.connect();
  const imageReferences = { name: "medias", type: "image", roles: ["image_references"] };
  const estimates = () => t.requests.filter(({ name }) => name === "estimate_image_cost");
  for (const [model, medias] of [
    ["gpt_image_2_6", [imageReferences]],
    ["nano_banana_3", [
      { ...imageReferences, roles: ["image_references", "mask", "video_references", "image"] },
      { ...imageReferences, type: "video" },
    ]],
  ] as const) {
    t.setModel({ id: model, output_type: "image", parameters: [], medias });
    assertEquals((await t.json("model", { model })).referenceRoles, [{ role: "image", required: false, min: 0, max: 1 }]);
    assertEquals((await t.quote({ model, settings: {} })).credits, 2.5);
    assertEquals(estimates().at(-1)?.args.params, {
      model, prompt: "Product on a neutral background", medias: [{ role: "image", value: imported(reference) }],
    });
    for (const role of ["image_references", "mask", "video_references"]) {
      assertEquals((await t.quote({ model, settings: {}, role })).error, "invalid_reference");
    }
  }
  assertEquals(estimates().length, 2);
});

Deno.test("gpt_image_2_6 refuses a PNG reference with SVG output before estimation", async () => {
  const t = fixture();
  await t.connect();
  const model = "gpt_image_2_6";
  t.setModel({ id: model, output_type: "image",
    parameters: [{
      name: "output_format", type: "string", options: ["png", "svg"], default: "svg",
      description: "Output file format. SVG does not accept reference images.",
    }],
    medias: [{ name: "medias", type: "image", roles: ["image_references"] }],
  });
  const svgSettings = { output_format: "svg" };
  const pngSettings = { output_format: "png" };
  const estimates = () => t.requests.filter(({ name }) => name === "estimate_image_cost");
  assertEquals((await t.quote({ model, settings: svgSettings })).error, "svg_output_with_reference");
  assertEquals((await t.quote({ model, settings: {} })).error, "svg_output_with_reference");
  assertEquals((await t.quote({ model, settings: { output_format: "SVG" } })).error, "invalid_settings");
  assertEquals(estimates().length, 0);
  assertEquals((await t.quote({ model, settings: svgSettings, reference: undefined, role: undefined })).credits, 2.5);
  assertEquals((await t.quote({ model, settings: pngSettings })).credits, 2.5);
  const prompt = "Product on a neutral background";
  assertEquals(estimates().map(({ args }) => args.params), [
    { model, prompt, ...svgSettings },
    { model, prompt, ...pngSettings, medias: [{ role: "image", value: imported(reference) }] },
  ]);
});

Deno.test("studio quotes only ordered, distinct saved product images under one supported role", async () => {
  const gallery = "https://catalog.example/products/gallery.png";
  const elsewhere = "https://catalog.example/products/other-product.png";
  const untrusted = "https://evil.example/products/gallery.png";
  const query = gallery + "?token=secret";
  const t = fixture(undefined, reference, callback, [gallery, untrusted, query]);
  await t.connect();
  t.tables.get("products")!.push({ id: remoteJob, main_image: elsewhere, gallery: [] });
  t.setModel({ ...sampleModel, medias: [{
    type: "image", roles: ["video_references", "image_references", "end_image"],
    description: "Media roles: video_references \u2014 Videos. (array, max 10) | image_references \u2014 Photos. (array, max 2)",
  }] });
  assertEquals((await t.json("model", { model: sampleModel.id })).referenceRoles, [
    { role: "image", required: false, min: 0, max: 2 }, { role: "end_image", required: false, min: 0, max: 1 },
  ]);
  const input = { model: sampleModel.id, prompt: "Photo", productId: product, references: [gallery, reference], role: "image" };
  const denied = await t.send("quote", input, null);
  assertEquals(denied.status, 403);
  assertEquals(await denied.json(), { error: "forbidden" });
  for (const invalid of [
    { ...input, reference }, { ...input, references: [] }, { ...input, references: null },
    { ...input, references: gallery }, { ...input, references: [gallery, 42] },
    { ...input, references: [gallery, gallery] }, { ...input, references: [gallery, gallery.replace("/products/", "/products/./")] },
    { ...input, references: [gallery, elsewhere] }, { ...input, references: [gallery, untrusted] },
    { ...input, references: [query] }, { ...input, references: ["http://catalog.example/products/gallery.png"] },
    { ...input, references: [gallery, reference, elsewhere] },
    { ...input, role: "end_image" }, { ...input, role: ["image", "end_image"] }, { ...input, role: undefined },
    { ...input, productId: remoteJob },
  ]) {
    assertEquals((await t.json("quote", invalid)).error, "invalid_reference", JSON.stringify(invalid));
  }
  assertEquals((await t.json("quote", { ...input, productId: undefined })).error, "invalid_request");
  assertEquals((await t.quote({ reference: gallery })).error, "invalid_reference");
  const estimates = () => t.requests.filter(({ name }) => name === "estimate_image_cost");
  assertEquals(estimates().length, 0);
  assertEquals((await t.json("quote", input)).credits, 2.5);
  assertEquals((await t.quote()).credits, 2.5);
  assertEquals(estimates().map(({ args }) => (args.params as Row).medias), [
    [{ role: "image", value: imported(gallery) }, { role: "image", value: imported(reference) }],
    [{ role: "image", value: imported(reference) }],
  ]);
});

Deno.test("structured media minimum requires a full set of saved references", async () => {
  const gallery = "https://catalog.example/products/gallery.png";
  const t = fixture(undefined, reference, callback, [gallery]);
  await t.connect();
  t.setModel({ ...sampleModel, medias: [{ type: "image", min: 2, max: 3 }] });
  assertEquals((await t.json("model", { model: sampleModel.id })).referenceRoles, [
    { role: "image", required: true, min: 2, max: 3 },
  ]);
  assertEquals((await t.quote({ reference: undefined })).error, "invalid_reference");
  assertEquals((await t.quote()).error, "invalid_reference");
  assertEquals((await t.quote({ reference: undefined, references: [gallery, reference] })).credits, 2.5);
  assertEquals(t.requests.filter(({ name }) => name === "estimate_image_cost").length, 1);
});

Deno.test("studio references and output counts respect SVG and vectorize restrictions before estimation", async () => {
  const t = fixture();
  await t.connect();
  const medias = [{ type: "image", max: 3 }];
  const batch = { name: "batch_size", type: "number", min: 1, max: 4, default: 1 };
  const format = { name: "output_format", type: "string", options: ["png", "svg"], default: "svg",
    description: "Output file format. SVG does not accept reference images." };
  const estimates = () => t.requests.filter(({ name }) => name === "estimate_image_cost");
  const studio = { reference: undefined, references: [reference] };
  for (const model of ["gpt_image_2_6", "gpt_image_2_6_flare", "realtor_studio_render_still"]) {
    t.setModel({ id: model, output_type: "image", medias, parameters: [batch, format] });
    assertEquals((await t.quote({ ...studio, model, settings: {} })).error, "svg_output_with_reference");
    for (const batch_size of [0, 2.5, 5]) {
      assertEquals((await t.quote({ ...studio, model, settings: { output_format: "png", batch_size } })).error, "invalid_settings");
    }
  }
  const model = "ideogram_vector";
  const operation = { name: "operation", type: "string", options: ["generate", "vectorize"], required: "required" };
  t.setModel({ id: model, output_type: "image", medias, parameters: [batch, operation] });
  assertEquals((await t.quote({ model, reference: undefined, settings: { operation: "vectorize" } })).error, "invalid_reference");
  assertEquals((await t.quote({ ...studio, model, settings: { operation: "vectorize", batch_size: 2 } })).error, "invalid_settings");
  assertEquals(estimates().length, 0);
  assertEquals((await t.quote({ ...studio, model, settings: { operation: "vectorize" } })).credits, 2.5);
  assertEquals((await t.quote({ ...studio, model, settings: { operation: "generate", batch_size: 4 } })).credits, 2.5);
  assertEquals(estimates().map(({ args }) => (args.params as Row).batch_size), [1, 4]);
  assertEquals(t.requests.filter(({ name }) => name === "generate_image").length, 0);
});

Deno.test("a studio batch submits once and keeps provider job order when results arrive out of order", async () => {
  const gallery = "https://catalog.example/products/gallery.png";
  const t = fixture(undefined, reference, callback, [gallery]);
  await t.connect();
  t.enableBatchGeneration();
  t.setModel({ ...sampleModel, medias: [{ type: "image", max: 2 }],
    parameters: [{ name: "batch_size", type: "number", min: 1, max: 4, default: 1 }] });
  const quote = await t.quote({ reference: undefined, references: [gallery, reference], settings: { batch_size: 2 } });
  assertEquals(quote.credits, 2.5);
  assertEquals(t.requests.filter(({ name }) => name === "generate_image").length, 0);
  assertEquals((await t.json("generate", quote)).status, "running");
  assertEquals((await t.json("job", quote)).status, "running");
  assertEquals((await t.json("job", quote)).outputs, [output, secondOutput]);
  assertEquals(t.requests.filter(({ name }) => name === "generate_image").length, 1);
});

Deno.test("a studio batch reserves and submits every item independently and keeps the reply ordered", async () => {
  const t = fixture();
  await t.connect();
  const quotes = [];
  for (let index = 0; index < 8; index++) quotes.push(await t.quote());
  const items = quotes.map((quote) => ({ id: quote.id, credits: quote.credits as number }));
  assertEquals(t.requests.filter(({ name }) => name === "generate_image").length, 0);

  const gates = t.holdGenerations(8);
  const sending = t.send("generate_batch", { items });
  await Promise.all(gates.map((gate) => gate.entered));
  assertEquals(t.tables.get("curemed_higgsfield_jobs")?.length, 8);
  // A concurrent replay of the same click recovers jobs without resubmitting any reserved quote.
  const replay = await t.send("generate_batch", { items });
  assertEquals((await replay.json()).results.every((result: Row) => result.outcome === "job"), true);
  assertEquals(t.requests.filter(({ name }) => name === "generate_image").length, 8);

  for (let index = gates.length - 1; index >= 0; index--) gates[index].release();
  const reply = await (await sending).json();
  assertEquals(reply.results.map((result: Row) => result.id), items.map((item) => item.id));
  assertEquals(reply.results.every((result: Row) => result.outcome === "job"), true);
  assertEquals(t.requests.filter(({ name }) => name === "generate_image").length, 8);

  // One-row runs are valid, and uppercase IDs normalize to the stored lowercase quote ID.
  const single = await t.quote();
  const singleReply = await t.send("generate_batch", { items: [{ id: single.id.toUpperCase(), credits: single.credits }] });
  assertEquals(await singleReply.json(), {
    results: [{ id: single.id, outcome: "job", job: { id: single.id, status: "running", outputs: [] } }],
  });
  assertEquals(t.requests.filter(({ name }) => name === "generate_image").length, 9);
});

Deno.test("studio batch validates the whole envelope before any reservation or paid call", async () => {
  const t = fixture();
  await t.connect();
  const quotes = [];
  for (let index = 0; index < 8; index++) quotes.push(await t.quote());
  const items = quotes.map((quote) => ({ id: quote.id, credits: quote.credits as number }));
  const paidCalls = () => t.requests.filter(({ name }) => name === "generate_image").length;
  const jobs = () => t.tables.get("curemed_higgsfield_jobs")?.length ?? 0;
  assertEquals(paidCalls(), 0);

  for (const envelope of [
    { items: [] },
    { items: [...items, { id: crypto.randomUUID(), credits: 2.5 }] },
    { items: [...items.slice(0, 7), { ...items[7], credits: null }] },
    { items: [items] },
    { items: items.map((item) => ({ ...item, credits: "2.5" })) },
    { items: items.map((item) => ({ ...item, credits: -1 })) },
    { items: [...items.slice(0, 7), { ...items[7], extra: 1 }] },
    { items: [...items.slice(0, 7), { id: items[7].id }] },
    { items: [{ id: items[0].id.toUpperCase(), credits: 2.5 }, items[0], ...items.slice(2)] },
    { items: [{ id: "not-a-uuid", credits: 2.5 }, ...items.slice(1)] },
    { items, id: items[0].id },
    { items, credits: 2.5 },
  ]) {
    const denied = await t.send("generate_batch", envelope as Row);
    assertEquals(denied.status, 400);
    assertEquals(await denied.json(), { error: "invalid_request" });
  }
  assertEquals(jobs(), 0);
  assertEquals(paidCalls(), 0);

  // Legacy single generates must never carry batch fields.
  assertEquals((await t.json("generate", { id: quotes[0].id, credits: 2.5, items })).error, "invalid_request");
  assertEquals(jobs(), 0);
  assertEquals(paidCalls(), 0);

  // Authentication is checked before the envelope is interpreted.
  const anonymous = await t.send("generate_batch", { items }, null);
  assertEquals(anonymous.status, 403);
  assertEquals(await anonymous.json(), { error: "forbidden" });
  assertEquals(jobs(), 0);
  assertEquals(paidCalls(), 0);
});

Deno.test("batch recovery returns only public job fields after failed receipt writes", async () => {
  const t = fixture();
  await t.connect();
  const { id, credits } = await t.quote();
  t.failReceipts(3);
  const items = [{ id, credits }];
  const expected = { results: [{ id, outcome: "job", job: { id, status: "submitting", outputs: [] } }] };
  assertEquals(await t.json("generate_batch", { items }), expected);
  assertEquals(await t.json("generate_batch", { items }), expected);
  assertEquals(t.requests.filter(({ name }) => name === "generate_image").length, 1);
});

Deno.test("batch refusals stay per item and unexpected failures map to uncertain", async () => {
  const t = fixture();
  await t.connect();
  const ok = await t.quote();
  const mismatched = await t.quote();
  const expired = await t.quote();
  t.tables.get("curemed_higgsfield_quotes")![2].expires_at = new Date(Date.now() - 1000).toISOString();
  const items = [
    { id: ok.id, credits: ok.credits },
    { id: mismatched.id, credits: 999 },
    { id: expired.id, credits: expired.credits },
  ];
  const reply = await t.send("generate_batch", { items });
  assertEquals(await reply.json(), { results: [
    { id: ok.id, outcome: "job", job: { id: ok.id, status: "running", outputs: [] } },
    { id: mismatched.id, outcome: "refused", code: "quote_changed" },
    { id: expired.id, outcome: "refused", code: "quote_expired" },
  ] });
  assertEquals(t.requests.filter(({ name }) => name === "generate_image").length, 1);
  assertEquals(t.tables.get("curemed_higgsfield_jobs")?.length, 1);

  // A database failure outside the definite refusal set stays uncertain with zero paid calls.
  const recovery = fixture();
  await recovery.connect();
  const pair = [await recovery.quote(), await recovery.quote()];
  recovery.databaseFailures.set("curemed_higgsfield_jobs", 503);
  const uncertainReply = await recovery.send("generate_batch", {
    items: pair.map((quote) => ({ id: quote.id, credits: quote.credits })),
  });
  assertEquals(await uncertainReply.json(), { results: [
    { id: pair[0].id, outcome: "uncertain" },
    { id: pair[1].id, outcome: "uncertain" },
  ] });
  assertEquals(recovery.requests.filter(({ name }) => name === "generate_image").length, 0);
  assertEquals(recovery.tables.get("curemed_higgsfield_jobs")?.length, 0);
});

async function withDiagnosticLogs(run: (logs: unknown[][]) => Promise<void>) {
  const logs: unknown[][] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => logs.push(args);
  try {
    await run(logs);
  } finally {
    console.error = original;
  }
}

Deno.test("Clerk OAuth uses UserInfo to bind the exact subject and the access token to list models", async () => {
  const t = fixture();
  t.useClerk();
  t.disableRefresh();
  const sub = "  Opaque:Subject/01  ";
  t.setClerkClaims({ sub, iss: clerkIssuer, email: diagnosticSecret });
  await withDiagnosticLogs(async (logs) => {
    await t.connect();
    assertEquals(t.providerUrls, [
      "https://mcp.higgsfield.ai/.well-known/oauth-protected-resource",
      "https://higgsfield.ai/.well-known/oauth-authorization-server/_clerk",
      clerkMetadata.registration_endpoint,
      clerkMetadata.token_endpoint,
      clerkIssuer + "/oauth/userinfo",
    ]);
    const binding = t.tables.get("curemed_higgsfield_connection")![0];
    assert(!String(binding.sealed).includes(sub));
    const credential = await (await vault(btoa("x".repeat(32)))).open<Connection>(String(binding.sealed), String(binding.connection_id));
    assertEquals(credential.identity, { source: "clerk_userinfo", id: sub });
    assertEquals(credential.profileId, undefined);
    assert(!JSON.stringify(credential).includes(diagnosticSecret));
    assertEquals(await t.json("models"), { items: [{ id: sampleModel.id, name: sampleModel.name }], next: "page-2" });
    assertEquals(t.requests.map(({ name }) => name), ["models_list"]);
    assertEquals(t.oauthCalls.length, 1);
    assertEquals(logs, []);
  });
});

Deno.test("Clerk UserInfo failures consume state without saving a connection or leaking provider data", async () => {
  const cases: [() => Response, number | null, string][] = [
    [() => new Response(diagnosticSecret, { status: 401 }), 401, "provider_unavailable"],
    [() => new Response(null, { status: 302, headers: { Location: diagnosticSecret } }), 302, "provider_unavailable"],
    [() => { throw new TypeError(diagnosticSecret); }, null, "provider_unavailable"],
    [() => new Response(diagnosticSecret), 200, "provider_unavailable"],
    ...[
      { email: diagnosticSecret },
      { sub: "" },
      { sub: " \t " },
      { sub: 123 },
      { sub: "profile-1", iss: clerkIssuer + "/" },
      { sub: "profile-1", iss: null },
      { sub: "profile-1", error: diagnosticSecret },
    ].map((claims): [() => Response, number, string] => [
      () => Response.json(claims), 200, "account_identity_unverified",
    ]),
  ];
  await withDiagnosticLogs(async (logs) => {
    for (const [reply, status, error] of cases) {
      const t = fixture();
      t.useClerk();
      t.providerReplies.set("userinfo", reply);
      const pending = await t.start();
      const original = await t.snapshot();
      const response = await t.send("finish", pending);
      assertEquals(response.status, error === "provider_unavailable" ? 502 : 400);
      assertEquals(await response.json(), { error });
      assertEquals(logs.splice(0), [[{ stage: "clerk_userinfo", status }]]);
      assertEquals(await t.snapshot(), original);
      assertEquals(t.connectionWrites(), 0);
      assertEquals(t.providerUrls.slice(3), [clerkMetadata.token_endpoint, clerkIssuer + "/oauth/userinfo"]);
      assertEquals((await t.json("finish", pending)).error, "oauth_failed");
      assertEquals(t.oauthCalls.length, 1);
      logs.length = 0;
    }
  });
});

Deno.test("Open jobs can be reauthorized only with the same exact identity source and ID", async () => {
  await withDiagnosticLogs(async () => {
    for (const initiallyClerk of [true, false]) {
      const t = fixture();
      t.useClerk(initiallyClerk);
      t.disableRefresh();
      await t.connect();
      const quote = await t.quote();
      assertEquals((await t.json("generate", quote)).status, "running");
      const original = await t.snapshot();
      const binding = t.tables.get("curemed_higgsfield_connection")![0];
      const sealed = binding.sealed;

      t.useClerk(!initiallyClerk);
      assertEquals((await t.json("finish", await t.start())).error, "jobs_require_connection");
      assertEquals(await t.snapshot(), original);
      assertEquals(binding.sealed, sealed);

      t.useClerk(initiallyClerk);
      if (initiallyClerk) {
        t.setClerkClaims({ sub: "profile-1 ", email: "shared@example.test" });
        assertEquals((await t.json("finish", await t.start())).error, "jobs_require_connection");
        assertEquals(await t.snapshot(), original);
        assertEquals(binding.sealed, sealed);
        t.setClerkClaims({ sub: "profile-1", email: "changed@example.test" });
      }
      assertEquals(await t.json("finish", await t.start()), { connected: true, connectionId: original.expectedConnectionId });
      assert((await t.snapshot()).expectedGeneration !== original.expectedGeneration);
      assertEquals((await t.json("job", { id: quote.id })).status, "running");
    }
  });
});

Deno.test("OAuth finish diagnostics include a reason only for failed MCP profile requests", async () => {
  const httpFailure = (status: number) => () => new Response(diagnosticSecret, {
    status, headers: { "mcp-session-id": diagnosticSecret },
  });
  const transportFailure = () => { throw new Error(diagnosticSecret); };
  const cases = [
    ["exchange", httpFailure(429), "token_exchange", 429],
    ["exchange", transportFailure, "token_exchange", null],
    ["exchange", () => Response.json({ error: diagnosticSecret }), "token_exchange", 200],
    ["initialize", transportFailure, "mcp_initialize", null],
    ["initialize", httpFailure(503), "mcp_initialize", 503],
    ["notifications/initialized", httpFailure(403), "mcp_initialized", 403],
    ["notifications/initialized", transportFailure, "mcp_initialized", null],
    ["get_profile", httpFailure(502), "mcp_profile", 502, "transport"],
    ["get_profile", () => new Response(diagnosticSecret), "mcp_profile", 200, "malformed_envelope"],
  ] as const;
  await withDiagnosticLogs(async (logs) => {
    for (const [request, reply, stage, status, reason] of cases) {
      const t = fixture();
      const pending = await t.start();
      t.providerReplies.set(request, reply);
      const response = await t.send("finish", pending);
      assertEquals(response.status, 502);
      assertEquals(await response.json(), { error: "provider_unavailable" });
      assertEquals(logs.splice(0), [[{ stage, status, ...(reason && { reason }) }]]);
      assertEquals(t.oauthCalls.length, 1);
    }
  });
});

function profileRpc(id: unknown, fields: Row) {
  return { jsonrpc: "2.0", id, ...fields };
}

function profileText(payload: unknown) {
  return { type: "text", text: JSON.stringify(payload) };
}

function profileSse(...messages: Row[]) {
  return new Response(messages.map((message) => "data: " + JSON.stringify(message) + "\r\n\r\n").join(""), {
    headers: { "Content-Type": "text/event-stream", "MCP-Session-Id": diagnosticSecret },
  });
}

Deno.test("OAuth finish accepts supported profile formats and stores the exact opaque ID", async () => {
  const identity = { id: "  profile:opaque/string-01  ", email: diagnosticSecret };
  const results = [
    identity,
    { structuredContent: identity },
    { structuredContent: identity, content: [123, true, null, "note"].map(profileText) },
    { content: [profileText(identity)] },
    { structuredContent: { result: identity }, content: [profileText(identity)] },
    { structuredContent: {}, content: [profileText(identity)] },
    { content: [{ type: "text", text: "Profile details" }, profileText({ result: identity })] },
  ];
  const replies: ((id: number) => Response)[] = results.map((result) =>
    (id) => Response.json(profileRpc(id, { result }))
  );
  replies.push((id) => profileSse(
    profileRpc(id + 1, { result: { id: diagnosticSecret } }),
    profileRpc(id, { result: { structuredContent: identity } }),
  ));

  await withDiagnosticLogs(async (logs) => {
    for (const reply of replies) {
      const t = fixture();
      const pending = await t.start();
      t.setProfileReply(reply);
      const response = await t.json("finish", pending);
      assertEquals(response, { connected: true, connectionId: (await t.snapshot()).expectedConnectionId });
      const binding = t.tables.get("curemed_higgsfield_connection")![0];
      const credential = await (await vault(btoa("x".repeat(32)))).open<{ profileId: string }>(
        String(binding.sealed), String(binding.connection_id),
      );
      assertEquals(credential.profileId, identity.id);
      assertEquals(t.connectionWrites(), 1);
    }
    assertEquals(logs, []);
  });
});

Deno.test("OAuth finish rejects invalid profile replies without saving, leaking data, or releasing consumed state", async () => {
  const identity = { id: diagnosticSecret };
  const rpcError = { code: -32601, message: diagnosticSecret, data: identity };
  const cases: [string, (id: number) => Response][] = [
    ["method_not_found", (id) => Response.json(profileRpc(id, { error: rpcError }))],
    ["rpc_error", (id) => Response.json(profileRpc(id, { error: { ...rpcError, code: -32000 } }))],
    ["malformed_envelope", (id) => Response.json(profileRpc(id, { error: rpcError, result: identity }))],
    ["malformed_envelope", (id) => Response.json(profileRpc(id, { result: identity, jsonrpc: "1.0" }))],
    ["malformed_envelope", (id) => Response.json(profileRpc(String(id), { result: identity }))],
    ["malformed_envelope", (id) => profileSse(profileRpc(id + 1, { result: identity }))],
    ["malformed_envelope", (id) => profileSse(
      profileRpc(id, { result: identity }), profileRpc(id, { result: { id: "other" } }),
    )],
  ];
  for (const [reason, result] of [
    ["tool_error", { isError: true, structuredContent: identity }],
    ["tool_error", { content: [profileText({ ...identity, error: diagnosticSecret, submitted: false })] }],
    ["malformed_envelope", { ...identity, content: diagnosticSecret }],
    ["malformed_payload", { ...identity, content: [] }],
    ["malformed_payload", { content: [123, true, null].map(profileText) }],
    ["conflicting_identity", { structuredContent: identity, content: [profileText(false), profileText({ id: "other" })] }],
    ["malformed_payload", { structuredContent: identity, content: [{ type: "text", text: "{" + diagnosticSecret }] }],
    ["malformed_payload", { structuredContent: { ...identity, result: { id: "other" } } }],
    ["conflicting_identity", { ...identity, structuredContent: { id: "other" } }],
    ["conflicting_identity", { structuredContent: identity, content: [profileText({ id: "other" })] }],
    ["conflicting_identity", { content: [profileText(identity), profileText({ id: "other" })] }],
  ] as const) cases.push([reason, (id) => Response.json(profileRpc(id, { result }))]);

  await withDiagnosticLogs(async (logs) => {
    for (const [reason, reply] of cases) {
      const t = fixture();
      await t.connect();
      const binding = structuredClone(t.tables.get("curemed_higgsfield_connection"));
      const pending = await t.start();
      t.setProfileReply(reply);
      const response = await t.send("finish", pending);
      assertEquals(response.status, 502);
      assertEquals(await response.json(), { error: "provider_unavailable" });
      assertEquals(logs.splice(0), [[{ stage: "mcp_profile", status: 200, reason }]]);
      assertEquals(t.tables.get("curemed_higgsfield_connection"), binding);
      assertEquals(t.connectionWrites(), 1);
      assertEquals(await t.json("finish", pending), { error: "oauth_failed" });
      assertEquals(logs.splice(0), [[{ stage: "state_consume", status: 200 }]]);
      assertEquals(t.oauthCalls.length, 2);
    }
  });
});

Deno.test("OAuth finish diagnostics distinguish local and database failures", async () => {
  await withDiagnosticLogs(async (logs) => {
    const invalid = fixture();
    assertEquals((await invalid.json("finish")).error, "oauth_failed");
    assertEquals(logs.splice(0), [[{ stage: "state_consume", status: null }]]);

    const missing = fixture();
    const attempt = await missing.start();
    missing.tables.get("curemed_higgsfield_states")!.length = 0;
    assertEquals((await missing.json("finish", attempt)).error, "oauth_failed");
    assertEquals(logs.splice(0), [[{ stage: "state_consume", status: 200 }]]);

    const changed = fixture();
    const stale = await changed.start();
    changed.tables.get("curemed_higgsfield_connection")![0].generation = crypto.randomUUID();
    assertEquals((await changed.json("finish", stale)).error, "connection_changed");
    assertEquals(logs.splice(0), [[{ stage: "binding_read", status: 200 }]]);

    const reconnect = fixture();
    await reconnect.connect();
    const retry = await reconnect.start();
    reconnect.tables.get("curemed_higgsfield_connection")![0].sealed = diagnosticSecret;
    assertEquals((await reconnect.json("finish", retry)).error, "provider_unavailable");
    assertEquals(logs.splice(0), [[{ stage: "open_or_config", status: null }]]);

    const corrupt = fixture();
    const pending = await corrupt.start();
    corrupt.tables.get("curemed_higgsfield_states")![0].sealed = diagnosticSecret;
    assertEquals((await corrupt.json("finish", pending)).error, "provider_unavailable");
    assertEquals(logs.splice(0), [[{ stage: "open_or_config", status: null }]]);

    const profile = fixture();
    profile.setProfile({ email: diagnosticSecret });
    assertEquals((await profile.json("finish", await profile.start())).error, "account_identity_unverified");
    assertEquals(logs.splice(0), [[{ stage: "profile_validation", status: null }]]);

    const seal = fixture();
    const unsealed = await seal.start();
    const encrypt = crypto.subtle.encrypt;
    crypto.subtle.encrypt = () => Promise.reject(new Error(diagnosticSecret));
    try {
      assertEquals((await seal.json("finish", unsealed)).error, "provider_unavailable");
      assertEquals(logs.splice(0), [[{ stage: "seal", status: null }]]);
    } finally {
      crypto.subtle.encrypt = encrypt;
    }

    for (const [target, stage, status] of [
      ["curemed_higgsfield_states", "state_consume", 503],
      ["curemed_higgsfield_connection", "binding_read", 0],
      ["curemed_higgsfield_change_connection", "save", 409],
    ] as const) {
      const t = fixture();
      const pending = await t.start();
      t.databaseFailures.set(target, status);
      assertEquals((await t.json("finish", pending)).error, "provider_unavailable");
      assertEquals(logs.splice(0), [[{ stage, status: status || null }]]);
    }
  });
});

Deno.test("successful OAuth finish and rejected requests emit no diagnostics", async () => {
  await withDiagnosticLogs(async (logs) => {
    const t = fixture();
    await t.connect();
    assertEquals((await t.send("finish", {}, null)).status, 403);
    assertEquals((await t.json("invalid-action")).error, "invalid_request");
    assertEquals((await t.send("models", {}, null)).status, 403);
    assertEquals((await t.json("models", { after: false })).error, "invalid_request");
    assertEquals(logs, []);
  });
});

Deno.test("image catalog accepts direct, structured and text results over JSON and SSE", async () => {
  await withDiagnosticLogs(async (logs) => {
    const t = fixture();
    await t.connect();
    const forms = [
      (id: unknown, payload: Row) => Response.json(profileRpc(id, { result: payload })),
      (id: unknown, payload: Row) => Response.json(profileRpc(id, { result: { structuredContent: null, content: [profileText(payload)] } })),
      (id: unknown, payload: Row) => Response.json(profileRpc(id, { result: { structuredContent: { result: payload } } })),
      (id: unknown, payload: Row) => profileSse(
        profileRpc(99, { result: { error: diagnosticSecret } }),
        profileRpc(id, { result: { content: [
          { type: "text", text: "Image catalog" }, profileText(null), profileText(false), profileText(2),
          profileText("annotation"), profileText({ result: payload }),
        ] } }),
      ),
      (id: unknown, payload: Row) => profileSse(profileRpc(id, {
        result: { structuredContent: payload, content: [profileText(Object.fromEntries(Object.entries(payload).reverse()))] },
      })),
    ];
    for (const reply of forms) {
      t.providerReplies.set("models_list", (id) => reply(id, { items: [sampleModel], next_page_token: "next" }));
      t.providerReplies.set("models_get", (id) => reply(id, sampleModel));
      assertEquals(await t.json("models"), { items: [{ id: sampleModel.id, name: sampleModel.name }], next: "next" });
      assertEquals(await t.json("model", { model: sampleModel.id }), modelSpec(sampleModel, sampleModel.id));
    }
    assertEquals(logs, []);
  });
});

Deno.test("catalog diagnostics isolate connection faults from refusals and estimate failures", async () => {
  await withDiagnosticLogs(async (logs) => {
    const t = fixture();
    assertEquals((await t.json("models")).error, "not_connected");
    await t.connect();
    t.providerReplies.set("estimate_image_cost", () => new Response(diagnosticSecret, { status: 503 }));
    assertEquals((await t.quote()).error, "provider_unavailable");
    assertEquals(logs.splice(0), [[{ stage: "quote_estimate", status: null, reason: "http_error" }]]);
    t.tables.get("curemed_higgsfield_connection")![0].sealed = diagnosticSecret;
    assertEquals((await t.json("models")).error, "provider_unavailable");
    assertEquals(logs, [[{ stage: "catalog_connection", status: null, reason: "connection_failed" }]]);
  });
});

Deno.test("a failed reference import stops the quote before any estimate and logs only fixed values", async () => {
  const toolReply = (result: Row) => (id?: number) => Response.json({ jsonrpc: "2.0", id, result });
  const failures = [
    [() => new Response(diagnosticSecret, { status: 503 }), "http_error"],
    [() => { throw new Error(diagnosticSecret); }, "transport"],
    [toolReply({ isError: true, content: [{ type: "text", text: diagnosticSecret }] }), "tool_error"],
    [toolReply({ content: [{ type: "text", text: JSON.stringify({ media_id: diagnosticSecret }) }] }), "invalid_media_id"],
    [(id?: number) => Response.json({ jsonrpc: "2.0", id, error: { code: -32000, message: diagnosticSecret } }), "invalid_response"],
    [toolReply({ structuredContent: {} }), "malformed_payload"],
  ] as const;
  for (const [reply, reason] of failures) {
    await withDiagnosticLogs(async (logs) => {
      const t = fixture();
      await t.connect();
      t.providerReplies.set("media_import_url", reply);
      assertEquals((await t.quote()).error, "provider_unavailable");
      assertEquals(t.requests.filter((call) => call.name === "estimate_image_cost"), []);
      assertEquals(logs, [[{ stage: "quote_media_import", status: null, reason }]]);
    });
  }
});

Deno.test("one failed import among several references stops the quote", async () => {
  const gallery = "https://catalog.example/products/gallery.png";
  await withDiagnosticLogs(async (logs) => {
    const t = fixture(undefined, reference, callback, [gallery]);
    await t.connect();
    t.setModel({ ...sampleModel, medias: [{ type: "image", max: 2 }] });
    let imports = 0;
    t.providerReplies.set("media_import_url", (id?: number) => ++imports === 2
      ? new Response(diagnosticSecret, { status: 503 })
      : Response.json({ jsonrpc: "2.0", id, result: { structuredContent: { media_id: imported(gallery) } } }));
    assertEquals((await t.quote({ reference: undefined, references: [gallery, reference] })).error, "provider_unavailable");
    assertEquals(imports, 2);
    assertEquals(t.requests.filter((call) => call.name === "estimate_image_cost"), []);
    assertEquals(logs, [[{ stage: "quote_media_import", status: null, reason: "http_error" }]]);
  });
});

Deno.test("an estimate tool error logs its fixed reason", async () => {
  await withDiagnosticLogs(async (logs) => {
    const t = fixture();
    await t.connect();
    t.providerReplies.set("estimate_image_cost", (id?: number) => Response.json({ jsonrpc: "2.0", id, result: {
      isError: true, content: [{ type: "text", text: diagnosticSecret }],
    } }));
    assertEquals((await t.quote()).error, "provider_unavailable");
    assertEquals(logs, [[{ stage: "quote_estimate", status: null, reason: "tool_error" }]]);
  });
});

Deno.test("repeat quotes in one connection import a given image once and reuse its media ID", async () => {
  const t = fixture();
  await t.connect();
  await t.quote();
  await t.quote();
  assertEquals(t.requests.filter(({ name }) => name === "media_import_url").length, 1);
  assertEquals(t.requests.filter(({ name }) => name === "estimate_image_cost").map(({ args }) => (args.params as Row).medias), [
    [{ role: "image", value: imported(reference) }],
    [{ role: "image", value: imported(reference) }],
  ]);
});

Deno.test("a failed estimate drops cached media IDs so the next quote imports them again", async () => {
  await withDiagnosticLogs(async (logs) => {
    const t = fixture();
    await t.connect();
    t.providerReplies.set("estimate_image_cost", () => new Response("x", { status: 503 }));
    assertEquals((await t.quote()).error, "provider_unavailable");
    t.providerReplies.delete("estimate_image_cost");
    assertEquals((await t.quote()).credits, 2.5);
    assertEquals(t.requests.filter(({ name }) => name === "media_import_url").length, 2);
    // The estimate failure is logged exactly once; the retry stays silent.
    assertEquals(logs, [[{ stage: "quote_estimate", status: null, reason: "http_error" }]]);
  });
});

Deno.test("reconnecting or another connection binding never reuses cached media IDs", async () => {
  const t = fixture();
  await t.connect();
  await t.quote();
  const imports = () => t.requests.filter(({ name }) => name === "media_import_url");
  // The fixture issues a fresh binding generation and connection ID on every completed OAuth.
  await t.connect();
  assertEquals((await t.quote()).credits, 2.5);
  assertEquals(imports().length, 2);
  // Pointing the stored binding at a new generation (another account or rebind) must not share IDs either.
  t.tables.get("curemed_higgsfield_connection")![0].generation = crypto.randomUUID();
  assertEquals((await t.quote()).credits, 2.5);
  assertEquals(imports().length, 3);
});

Deno.test("a quote with a stale cached media ID re-imports and retries the estimate once", async () => {
  await withDiagnosticLogs(async (logs) => {
    const t = fixture();
    await t.connect();
    await t.quote();
    let estimates = 0;
    t.providerReplies.set("estimate_image_cost", (id?: number) => ++estimates === 1
      ? new Response("x", { status: 503 })
      : Response.json({ jsonrpc: "2.0", id, result: { structuredContent: { quote_ref: "quote:test", cost: { credits_exact: 2.5 } } } }));
    assertEquals((await t.quote()).credits, 2.5);
    assertEquals(estimates, 2);
    assertEquals(t.requests.filter(({ name }) => name === "media_import_url").length, 2);
    assertEquals(logs, []);
  });
});

Deno.test("a rejected generation forgets cached media IDs for that binding", async () => {
  const t = fixture();
  await t.connect();
  t.rejectGeneration();
  assertEquals((await t.json("generate", await t.quote())).status, "failed");
  await t.quote();
  assertEquals(t.requests.filter(({ name }) => name === "media_import_url").length, 2);
});

Deno.test("a partial import failure keeps the imported IDs cached and retries only the missing image", async () => {
  const gallery = "https://catalog.example/products/gallery.png";
  const t = fixture(undefined, reference, callback, [gallery]);
  await t.connect();
  t.setModel({ ...sampleModel, medias: [{ type: "image", max: 2 }] });
  const references = { reference: undefined, references: [gallery, reference] };
  const imports = () => t.requests.filter(({ name }) => name === "media_import_url").map(({ args }) => args.url);
  t.providerReplies.set("media_import_url", (id?: number) => imports().length === 1
    ? new Response("x", { status: 503 })
    : Response.json({ jsonrpc: "2.0", id, result: { structuredContent: { media_id: imported(String(imports().at(-1))) } } }));
  assertEquals((await t.quote(references)).error, "provider_unavailable");
  t.providerReplies.delete("media_import_url");
  assertEquals((await t.quote(references)).credits, 2.5);
  const calls = imports();
  assertEquals(calls.length, 3);
  assertEquals(calls[2], calls[0]);
  assertEquals(t.requests.filter(({ name }) => name === "estimate_image_cost").map(({ args }) => (args.params as Row).medias), [
    [{ role: "image", value: imported(gallery) }, { role: "image", value: imported(reference) }],
  ]);
});

Deno.test("cached media IDs expire after six hours and their images are imported again", async () => {
  const t = fixture();
  await t.connect();
  await t.quote();
  const realNow = Date.now;
  // Jump past the six-hour media TTL instead of waiting for it.
  Date.now = () => realNow() + 7 * 60 * 60 * 1000;
  try {
    assertEquals((await t.quote()).credits, 2.5);
  } finally {
    Date.now = realNow;
  }
  assertEquals(t.requests.filter(({ name }) => name === "media_import_url").length, 2);
});

Deno.test("image catalog rejects ambiguous replies and reports fixed diagnostics", async () => {
  const result = { items: [sampleModel] };
  const reply = (id: unknown, fields: Row) => Response.json(profileRpc(id, fields));
  const failures = [
    ["initialize", (id?: number) => reply(id, { error: { code: -32601, message: diagnosticSecret } }), "catalog_mcp_initialize", 200, "method_not_found"],
    ["initialize", (id?: number) => reply(id, { error: { code: -32000, message: diagnosticSecret } }), "catalog_mcp_initialize", 200, "rpc_error"],
    ["initialize", (id?: number) => reply(String(id), { result: {} }), "catalog_mcp_initialize", 200, "malformed_envelope"],
    ["models_list", (id?: number) => reply(id, { result: { structuredContent: null } }), "models_list", 200, "malformed_payload"],
    ["initialize", () => new Response(diagnosticSecret, { status: 403 }), "catalog_mcp_initialize", 403, "transport"],
    ["notifications/initialized", () => new Response(diagnosticSecret, { status: 503 }), "catalog_mcp_initialized", 503, "transport"],
    ["models_list", () => { throw new Error(diagnosticSecret); }, "models_list", null, "transport"],
    ["models_list", (id?: number) => reply(String(id), { result }), "models_list", 200, "malformed_envelope"],
    ["models_list", (id?: number) => reply(id, { result, jsonrpc: "1.0" }), "models_list", 200, "malformed_envelope"],
    ["models_list", (id?: number) => profileSse(profileRpc(id, { result }), profileRpc(id, { result })), "models_list", 200, "malformed_envelope"],
    ["models_list", (id?: number) => reply(id, { result: { structuredContent: result, content: [
      profileText({ error: diagnosticSecret, submitted: false }),
    ] } }), "models_list", 200, "tool_error"],
    ["models_list", (id?: number) => reply(id, { result: { structuredContent: result, content: [
      { type: "text", text: "{" + diagnosticSecret },
    ] } }), "models_list", 200, "malformed_payload"],
    ["models_list", (id?: number) => reply(id, { result: { structuredContent: result, content: [
      profileText({ items: [] }),
    ] } }), "models_list", 200, "conflicting_payload"],
    ["models_list", (id?: number) => reply(id, { result: { ...result, structuredContent: result } }), "models_list", 200, "malformed_envelope"],
    ["models_list", (id?: number) => reply(id, { result: { items: diagnosticSecret } }), "models_list", 200, "invalid_catalog_schema"],
    ["models_get", (id?: number) => reply(id, { result: { ...sampleModel, id: "other_model" } }), "models_get", 200, "invalid_catalog_schema", 400],
    ["models_get", (id?: number) => reply(id, { result: { ...sampleModel, parameters: [{ name: "prompt", type: "string" }] } }), "models_get", 200, "invalid_catalog_schema", 400],
  ] as const;
  await withDiagnosticLogs(async (logs) => {
    const t = fixture();
    await t.connect();
    for (const [request, response, stage, status, reason, publicStatus = 502] of failures) {
      t.providerReplies.set(request, response);
      const result = request === "models_get" ? await t.send("model", { model: sampleModel.id }) : await t.send("models");
      assertEquals(result.status, publicStatus);
      assertEquals(await result.json(), { error: publicStatus === 400 ? "invalid_model" : "provider_unavailable" });
      assertEquals(logs.splice(0), [[{ stage, status, reason }]]);
      t.providerReplies.delete(request);
    }
  });
});

Deno.test("overlapping OAuth finishes keep their diagnostic stage and status request-local", async () => {
  await withDiagnosticLogs(async (logs) => {
    const t = fixture();
    const first = await t.start();
    const second = await t.start("admin-two");
    const profile = t.pause("get_profile");
    t.providerReplies.set("get_profile", () => { throw new Error(diagnosticSecret); });
    const firstResponse = t.json("finish", first);
    try {
      await Promise.race([
        profile.entered,
        firstResponse.then(() => { throw new Error("First finish did not reach the profile request"); }),
      ]);
      t.providerReplies.set("exchange", () => new Response(diagnosticSecret, { status: 429 }));
      assertEquals((await t.json("finish", second, "admin-two")).error, "provider_unavailable");
    } finally {
      profile.release();
      await firstResponse;
    }
    assertEquals((await firstResponse).error, "provider_unavailable");
    assertEquals(logs, [[{ stage: "token_exchange", status: 429 }], [{ stage: "mcp_profile", status: null, reason: "transport" }]]);
    assertEquals(t.oauthCalls.length, 2);
  });
});

Deno.test("OAuth state belongs to one owner and is consumed once", async () => {
  const t = fixture();
  const pending = await t.start();
  assertEquals((await t.json("finish", pending, "admin-two")).error, "oauth_failed");
  assertEquals((await t.json("finish", pending)).connected, true);
  assertEquals((await t.json("finish", pending)).error, "oauth_failed");
  assertEquals(t.oauthCalls.length, 1);
});

Deno.test("expired OAuth state is rejected before token exchange", async () => {
  const t = fixture();
  const pending = await t.start();
  t.tables.get("curemed_higgsfield_states")![0].expires_at = new Date(Date.now() - 1000).toISOString();
  assertEquals((await t.json("finish", pending)).error, "oauth_failed");
  assertEquals(t.oauthCalls.length, 0);
});

Deno.test("expired quote is rejected before reserving or charging for a job", async () => {
  const t = fixture();
  await t.connect();
  const quote = await t.quote();
  t.tables.get("curemed_higgsfield_quotes")![0].expires_at = new Date(Date.now() - 1000).toISOString();
  assertEquals((await t.json("generate", quote)).error, "quote_expired");
  assertEquals(t.tables.get("curemed_higgsfield_jobs")?.length, 0);
  assertEquals(t.requests.filter((request) => request.name === "generate_image").length, 0);
});

Deno.test("job status recovers after an active refresh lease expires without another generation", async () => {
  const t = fixture();
  await t.connect();
  const quote = await t.quote();
  await t.json("generate", quote);
  const stored = t.tables.get("curemed_higgsfield_connection")![0];
  const crypt = await vault(btoa("x".repeat(32)));
  const connection = await crypt.open<{ tokens: { expires: number } }>(String(stored.sealed), String(stored.connection_id));
  connection.tokens.expires = Date.now() - 1000;
  stored.sealed = await crypt.seal(connection, String(stored.connection_id));
  stored.refresh_until = new Date(Date.now() + 30_000).toISOString();
  assertEquals((await t.json("job", { id: quote.id })).error, "refresh_in_progress");
  assertEquals(t.oauthCalls.length, 2);
  stored.refresh_until = new Date(Date.now() - 1000).toISOString();
  assertEquals((await t.json("job", { id: quote.id })).status, "running");
  assertEquals(t.oauthCalls.length, 3);
  assertEquals(t.requests.filter((request) => request.name === "generate_image").length, 1);
});

Deno.test("one required image descriptor accepts exactly one of its alternative roles", async () => {
  const t = fixture();
  await t.connect();
  t.setModel({ ...sampleModel, medias: [
    { type: "image", roles: ["image_references", "image", "end_image"], min: 1, max: 2 },
    { type: "image", roles: ["start_image"], min: 0, max: 1 },
  ] });
  assertEquals((await t.json("model", { model: sampleModel.id })).referenceRoles, [
    { role: "image", required: true, min: 1, max: 2 }, { role: "end_image", required: true, min: 1, max: 2 },
  ]);
  assertEquals((await t.quote({ reference: undefined })).error, "invalid_reference");
  assertEquals((await t.quote({ role: "start_image" })).error, "invalid_reference");
  assertEquals((await t.quote()).credits, 2.5);
  assertEquals((await t.quote({ role: "end_image" })).credits, 2.5);
});

Deno.test("unsupported required media is visible in model details and never reaches estimation", async () => {
  const t = fixture();
  await t.connect();
  for (const medias of [
    [{ type: "video", required: true }],
    [{ name: "medias", type: "video", roles: ["image_references"], required: true }],
    [{ type: "image", min: 1, max: 0 }],
    [{ type: "image", roles: ["mask"], required: true }],
    [{ name: "medias", type: "image", roles: ["video_references"], required: true }],
    [{ type: "image", min: "1" }],
    [{ type: "image", roles: "image" }],
    [{ type: "image", required: "true" }],
    [{ type: "image", required: true }, { type: "image", roles: ["end_image"], min: 1 }],
  ]) {
    t.setModel({ ...sampleModel, medias });
    assertEquals((await t.json("model", { model: sampleModel.id })).unsupportedReference, true);
    assertEquals((await t.quote()).error, "unsupported_reference");
  }
  t.setModel({ ...sampleModel, medias: [{ type: "image", max: 0 }, { type: "video", min: 0 }] });
  assertEquals((await t.json("model", { model: sampleModel.id })).referenceRoles, []);
  assertEquals((await t.quote()).error, "invalid_reference");
  assertEquals(t.requests.filter((request) => request.name === "estimate_image_cost").length, 0);
});

Deno.test("an invalid model descriptor and a provider outage return distinct errors", async () => {
  const t = fixture();
  await t.connect();
  t.setModel({ ...sampleModel, output_type: "video" });
  assertEquals((await t.json("model", { model: sampleModel.id })).error, "invalid_model");
  t.modelUnavailable();
  const result = await t.send("model", { model: sampleModel.id });
  assertEquals(result.status, 502);
  assertEquals(await result.json(), { error: "provider_unavailable" });
  assertEquals((await t.quote()).error, "provider_unavailable");
});

Deno.test("vault binds ciphertext to the state or connection identifier", async () => {
  const crypt = await vault(btoa("x".repeat(32)));
  const value = await crypt.seal({ token: "example" }, "connection-one");
  assertEquals(await crypt.open(value, "connection-one"), { token: "example" });
  await assertRejects(() => crypt.open(value, "connection-two"));
});

Deno.test("catalog recovers list and detail through models_explore when legacy tools fail", async () => {
  await withDiagnosticLogs(async (logs) => {
    const t = fixture();
    await t.connect();
    const rpcError = (code: number) => (id?: number) => Response.json(profileRpc(id, {
      error: { code, message: diagnosticSecret },
    }));
    const rpcTool = (payload: unknown) => (id?: number) => Response.json(profileRpc(id, {
      result: { content: [profileText(payload)] },
    }));
    t.providerReplies.set("models_list", rpcError(-32601));
    t.providerReplies.set("models_explore", rpcTool({
      items: [sampleModel, { id: "video_model", output_type: "video" }],
      next_page_token: "page-2",
      has_more: true,
    }));
    assertEquals(await t.json("models"), {
      items: [{ id: sampleModel.id, name: sampleModel.name }],
      next: "page-2",
    });
    const catalogRequests = () => t.requests.filter(({ name }) =>
      name === "models_list" || name === "models_explore" || name === "models_get");
    assertEquals(catalogRequests().map(({ name }) => name), ["models_list", "models_explore"]);
    assertEquals(catalogRequests()[1].args, { action: "list", type: "image", limit: 100 });

    t.providerReplies.set("models_explore", rpcTool({
      items: [{ ...sampleModel, id: "next_model" }],
      next_page_token: "",
      has_more: false,
    }));
    assertEquals(await t.json("models", { after: "page-2" }), {
      items: [{ id: "next_model", name: sampleModel.name }],
      next: null,
    });
    assertEquals(catalogRequests()[3].args, { action: "list", type: "image", limit: 100, after: "page-2" });

    t.providerReplies.set("models_get", rpcError(-32000));
    t.providerReplies.set("models_explore", rpcTool({
      items: [sampleModel],
      next_page_token: "",
      has_more: false,
    }));
    assertEquals(await t.json("model", { model: sampleModel.id }), modelSpec(sampleModel, sampleModel.id));
    assertEquals(catalogRequests().slice(4).map(({ name }) => name), ["models_get", "models_explore"]);
    assertEquals(t.requests.filter(({ name }) =>
      name === "estimate_image_cost" || name === "generate_image").length, 0);
    assertEquals(logs, []);
  });
});

Deno.test("catalog discovery failures report fixed redacted reasons", async () => {
  await withDiagnosticLogs(async (logs) => {
    const rpcError = (code: number) => (id?: number) => Response.json(profileRpc(id, {
      error: { code, message: diagnosticSecret },
    }));
    const rpcResult = (result: Row) => (id?: number) => Response.json(profileRpc(id, { result }));
    const tool = (name: string, inputSchema: Row) => ({ name, inputSchema });
    const listSchema = {
      type: "object",
      properties: {
        type: { type: "string", enum: ["image"] },
        limit: { type: "integer", minimum: 1, maximum: 100 },
      },
      required: ["type", "limit"],
    };
    const cases: [Record<string, (id?: number) => Response>, string, number, string][] = [
      [
        {
          models_list: rpcError(-32602),
          models_explore: rpcError(-32601),
          "tools/list": rpcResult({ tools: [tool("models.list", listSchema)] }),
          "models.list": rpcError(-32602),
        },
        "catalog_alias_retry", 200, "invalid_params",
      ],
      [
        {
          models_list: rpcError(-32601),
          models_explore: rpcError(-32601),
          "tools/list": rpcResult({ tools: [tool("models.list", listSchema)] }),
          "models.list": rpcError(-32000),
        },
        "catalog_alias_retry", 200, "rpc_error",
      ],
      [
        {
          models_list: rpcError(-32601),
          models_explore: rpcError(-32601),
          "tools/list": rpcResult({ tools: [] }),
        },
        "catalog_mcp_discovery", 200, "tool_absent",
      ],
      [
        {
          models_list: rpcError(-32601),
          models_explore: rpcError(-32601),
          "tools/list": rpcError(-32601),
        },
        "catalog_mcp_discovery", 200, "discovery_method_not_found",
      ],
      [
        {
          models_list: rpcError(-32601),
          models_explore: rpcError(-32601),
          "tools/list": rpcError(-32000),
        },
        "catalog_mcp_discovery", 200, "discovery_rpc_error",
      ],
      [
        {
          models_list: rpcError(-32601),
          models_explore: rpcError(-32601),
          "tools/list": () => new Response(diagnosticSecret, { status: 503 }),
        },
        "catalog_mcp_discovery", 503, "discovery_transport",
      ],
      [
        {
          models_list: rpcError(-32601),
          models_explore: rpcError(-32601),
          "tools/list": rpcResult({ tools: diagnosticSecret }),
        },
        "catalog_mcp_discovery", 200, "discovery_malformed_payload",
      ],
      [
        {
          models_list: rpcError(-32601),
          models_explore: rpcResult({ structuredContent: { notice: diagnosticSecret } }),
          "tools/list": rpcResult({ tools: [] }),
        },
        "catalog_mcp_discovery", 200, "discovery_malformed_payload",
      ],
      [
        {
          models_list: rpcError(-32601),
          models_explore: () => new Response(diagnosticSecret, { status: 503 }),
        },
        "catalog_models_explore", 503, "discovery_transport",
      ],
    ];
    for (const [replies, stage, status, reason] of cases) {
      const t = fixture();
      await t.connect();
      for (const [name, reply] of Object.entries(replies)) t.providerReplies.set(name, reply);
      const response = await t.send("models");
      assertEquals(response.status, 502);
      assertEquals(await response.json(), { error: "provider_unavailable" });
      assertEquals(logs.splice(0), [[{ stage, status, reason }]]);
    }
  });
});

// Pass --model-catalog=<path> to replay a local provider metadata snapshot.
const catalogPath = Deno.args.find((arg) => arg.startsWith("--model-catalog="))?.slice("--model-catalog=".length);
if (catalogPath) {
  Deno.test("replays 59 named image descriptors through the model endpoint", async () => {
    const catalog: Array<Row & { id: string; name: string }> = JSON.parse(await Deno.readTextFile(catalogPath));
    assertEquals(catalog.length, 59);
    assertEquals(new Set(catalog.map(({ id }) => id)).size, 59);
    const withoutImages = new Set([
      "recraft_v4_1", "soul_cast", "soul_location", "z_image", "recraft_v4_styles",
      "marketing_studio_2_image", "cinematic_studio_soul_cast", "cinematic_studio_soul_location",
    ]);
    const requiresOne = new Set([
      "nano_banana_2_shots", "flux_2_pro_outpaint", "image_background_remover", "outpaint",
      "topaz_image", "topaz_image_generative", "image_decompose", "image_command", "bytedance_image_upscale",
    ]);
    const multiple: Record<number, string[]> = {
      3: ["grok_image_2_0"],
      4: ["flux_kontext", "cinematic_studio_image"],
      5: ["ideogram_4_5", "ideogram_4_6", "ideogram_4_6_precise_edit", "ideogram_vector"],
      8: ["nano_banana"],
      10: ["seedream_5_5", "flux_3_image", "flux_3_1_image", "kling_omni_image", "kling_image_4_0", "seedream_5_0_flash",
        "seedream_v5_pro", "3d_jutsu_angles", "muse_image_2_0", "realtor_studio_still", "realtor_studio_still_5_5"],
      14: ["nano_banana_3", "ms_image", "nano_banana_pro", "nano_banana_2_1", "seedream_v4_5"],
      16: ["gpt_image_2_6", "gpt_image_2_5", "gpt_image_2_6_flare", "minimax_h3_image", "realtor_studio_render_still"],
    };
    const maximum = new Map(Object.entries(multiple).flatMap(([count, ids]) => ids.map((id) => [id, Number(count)] as const)));
    const t = fixture();
    await t.connect();
    for (const descriptor of catalog) {
      const { id, name } = descriptor;
      t.setModel(descriptor);
      const detail = await t.json("model", { model: id });
      assertEquals(detail.id, id);
      assertEquals(detail.name, name);
      assertEquals(detail.unsupportedReference, undefined, id);
      const required = requiresOne.has(id);
      assertEquals(detail.referenceRoles, withoutImages.has(id) ? [] : [
        { role: "image", required, min: required ? 1 : 0, max: maximum.get(id) ?? 1 },
      ], id);
    }
    assertEquals(t.requests.filter(({ name }) => name === "models_get").length, 59);
    assertEquals(t.requests.filter(({ name }) => name === "estimate_image_cost" || name === "generate_image").length, 0);
  });
}
