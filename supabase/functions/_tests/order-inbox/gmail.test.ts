import {
  assert,
  assertEquals,
  assertMatch,
  assertStringIncludes,
} from "jsr:@std/assert@1.0.19";
import { createTransport, type SendMailOptions } from "npm:nodemailer@10.6.7";
import { createGmail } from "../../_shared/order-mail-gmail.ts";
import { MAILBOX } from "../../_shared/order-mail-resend.ts";

const ID = "018d9e85-270e-4d98-ada0-e89d5b643063";
const MESSAGE_ID = "<" + ID + "@notify.curemedkw.com>";
const SAMPLE_ID = "22bbe30f-b625-4176-92d9-063300a9146f";
const ACCOUNT = "test-orders@example.com";
const ENVIRONMENT = "https://staging.example.com";
const REVISION = "fixture-20261216-01";
const CUSTOMER = "buyer@example.com";
const REPLY = "<parent@example.com>";
const FILE = { filename: "example.pdf", content: btoa("%PDF-1.7") };
const INPUT = {
  id: ID,
  to: CUSTOMER,
  subject: "متابعة الطلب",
  text: "Order received",
  html: "<strong>Order received</strong>",
  inReplyTo: REPLY,
  files: [FILE],
};
const ACCEPTED = {
  accepted: [CUSTOMER],
  rejected: [],
  response: "250 2.0.0 OK",
  messageId: MESSAGE_ID,
};

function config(overrides: Record<string, unknown> = {}) {
  return {
    user: ACCOUNT,
    password: "fixture password",
    environment: ENVIRONMENT,
    revision: REVISION,
    proof: JSON.stringify({
      account: ACCOUNT,
      mailboxId: "718f3722-29c7-49d2-8532-2851ca9f224c",
      environment: ENVIRONMENT,
      revision: REVISION,
      from: MAILBOX,
      replyTo: MAILBOX,
      sampleId: SAMPLE_ID,
      messageId: "<" + SAMPLE_ID + "@notify.curemedkw.com>",
      verifiedAt: new Date(Date.now() - 60_000).toISOString(),
      ...overrides,
    }),
  };
}

Deno.test("Gmail composes the attested identity, one recipient, and the requested MIME parts", async () => {
  const mime = createTransport({
    streamTransport: true,
    buffer: true,
    newline: "\r\n",
  });
  const messages: SendMailOptions[] = [];
  const gmail = createGmail(config(), {
    sendMail(message) {
      messages.push(message);
      return Promise.resolve(ACCEPTED);
    },
  });

  assert(gmail.ready());
  assertEquals(await gmail.send(INPUT), {
    status: "sent",
    provider_id: MESSAGE_ID,
  });
  assertEquals(messages.length, 1);
  const [message] = messages;
  assertEquals(message.envelope, { from: MAILBOX, to: [CUSTOMER] });
  assertEquals(message.subject, INPUT.subject);
  assert(message.signal instanceof AbortSignal);
  const composed = await mime.sendMail(message);
  assertEquals(composed.envelope, { from: MAILBOX, to: [CUSTOMER] });
  const raw = composed.message.toString();
  for (
    const header of [
      "From: CureMed Kuwait <" + MAILBOX + ">",
      "Reply-To: " + MAILBOX,
      "To: " + CUSTOMER,
      "Message-ID: " + MESSAGE_ID,
      "In-Reply-To: " + REPLY,
      "References: " + REPLY,
      "Content-Type: text/plain; charset=utf-8",
      "Content-Type: text/html; charset=utf-8",
      "Content-Type: application/pdf; name=example.pdf",
      "Content-Disposition: attachment; filename=example.pdf",
    ]
  ) assertStringIncludes(raw, header + "\r\n");
  assertMatch(raw, /^Subject: =\?UTF-8\?[BQ]\?.+\?=$/im);
  assertStringIncludes(raw, "\r\n\r\n" + INPUT.text + "\r\n");
  assertStringIncludes(raw, "\r\n\r\n" + INPUT.html + "\r\n");
  assertStringIncludes(raw, "Content-Transfer-Encoding: base64\r\n");
  assertStringIncludes(raw, "\r\n\r\n" + FILE.content + "\r\n");
  assert(!/^(?:Cc|Bcc):/im.test(raw));
});

Deno.test("Gmail builds an HTML alternative when the caller supplies plain text only", async () => {
  let message: SendMailOptions | undefined;
  const gmail = createGmail(config(), {
    sendMail(options) {
      message = options;
      return Promise.resolve(ACCEPTED);
    },
  });
  assertEquals(
    await gmail.send({
      id: ID,
      to: CUSTOMER,
      subject: INPUT.subject,
      text: "<order>",
    }),
    { status: "sent", provider_id: MESSAGE_ID },
  );
  assert(message);
  assertEquals(message.text, "<order>");
  assertStringIncludes(String(message.html), "&lt;order&gt;");
  assertEquals(message.inReplyTo, undefined);
  assertEquals(message.references, undefined);
  assertEquals(message.attachments, []);
});

Deno.test("Gmail rejects invalid evidence before dispatch and rechecks it on send", async () => {
  let calls = 0;
  const transport = {
    sendMail() {
      calls++;
      return Promise.resolve(ACCEPTED);
    },
  };
  const stale = new Date(Date.now() - 31 * 86_400_000).toISOString();
  for (
    const invalid of [
      { ...config(), proof: "" },
      { ...config(), proof: "{bad json" },
      { ...config(), proof: "null" },
      { ...config(), password: " " },
      { ...config({ revision: "" }), revision: "" },
      {
        ...config({ account: "In.Fo+sales@curemedkw.com" }),
        user: "In.Fo+sales@curemedkw.com",
      },
      { ...config({ environment: "staging" }), environment: "staging" },
      config({ account: "wrong@example.com" }),
      config({ mailboxId: undefined }),
      config({ mailboxId: "invalid" }),
      config({ environment: "https://other.example.com" }),
      config({ revision: "previous-revision" }),
      config({ from: ACCOUNT }),
      config({ replyTo: ACCOUNT }),
      config({ sampleId: "not-a-uuid" }),
      config({ sampleId: ID }),
      config({ messageId: SAMPLE_ID + "@notify.curemedkw.com" }),
      config({ verifiedAt: stale }),
      config({ verifiedAt: new Date(Date.now() + 60_000).toISOString() }),
      config({ verifiedAt: "2026-11-31T00:00:00Z" }),
      config({ verifiedAt: "now" }),
      config({ verifiedAt: undefined }),
    ]
  ) {
    const gmail = createGmail(invalid, transport);
    assertEquals(gmail.ready(), false);
    assertEquals(await gmail.send(INPUT), { status: "failed", beforeSmtp: "identity_unavailable" });
  }
  const current = config();
  const primary = { ...config({ account: MAILBOX }), user: MAILBOX };
  assert(createGmail(primary, transport).ready());
  assertEquals((await createGmail(primary, transport).send({ ...INPUT, to: MAILBOX })).status, "failed");
  const gmail = createGmail(current, transport);
  assert(gmail.ready());
  current.proof = config({ verifiedAt: stale }).proof;
  assertEquals(await gmail.send(INPUT), { status: "failed", beforeSmtp: "identity_unavailable" });
  assertEquals(calls, 0);
});

Deno.test("Gmail rejects invalid inputs before dispatch", async () => {
  let calls = 0;
  const gmail = createGmail(config(), {
    sendMail() {
      calls++;
      return Promise.resolve(ACCEPTED);
    },
  });
  for (
    const invalid of [
      { ...INPUT, id: "not-a-uuid" },
      { ...INPUT, id: ID + "\n" },
      { ...INPUT, to: CUSTOMER + ",other@example.com" },
      { ...INPUT, to: "Buyer <" + CUSTOMER + ">" },
      { ...INPUT, to: "info+sales@curemedkw.com" },
      { ...INPUT, to: MAILBOX },
      { ...INPUT, subject: INPUT.subject + "\r\nBcc: other@example.com" },
      { ...INPUT, inReplyTo: REPLY + " <other@example.com>" },
      { ...INPUT, files: [{ ...FILE, content: "%%%" }] },
      { ...INPUT, files: [{ ...FILE, content: btoa("not a PDF") }] },
      { ...INPUT, files: [{ ...FILE, filename: "../example.pdf" }] },
    ]
  ) assertEquals(await gmail.send(invalid), { status: "failed" });
  assertEquals(calls, 0);
});

Deno.test("Gmail makes one attempt and preserves ambiguity without a provider ID", async () => {
  for (
    const { result, status } of [
      {
        result: Object.assign(new Error("SMTP refusal"), {
          responseCode: 550,
          response: "550 5.1.1 Rejected",
        }),
        status: "failed",
      },
      {
        result: Object.assign(new Error("connection lost after DATA"), {
          code: "ECONNRESET",
        }),
        status: "uncertain",
      },
      {
        result: new DOMException("timed out", "TimeoutError"),
        status: "uncertain",
      },
      {
        result: { ...ACCEPTED, response: "354 Send data" },
        status: "uncertain",
      },
      {
        result: { ...ACCEPTED, messageId: "<different@example.com>" },
        status: "uncertain",
      },
      {
        result: { ...ACCEPTED, accepted: [], rejected: [CUSTOMER] },
        status: "uncertain",
      },
    ] as const
  ) {
    let calls = 0;
    const gmail = createGmail(config(), {
      sendMail() {
        calls++;
        return result instanceof Error || result instanceof DOMException
          ? Promise.reject(result)
          : Promise.resolve(result);
      },
    });
    assertEquals(await gmail.send(INPUT), { status });
    assertEquals(calls, 1);
  }
});
