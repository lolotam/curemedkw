import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { createMailAI } from "../../order-inbox/ai.ts";

const NOW = 1_800_000_000_000;
const SECRET = "test".repeat(10);
const CREDENTIAL = "synthetic-provider-key";

function equal(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      "Expected " + JSON.stringify(expected) + ", got " +
        JSON.stringify(actual),
    );
  }
}

async function rejects(call: () => Promise<unknown>, message: string) {
  try {
    await call();
  } catch (error) {
    equal(error instanceof Error ? error.message : error, message);
    return;
  }
  throw new Error("Expected " + message);
}

type ModelRequest = {
  url: string;
  headers: Headers;
  redirect: RequestRedirect | undefined;
  signal: AbortSignal | null | undefined;
  body: {
    model?: string;
    messages?: { role: string; content: string }[];
    system?: string;
    contents?: { parts: { text: string }[] }[];
    systemInstruction?: { parts: { text: string }[] };
  };
};

function setup(provider = "openai") {
  const state = {
    provider,
    model: "model-one",
    now: NOW,
    rpcError: false,
    secret: SECRET,
    key: CREDENTIAL,
    redactions: ["Ada Lovelace", "Kuwait City", "ACME-ONLY", "نور الهدى"],
    response: () =>
      Response.json({
        choices: [{ message: { content: "Thank you for reaching out." } }],
      }),
  };
  const requests: ModelRequest[] = [];
  const rpcCalls: unknown[][] = [];
  const admin = {
    from(table: string) {
      equal(table, "site_settings");
      return {
        select(column: string) {
          equal(column, "value");
          return {
            eq(key: string, value: string) {
              equal([key, value], ["key", "ai_import_models"]);
              return {
                maybeSingle: () =>
                  Promise.resolve({
                    data: {
                      value: {
                        chat: [
                          { provider: state.provider, model: state.model },
                          { provider: "openrouter", model: "fallback" },
                        ],
                      },
                    },
                    error: null,
                  }),
              };
            },
          };
        },
      };
    },
    rpc(name: string, params: unknown) {
      rpcCalls.push([name, params]);
      return Promise.resolve({
        data: state.rpcError ? null : state.redactions,
        error: state.rpcError ? { message: "private database error" } : null,
      });
    },
  } as unknown as SupabaseClient;
  const ai = createMailAI(admin, {
    fetcher: (input, init) => {
      requests.push({
        url: String(input),
        headers: new Headers(init?.headers),
        redirect: init?.redirect,
        signal: init?.signal,
        body: JSON.parse(String(init?.body)),
      });
      return Promise.resolve(state.response());
    },
    env: (name) =>
      name === "ORDER_MAIL_PREVIEW_SECRET" ? state.secret : state.key,
    now: () => state.now,
  });
  async function preview(text = "Please help with my parcel.") {
    const result = await ai("admin-one", {
      action: "aiPreview",
      mode: "suggest",
      text,
    });
    const { token } = result;
    if (!token) throw new Error("Missing approval token");
    return {
      action: "aiApply",
      mode: "suggest",
      text: result.text,
      token,
    } as const;
  }
  return { ai, state, requests, rpcCalls, preview };
}

Deno.test("preview removes Arabic and English contact data and quoted history locally", async () => {
  const { ai, requests, rpcCalls } = setup();
  const result = await ai("admin-one", {
    action: "aiPreview",
    mode: "suggest",
    id: "order-one",
    text: [
      "Please help with my parcel.",
      "Dear Jane Doe,",
      "Ada LOVELACE in Kuwait   City / ACME-ONLY / نُور الهدى",
      "البريد الإلكتروني: buyer@example.com",
      "هاتف: +٩٦٥ ٥١٢٣ ٤٥٦٧",
      "قطعة ٤، شارع ٧، منزل ٢",
      "54 Example Street, Apt 6",
      "Check HTTPS://example.org/customer?id=secret and order #ORD-ABCD.",
      "> quoted private history",
      "-----الرسالة الأصلية-----",
      "Everything in the old message is private.",
    ].join("\n"),
  });
  equal(rpcCalls, [["omi_ai_redactions", { p_id: "order-one" }]]);
  equal(requests.length, 0);
  equal(result.model, "openai:model-one");
  equal(result.text.startsWith("Please help with my parcel."), true);
  for (
    const leak of [
      "Jane",
      "Ada",
      "Kuwait",
      "ACME",
      "نور",
      "buyer@",
      "٥١٢٣",
      "منزل",
      "Example Street",
      "example.org",
      "ORD-ABCD",
      "private history",
      "old message",
    ]
  ) {
    equal(result.text.includes(leak), false);
  }
});

Deno.test("apply requires exact text, actor, operation and current primary provider and model", async () => {
  const { ai, state, preview, requests } = setup();
  const input = await preview(
    "Please help with my parcel.\nContact buyer&#64;test.example.",
  );
  await rejects(() => ai("admin-two", input), "preview_expired");
  await rejects(
    () => ai("admin-one", { ...input, text: input.text + " " }),
    "preview_expired",
  );
  await rejects(
    () => ai("admin-one", { ...input, mode: "rewrite" }),
    "preview_expired",
  );
  const truncated = input.token.slice(1);
  await rejects(
    () => ai("admin-one", { ...input, token: truncated }),
    "preview_expired",
  );
  state.model = "model-two";
  await rejects(() => ai("admin-one", input), "preview_expired");
  state.model = "model-one";
  state.provider = "anthropic";
  await rejects(() => ai("admin-one", input), "preview_expired");
  state.provider = "openai";
  state.secret += " rotated";
  await rejects(() => ai("admin-one", input), "preview_expired");
  state.secret = SECRET;
  state.now += 5 * 60 * 1000;
  await rejects(() => ai("admin-one", input), "preview_expired");
  equal(requests.length, 0);
  state.now = NOW + 1000;
  equal(await ai("admin-one", input), {
    text: "Thank you for reaching out.",
    model: "openai:model-one",
  });
  equal(requests[0].body.messages?.[1], { role: "user", content: input.text });
  equal(input.text.includes("buyer"), false);
});

Deno.test("each supported provider receives only the approved text with its server credential", async () => {
  const cases = [
    ["openai", "api.openai.com", "authorization", {
      choices: [{ message: { content: "Draft." } }],
    }],
    ["openrouter", "openrouter.ai", "authorization", {
      choices: [{ message: { content: "Draft." } }],
    }],
    ["atlascloud", "api.atlascloud.ai", "authorization", {
      choices: [{ message: { content: "Draft." } }],
    }],
    ["anthropic", "api.anthropic.com", "x-api-key", {
      content: [{ type: "text", text: "Draft." }],
    }],
    ["google", "generativelanguage.googleapis.com", "x-goog-api-key", {
      candidates: [{
        content: {
          parts: [{ thought: true, text: "Internal reasoning." }, {
            text: "Draft.",
          }],
        },
      }],
    }],
  ] as const;
  for (const [provider, host, header, body] of cases) {
    const { ai, state, requests, rpcCalls } = setup(provider);
    state.response = () => Response.json(body);
    const draft = await ai("admin-one", {
      action: "aiPreview",
      mode: "rewrite",
      text: "Can you send an update?",
    });
    if (!draft.token) throw new Error("Missing approval token");
    equal(
      await ai("admin-one", {
        action: "aiApply",
        mode: "rewrite",
        text: draft.text,
        token: draft.token,
      }),
      { text: "Draft.", model: provider + ":model-one" },
    );
    equal(rpcCalls, []);
    equal(requests.length, 1);
    const request = requests[0];
    equal(new URL(request.url).hostname, host);
    equal(request.url.includes(CREDENTIAL), false);
    equal(
      request.headers.get(header),
      header === "authorization" ? "Bearer " + CREDENTIAL : CREDENTIAL,
    );
    equal(request.redirect, "error");
    equal(request.signal instanceof AbortSignal, true);
    const messages = request.body.messages ?? [];
    const user = request.body.contents?.[0].parts[0].text ??
      messages.at(-1)?.content;
    equal(user, draft.text);
    const system = request.body.system ??
      request.body.systemInstruction?.parts[0].text ?? messages[0]?.content;
    equal(system?.includes("Rewrite the draft"), true);
    equal(
      provider === "google"
        ? new URL(request.url).pathname
        : request.body.model,
      provider === "google"
        ? "/v1beta/models/model-one:generateContent"
        : "model-one",
    );
  }
});

Deno.test("missing primary configuration or redaction data fails closed before model requests", async () => {
  const { ai, state, requests, preview } = setup();
  state.model = "";
  await rejects(preview, "ai_unavailable");
  state.model = "model-one";
  state.provider = "toString";
  await rejects(preview, "ai_unavailable");
  state.provider = "openai";
  state.key = "";
  await rejects(preview, "ai_unavailable");
  state.key = CREDENTIAL;
  state.secret = "";
  await rejects(preview, "ai_unavailable");
  state.secret = SECRET;
  state.rpcError = true;
  await rejects(() =>
    ai("admin-one", {
      action: "aiPreview",
      mode: "suggest",
      text: "Please help.",
      id: "order-one",
    }), "ai_unavailable");
  equal(requests.length, 0);
});

Deno.test("provider errors and oversized output produce generic errors without fallback", async () => {
  const { ai, state, requests, preview } = setup();
  const input = await preview();
  const failureResponses = [
    () => new Response("raw body containing private-data", { status: 429 }),
    () => new Response("x".repeat(128 * 1024 + 1)),
    () =>
      Response.json({ choices: [{ message: { content: "x".repeat(5001) } }] }),
    () =>
      Response.json({
        choices: [{ message: { content: { unsafe: "text" } } }],
      }),
  ];
  for (const response of failureResponses) {
    state.response = response;
    await rejects(() => ai("admin-one", input), "ai_unavailable");
  }
  equal(requests.length, failureResponses.length);
  equal(
    requests.every((request) => request.url.includes("api.openai.com")),
    true,
  );
});

Deno.test("provider output is plain text with visible contact data and secrets scrubbed", async () => {
  const { ai, state, preview } = setup();
  state.response = () =>
    Response.json({
      choices: [{
        message: {
          content:
            "<p>Thank you for reaching out.</p><script>alert('oops')</script>\n" +
            "buyer@shop.example " + CREDENTIAL + " " + SECRET +
            "\nhttps://example.org/",
        },
      }],
    });
  const result = await ai("admin-one", await preview());
  equal(result.text, "Thank you for reaching out.\n\n[redacted]\n[redacted]");
});

Deno.test("unlabelled names and clinical lines are excluded from an approved general draft", async () => {
  const { ai, requests, preview } = setup();
  const arabic = "نورا سالم محتاجة متابعة بخصوص نتيجة التحليل";
  const input = await preview([
    "Please confirm the delivery time.",
    arabic,
    "Please ask Amy Brown about her lab results.",
    "Check with David Smith for the parcel.",
    "منى أحمد محتاجة موعد توصيل",
  ].join("\n"));
  for (const word of ["نورا", "التحليل", "منى", "Amy", "lab", "David", "Smith"]) {
    equal(input.text.includes(word), false);
  }
  equal(requests.length, 0);
  await ai("admin-one", input);
  equal(requests[0].body.messages?.[1]?.content, input.text);
  await rejects(() => preview(arabic), "ai_unavailable");
  equal(requests.length, 1);
});

Deno.test("preview handles a full-length unbroken input and injected clock", async () => {
  const { ai, state, preview, requests } = setup();
  state.now = 0;
  const input = await preview("x".repeat(10_000));
  equal(input.text.length, 10_000);
  await ai("admin-one", input);
  equal(requests[0].body.messages?.[1]?.content, input.text);
});
