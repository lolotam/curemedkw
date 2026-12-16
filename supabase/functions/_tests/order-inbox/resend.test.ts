import {
  createResend,
  MAILBOX,
  validCustomer,
} from "../../_shared/order-mail-resend.ts";

const API = "https://api.resend.com";
const NOW = 1_800_000_000_000;
const SVIX_ID = "msg_fixture";
const ENCODER = new TextEncoder();
const KEY = ENCODER.encode("mock webhook signing key");
const WEBHOOK_SECRET = "whsec_" + btoa(String.fromCharCode(...KEY));
const RECEIVED_ID = "receipt-1";
const CUSTOMER = "buyer@example.com";
const SENT_ID = "send-1";
const REPLY_ID = "<reply@example.com>";

function equal(actual: unknown, expected: unknown): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      "Expected " + JSON.stringify(expected) + ", got " +
        JSON.stringify(actual),
    );
  }
}

async function rejects(
  call: () => Promise<unknown>,
  message: string,
): Promise<void> {
  try {
    await call();
  } catch (error) {
    equal(error instanceof Error ? error.message : error, message);
    return;
  }
  throw new Error("Expected rejection: " + message);
}

function adapter(fetcher: typeof fetch, signingKey = WEBHOOK_SECRET) {
  return createResend({
    sendKey: "mock-send",
    readKey: "mock-read",
    webhookSecret: signingKey,
    fetcher,
    now: () => NOW,
  });
}

function fixture(overrides: Record<string, unknown> = {}) {
  return {
    type: "email.received",
    data: {
      email_id: RECEIVED_ID,
      to: [MAILBOX],
      from: '"Buyer, Example" <' + CUSTOMER + ">",
      ...overrides,
    },
  };
}

function email(overrides: Record<string, unknown> = {}) {
  return {
    id: RECEIVED_ID,
    from: CUSTOMER,
    to: [MAILBOX],
    authentication: { dmarc: "pass" },
    subject: "Re: Your order",
    text: "Looks good.",
    html: "<b>Ignored when text is present</b>",
    message_id: "<received@example.com>",
    headers: {
      "In-Reply-To": REPLY_ID,
      REFERENCES: "<root@example.com>\r\n\t" + REPLY_ID + " <invalid>",
      "X-Other": "<ignored@example.com>",
    },
    attachments: [],
    ...overrides,
  };
}

async function webhook(
  raw: string,
  options: {
    time?: number;
    body?: string | ReadableStream<Uint8Array>;
    signatures?: string;
  } = {},
): Promise<Request> {
  const timestamp = String(options.time ?? NOW / 1000);
  const key = await crypto.subtle.importKey(
    "raw",
    KEY,
    { name: "HMAC", hash: "SHA-256" },
    false,
    [
      "sign",
    ],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    ENCODER.encode(SVIX_ID + "." + timestamp + "." + raw),
  );
  const mac = btoa(String.fromCharCode(...new Uint8Array(signature)));
  return new Request("https://handler.example/webhook", {
    method: "POST",
    headers: {
      "svix-id": SVIX_ID,
      "svix-timestamp": timestamp,
      "svix-signature": options.signatures ?? "v2,ignored v1,broken! v1," + mac,
    },
    body: options.body ?? raw,
  });
}

Deno.test("validCustomer accepts one bare ASCII mailbox and rejects internal variants", () => {
  for (
    const candidate of [
      "Buyer+ref@Example.COM",
      "first.last@example.com",
      "a_b@example.co.uk",
    ]
  ) {
    equal(validCustomer(candidate), true);
  }
  for (
    const candidate of [
      "Buyer <buyer@example.com>",
      "buyer@example.com,friend@example.com",
      "buyer@example.com\r\nBcc:friend@example.com",
      "buyer@example.com\n",
      "buyer@example.com ",
      "buyer@éxample.com",
      "a..b@example.com",
      "buyer@-example.com",
      "buyer@example.com.",
      "buyer@example",
      '"buyer"@example.com',
      MAILBOX,
      "O.RDERS+forward@NOTIFY.CUREMEDKW.COM",
      "InFo+order@CureMedKW.com",
    ]
  ) {
    equal(validCustomer(candidate), false);
  }
});

Deno.test("send uses a stable idempotency key and customer-only routing", async () => {
  const calls: Request[] = [];
  const resend = adapter((url, init) => {
    calls.push(new Request(url, init));
    return Promise.resolve(Response.json({ id: SENT_ID }));
  });
  const input = {
    id: "notification-1",
    to: CUSTOMER,
    subject: "Your order",
    text: "Confirmed",
    html: "<p>Confirmed</p>",
    inReplyTo: REPLY_ID,
  };
  equal(await resend.send(input), { status: "sent", provider_id: SENT_ID });
  equal(await resend.send(input), { status: "sent", provider_id: SENT_ID });
  equal(await resend.send({ ...input, to: MAILBOX }), { status: "failed" });
  equal(
    await resend.send({ ...input, subject: "Order\r\nBcc: other@example.com" }),
    {
      status: "failed",
    },
  );
  equal(await resend.send({ ...input, id: "unsafe\n" }), { status: "failed" });
  equal(
    await resend.send({
      ...input,
      inReplyTo: REPLY_ID + " <other@example.com>",
    }),
    {
      status: "failed",
    },
  );
  equal(
    await resend.send({ ...input, inReplyTo: undefined, html: undefined }),
    {
      status: "sent",
      provider_id: SENT_ID,
    },
  );
  equal(calls.length, 3);
  for (const [index, req] of calls.entries()) {
    equal(req.url, API + "/emails");
    equal(req.method, "POST");
    equal(req.headers.get("authorization"), "Bearer mock-send");
    equal(req.headers.get("content-type"), "application/json");
    equal(req.headers.get("idempotency-key"), "notification-1");
    equal(req.redirect, "error");
    equal(await req.json(), {
      from: "CureMed Kuwait <" + MAILBOX + ">",
      to: [CUSTOMER],
      reply_to: MAILBOX,
      subject: "Your order",
      text: "Confirmed",
      ...(index < 2
        ? {
          html: input.html,
          headers: { "In-Reply-To": REPLY_ID, References: REPLY_ID },
        }
        : {}),
    });
  }
});

Deno.test("send distinguishes rejected requests from ambiguous delivery", async () => {
  const input = {
    id: "notification-1",
    to: CUSTOMER,
    subject: "Order",
    text: "Confirmed",
  };
  for (
    const [code, status] of [
      [400, "failed"],
      [401, "failed"],
      [422, "failed"],
      [409, "uncertain"],
      [408, "uncertain"],
      [500, "uncertain"],
      [503, "uncertain"],
    ] as const
  ) {
    const resend = adapter(() =>
      Promise.resolve(new Response(null, { status: code }))
    );
    equal(await resend.send(input), { status });
  }
  const networkFailure = adapter(() =>
    Promise.reject(new TypeError("mock network failure"))
  );
  equal(await networkFailure.send(input), { status: "uncertain" });
  const malformedSuccess = adapter(() => Promise.resolve(Response.json({})));
  equal(await malformedSuccess.send(input), { status: "uncertain" });
});

Deno.test("sentMessageId uses the read credential and returns the RFC Message-ID", async () => {
  let calls = 0;
  const resend = adapter((url, init) => {
    calls++;
    equal(url, API + "/emails/" + SENT_ID);
    equal(new Headers(init?.headers).get("authorization"), "Bearer mock-read");
    return Promise.resolve(
      Response.json({ id: SENT_ID, message_id: REPLY_ID }),
    );
  });
  equal(await resend.sentMessageId(SENT_ID), REPLY_ID);
  equal(await resend.sentMessageId("../receiving"), null);
  equal(calls, 1);
  const missing = adapter(() =>
    Promise.resolve(Response.json({ id: SENT_ID }))
  );
  equal(await missing.sentMessageId(SENT_ID), null);
  const nonRfc = adapter(() =>
    Promise.resolve(Response.json({ id: SENT_ID, message_id: SENT_ID }))
  );
  equal(await nonRfc.sentMessageId(SENT_ID), null);
});

Deno.test("receive verifies signed raw bytes and reads only the matching inbound message", async () => {
  let calls = 0;
  const resend = adapter((url, init) => {
    calls++;
    equal(url, API + "/emails/receiving/" + RECEIVED_ID + "?html_format=cid");
    equal(new Headers(init?.headers).get("authorization"), "Bearer mock-read");
    return Promise.resolve(Response.json(email()));
  });
  const raw = "\n" + JSON.stringify(fixture({ subject: "طلب" }), null, 2) +
    "\n";
  equal(await resend.receive(await webhook(raw)), {
    provider_id: RECEIVED_ID,
    sender: CUSTOMER,
    verified: true,
    subject: "Re: Your order",
    body: "Looks good.",
    message_id: "<received@example.com>",
    refs: [REPLY_ID, "<root@example.com>"],
    attachments: [],
  });
  equal(calls, 1);
});

Deno.test("receive rejects unauthenticated, mutated and out-of-window webhooks", async () => {
  const resend = adapter(() => {
    throw new Error("unexpected fetch");
  });
  const raw = JSON.stringify(fixture());
  await rejects(
    () =>
      resend.receive(
        new Request("https://handler.example/webhook", {
          method: "POST",
          body: raw,
        }),
      ),
    "invalid_signature",
  );
  for (
    const options of [
      { body: raw + "\n" },
      { time: NOW / 1000 - 301 },
      { time: NOW / 1000 + 301 },
      { signatures: "v2,bm90LWEtdjEtc2lnbmF0dXJl" },
    ]
  ) {
    const request = await webhook(raw, options);
    await rejects(() => resend.receive(request), "invalid_signature");
  }
  const invalidConfig = adapter(
    () => Promise.reject(new Error()),
    "bad-config",
  );
  const request = await webhook(raw);
  await rejects(() => invalidConfig.receive(request), "resend_unavailable");
});

Deno.test("receive ignores signed irrelevant events and refuses malformed payloads", async () => {
  const resend = adapter(() => {
    throw new Error("unexpected fetch");
  });
  for (
    const event of [
      { type: "email.delivered" },
      fixture({ to: ["other@example.com"] }),
      fixture({ to: ["info@curemedkw.com"], received_for: [MAILBOX] }),
    ]
  ) {
    equal(await resend.receive(await webhook(JSON.stringify(event))), null);
  }
  for (
    const raw of [
      "{",
      "null",
      "{}",
      JSON.stringify(fixture({ email_id: "../other" })),
    ]
  ) {
    const request = await webhook(raw);
    await rejects(() => resend.receive(request), "invalid_payload");
  }
});

Deno.test("receive accepts direct copies addressed to the mailbox in both trusted records", async () => {
  for (const field of ["cc", "bcc"]) {
    const recipients = { to: [], [field]: [MAILBOX] };
    const resend = adapter(() => Promise.resolve(Response.json(email(recipients))));
    const inbound = await resend.receive(await webhook(JSON.stringify(fixture(recipients))));
    equal(inbound?.sender, CUSTOMER);
  }
});

Deno.test("receive holds absent DMARC and inconsistent or ambiguous From", async () => {
  for (
    const [signed, fetched] of [
      [
        fixture(),
        email({
          authentication: undefined,
          headers: { "Authentication-Results": "dmarc=pass" },
        }),
      ],
      [fixture(), email({ authentication: { dmarc: "fail" } })],
      [fixture(), email({ from: "other@example.com" })],
      [fixture(), email({ from: CUSTOMER + ", other@example.com" })],
      [fixture({ from: undefined }), email()],
      [fixture({ from: MAILBOX }), email({ from: MAILBOX })],
    ]
  ) {
    const resend = adapter(() => Promise.resolve(Response.json(fetched)));
    const inbound = await resend.receive(await webhook(JSON.stringify(signed)));
    equal(inbound?.verified, false);
  }
});

Deno.test("receive extracts readable text from HTML without active markup", async () => {
  const response = email({
    text: " ",
    html: "<head><title>Ignore</title></head><p>Hello &amp; welcome</p>" +
      "<script>alert(1)</script><style>body { color: red; }</style>" +
      '<div><img src="https://example.com/pixel" onerror="alert(2)">Order&nbsp;received<br>' +
      "&#x627; &lt;img src=x&gt;</div>",
  });
  const resend = adapter(() => Promise.resolve(Response.json(response)));
  const inbound = await resend.receive(
    await webhook(JSON.stringify(fixture())),
  );
  equal(inbound?.body, "Hello & welcome\n\nOrder received\nا ‹img src=x›");
});

Deno.test("receive rejects retrieval mismatches and reports provider failures generically", async () => {
  const raw = JSON.stringify(fixture());
  for (
    const fetched of [
      email({ id: "different" }),
      email({ to: ["other@example.com"] }),
    ]
  ) {
    const resend = adapter(() => Promise.resolve(Response.json(fetched)));
    const request = await webhook(raw);
    await rejects(() => resend.receive(request), "invalid_payload");
  }
  for (
    const response of [
      new Response("provider details", { status: 503 }),
      new Response("invalid json"),
      new Response(" ".repeat(1024 * 1024 + 1)),
    ]
  ) {
    const resend = adapter(() => Promise.resolve(response));
    const request = await webhook(raw);
    await rejects(() => resend.receive(request), "resend_unavailable");
  }
});

Deno.test("receive caps streamed webhook data before parsing", async () => {
  const request = await webhook("", {
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(32 * 1024));
        controller.enqueue(new Uint8Array(32 * 1024 + 1));
        controller.close();
      },
    }),
  });
  const resend = adapter(() => {
    throw new Error("unexpected fetch");
  });
  await rejects(() => resend.receive(request), "invalid_payload");
});

Deno.test("send validates files, sets MIME types and strips NUL from body fields", async () => {
  const file = { filename: "invoice.PDF", content: btoa("%PDF-1.7\n") };
  const calls: Request[] = [];
  const resend = adapter((url, init) => {
    calls.push(new Request(url, init));
    return Promise.resolve(Response.json({ id: SENT_ID }));
  });
  const input = {
    id: "compose-1",
    to: CUSTOMER,
    subject: "Order",
    text: "Order\x00 confirmed",
    html: "<p>Order\x00 confirmed</p>",
    files: [file],
  };
  equal(await resend.send(input), { status: "sent", provider_id: SENT_ID });
  equal(
    await resend.send({
      ...input,
      files: [{ ...file, filename: "invoice.exe" }],
    }),
    { status: "failed" },
  );
  equal(await resend.send({ ...input, to: "info+order@curemedkw.com" }), {
    status: "failed",
  });
  equal(await resend.send({ ...input, to: MAILBOX }), { status: "failed" });
  equal(calls.length, 1);
  const payload = await calls[0].json();
  equal(payload.attachments, [{ ...file, content_type: "application/pdf" }]);
  equal(payload.text, "Order confirmed");
  equal(payload.html, "<p>Order confirmed</p>");
});

const GET_EMAIL = API + "/emails/receiving/" + RECEIVED_ID;
const SIGNED_CDN = "https://cdn.resend.app/" + RECEIVED_ID + "/attachments/";

function listedFile(id: string, filename: string, size: number, type: string) {
  return {
    id,
    filename,
    size,
    content_type: type,
    download_url: SIGNED_CDN + id + "?signature=fixture",
  };
}

Deno.test("receive groups safe attachments in provider order and preserves body when skipping files", async () => {
  const pdf = "%PDF-1.7\n";
  const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10);
  const rows = [
    listedFile("pdf", "invoice.pdf", pdf.length, "application/pdf"),
    listedFile("blocked", "bad.svg", 10, "image/svg+xml"),
    listedFile("oversize", "large.png", 10_000_001, "image/png"),
    {
      ...listedFile("offsite", "offsite.pdf", 10, "application/pdf"),
      download_url: "https://cdn.resend.app.example.com/invoice?signature=x",
    },
    {
      ...listedFile("credentials", "credentials.pdf", 10, "application/pdf"),
      download_url: "https://user@cdn.resend.app/file?signature=x",
    },
    listedFile("png", "label.png", png.length, "image/png"),
    listedFile("spoofed", "spoofed.pdf", 8, "text/html"),
    listedFile("invalid", "invalid.pdf", 8, "application/pdf"),
    listedFile("redirect", "redirect.pdf", 8, "application/pdf"),
    listedFile("stream", "stream.pdf", 8, "application/pdf"),
    listedFile("eleventh", "extra.pdf", pdf.length, "application/pdf"),
  ];
  const downloads: string[] = [];
  const resend = adapter((url, init) => {
    const headers = new Headers(init?.headers);
    if (url === GET_EMAIL + "?html_format=cid") {
      return Promise.resolve(Response.json(email({
        to: ["another@example.com", MAILBOX.toUpperCase()],
        authentication: { dmarc: " PASS " },
        attachments: rows,
        text: "Looks\x00 good.",
        subject: "Re: Your\x00 order",
      })));
    }
    if (url === GET_EMAIL + "/attachments") {
      equal(headers.get("authorization"), "Bearer mock-read");
      equal(init?.redirect, "error");
      return Promise.resolve(Response.json({ data: rows, has_more: true }));
    }
    equal(headers.get("authorization"), null);
    equal(init?.redirect, "error");
    equal(init?.credentials, "omit");
    equal(init?.method, "GET");
    equal(init?.signal instanceof AbortSignal, true);
    downloads.push(String(url));
    switch (url) {
      case rows[0].download_url:
        return Promise.resolve(new Response(pdf));
      case rows[5].download_url:
        return Promise.resolve(new Response(png));
      case rows[7].download_url:
        return Promise.resolve(new Response("<script>"));
      case rows[8].download_url:
        return Promise.resolve(
          new Response(null, {
            status: 302,
            headers: { location: "https://outside.example.com/redirect" },
          }),
        );
      case rows[9].download_url:
        return Promise.resolve(
          new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(ENCODER.encode(pdf));
                controller.close();
              },
            }),
          ),
        );
      default:
        throw new Error("unexpected CDN fetch");
    }
  });
  const request = await webhook(JSON.stringify(fixture({
    to: [MAILBOX, "other@example.com"],
    from: "Buyer <buyer@EXAMPLE.COM>",
  })));
  const inbound = await resend.receive(request);
  equal(inbound?.sender, CUSTOMER);
  equal(inbound?.verified, true);
  equal(
    inbound?.body,
    "Looks good.\n\nSome attachments were blocked or unavailable.",
  );
  equal(inbound?.subject, "Re: Your order");
  equal(inbound?.attachments, ["invoice.pdf", "label.png"]);
  equal(inbound?.files, [
    { filename: "invoice.pdf", content: btoa(pdf) },
    { filename: "label.png", content: btoa(String.fromCharCode(...png)) },
  ]);
  equal(downloads, [0, 5, 7, 8, 9].map((index) => rows[index].download_url));
});

Deno.test("receive preserves original text after attachment listing failure", async () => {
  const resend = adapter((url) => {
    if (url === GET_EMAIL + "/attachments") {
      return Promise.resolve(new Response(null, { status: 503 }));
    }
    equal(url, GET_EMAIL + "?html_format=cid");
    return Promise.resolve(
      Response.json(email({ attachments: [{ id: "pdf" }] })),
    );
  });
  const inbound = await resend.receive(
    await webhook(JSON.stringify(fixture())),
  );
  equal(
    inbound?.body,
    "Looks good.\n\nSome attachments were blocked or unavailable.",
  );
  equal(inbound?.attachments, []);
  equal(inbound?.files, undefined);
});
