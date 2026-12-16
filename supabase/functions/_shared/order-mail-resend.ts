import {
  fileContentType,
  type MailFile,
  mailFileFromBytes,
  MAX_MAIL_FILE_BYTES,
  MAX_MAIL_FILES,
  validateFiles,
} from "./order-mail-files.ts";

export type { MailFile } from "./order-mail-files.ts";

export const MAILBOX = "orders@notify.curemedkw.com";

const API = "https://api.resend.com";
const WEBHOOK_LIMIT = 64 * 1024;
const RESPONSE_LIMIT = 1024 * 1024;
const REQUEST_TIMEOUT_MS = 10_000;
const ATTACHMENT_TIMEOUT_MS = 3_000;
const ATTACHMENT_BATCH_TIMEOUT_MS = 10_000;
const ATTACHMENT_NOTICE = "Some attachments were blocked or unavailable.";
const SIGNATURE_WINDOW_SECONDS = 300;
const ATOM = "[a-zA-Z0-9!#$%&'*+/=?^_" + "\x60" + "{|}~-]+";
const DOT_ATOM = ATOM + "(?:\\." + ATOM + ")*";
const DNS_LABEL = "[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?";
const ADDRESS = new RegExp(
  "^(" + DOT_ATOM + ")@(" + DNS_LABEL + "(?:\\." + DNS_LABEL + ")+)$",
);
const MESSAGE_ID = new RegExp(
  "^<" + DOT_ATOM + "@(?:" + DOT_ATOM + "|\\[[!-Z^-~]+\\])>$",
);
const encoder = new TextEncoder();

interface ResendOptions {
  sendKey: string;
  readKey: string;
  webhookSecret: string;
  fetcher?: typeof fetch;
  now?: () => number;
}

interface SendInput {
  id: string;
  to: string;
  subject: string;
  text: string;
  html?: string;
  inReplyTo?: string;
  files?: MailFile[];
}

interface SendResult {
  status: "sent" | "failed" | "uncertain";
  provider_id?: string;
}

export interface Inbound {
  provider_id: string;
  sender: string;
  verified: boolean;
  subject: string;
  body: string;
  message_id: string | null;
  refs: string[];
  attachments: string[];
  files?: MailFile[];
}

function unsafeHeader(value: string): boolean {
  return [...value].some((char) =>
    char.charCodeAt(0) < 32 || char === "\x7f" ||
    char === "\u0085" || char === "\u2028" || char === "\u2029"
  );
}

function bareMailbox(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 254 || unsafeHeader(value)) {
    return null;
  }
  const match = ADDRESS.exec(value);
  if (!match || match[1].length > 64) return null;
  return match[1] + "@" + match[2].toLowerCase();
}

export function validCustomer(email: string): boolean {
  const mailbox = bareMailbox(email);
  if (!mailbox) return false;
  const [local, domain] = mailbox.toLowerCase().split("@");
  const base = local.split("+", 1)[0].replaceAll(".", "");
  return !(domain === "curemedkw.com" && base === "info") &&
    !(domain === "notify.curemedkw.com" && base === "orders");
}

function fromMailbox(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 998 || unsafeHeader(value)) {
    return null;
  }
  const from = value.trim();
  const bare = bareMailbox(from);
  if (bare) return bare;
  const named = /^(?:"(?:[^"\\]|\\.)*"|[^"<>,;:@]*) *<([^<>]+)>$/.exec(from);
  return named ? bareMailbox(named[1]) : null;
}

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function providerId(value: unknown): value is string {
  return typeof value === "string" && value.length <= 128 &&
    /^[\w-]+$/.test(value) &&
    !unsafeHeader(value);
}

function messageId(value: unknown): string | null {
  return typeof value === "string" && value.length <= 998 &&
      !unsafeHeader(value) && MESSAGE_ID.test(value)
    ? value
    : null;
}

function addressesMailbox(message: Record<string, unknown>): boolean {
  // Provider recipient fields only. Never infer delivery from a forwarded
  // header or the text of a message. Outbound replies still use one address.
  return [message.to, message.cc, message.bcc].some((list) =>
    Array.isArray(list) && list.some((recipient) => bareMailbox(recipient)?.toLowerCase() === MAILBOX)
  );
}

async function readBounded(
  source: Request | Response,
  limit: number,
): Promise<Uint8Array<ArrayBuffer>> {
  if (Number(source.headers.get("content-length")) > limit) {
    void source.body?.cancel().catch(() => {});
    throw new Error("body_limit");
  }
  const reader = source.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        void reader.cancel().catch(() => {});
        throw new Error("body_limit");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

function decodeJson(bytes: Uint8Array): unknown {
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value) || unsafeHeader(value)) {
    throw new Error("invalid_base64");
  }
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}

async function authenticateWebhook(
  headers: Headers,
  raw: Uint8Array,
  secret: string,
  now: number,
): Promise<void> {
  const id = headers.get("svix-id");
  const timestamp = headers.get("svix-timestamp");
  const signatures = headers.get("svix-signature");
  if (
    !id || !providerId(id) || !timestamp || !/^\d{1,12}$/.test(timestamp) ||
    !signatures || signatures.length > 4096 ||
    Math.abs(now / 1000 - Number(timestamp)) > SIGNATURE_WINDOW_SECONDS
  ) {
    throw new Error("invalid_signature");
  }

  let key: CryptoKey;
  try {
    if (!secret.startsWith("whsec_")) throw new Error();
    key = await crypto.subtle.importKey(
      "raw",
      fromBase64(secret.slice("whsec_".length)),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    );
  } catch {
    throw new Error("resend_unavailable");
  }

  const prefix = encoder.encode(id + "." + timestamp + ".");
  const signed = new Uint8Array(prefix.length + raw.length);
  signed.set(prefix);
  signed.set(raw, prefix.length);
  for (const signature of signatures.split(/\s+/)) {
    if (!signature.startsWith("v1,")) continue;
    let mac: Uint8Array<ArrayBuffer>;
    try {
      mac = fromBase64(signature.slice(3));
    } catch {
      continue;
    }
    if (
      mac.byteLength === 32 &&
      await crypto.subtle.verify("HMAC", key, mac, signed)
    ) return;
  }
  throw new Error("invalid_signature");
}

function references(headers: unknown): string[] {
  const refs = new Set<string>();
  for (const [name, value] of Object.entries(object(headers) ?? {})) {
    if (!["in-reply-to", "references"].includes(name.toLowerCase())) continue;
    const values = Array.isArray(value) ? value : [value];
    for (const field of values) {
      if (typeof field !== "string") continue;
      const unfolded = field.replace(/\r?\n[ \t]+/g, " ").replaceAll("\t", " ");
      if (unsafeHeader(unfolded)) continue;
      for (const candidate of unfolded.matchAll(/<[^<>\s]+>/g)) {
        const id = messageId(candidate[0]);
        if (id) refs.add(id);
      }
    }
  }
  return [...refs];
}

function attachmentUrl(value: unknown): URL | null {
  if (typeof value !== "string" || unsafeHeader(value)) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "cdn.resend.app" &&
        !url.port && !url.username &&
        !url.password && !url.hash && url.search
      ? url
      : null;
  } catch {
    return null;
  }
}

function stripNul(value: string): string {
  return value.replaceAll("\x00", "");
}

function htmlToText(html: string): string {
  const entities: Record<string, string> = {
    amp: "&",
    quot: '"',
    apos: "'",
    nbsp: " ",
    lt: "<",
    gt: ">",
  };
  return html
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
    .replace(
      /<(script|style|head|template)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,
      "",
    )
    .replace(/<\s*\/?\s*(?:br|p|div|li|tr|h[1-6]|blockquote)\b[^>]*>/gi, "\n")
    .replace(/<[^<>]*>/g, "")
    .replace(
      /&(#(?:x[0-9a-f]+|\d+)|amp|quot|apos|nbsp|lt|gt);/gi,
      (entity, token: string) => {
        const name = token.toLowerCase();
        if (!name.startsWith("#")) return entities[name];
        const hex = name.startsWith("#x");
        const code = Number.parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10);
        return code >= 32 && code <= 0x10ffff &&
            !(code >= 0xd800 && code <= 0xdfff)
          ? String.fromCodePoint(code)
          : entity;
      },
    )
    .replace(/[<>]/g, (char) => char === "<" ? "\u2039" : "\u203a")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function createResend(options: ResendOptions) {
  const fetcher = options.fetcher ?? fetch;
  const now = options.now ?? Date.now;

  function request(
    path: string,
    key: string,
    init?: RequestInit,
  ): Promise<Response> {
    if (!key.trim() || unsafeHeader(key)) throw new Error("resend_unavailable");
    const headers = new Headers(init?.headers);
    headers.set("Authorization", "Bearer " + key);
    return fetcher(API + path, {
      ...init,
      headers,
      redirect: "error",
      signal: init?.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  }

  async function read(
    path: string,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    try {
      const response = await request(path, options.readKey, { signal });
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        throw new Error();
      }
      const data = object(
        decodeJson(await readBounded(response, RESPONSE_LIMIT)),
      );
      if (!data) throw new Error();
      return data;
    } catch {
      throw new Error("resend_unavailable");
    }
  }

  async function send(input: SendInput): Promise<SendResult> {
    const reply = input.inReplyTo === undefined
      ? null
      : messageId(input.inReplyTo);
    if (
      !validCustomer(input.to) || unsafeHeader(input.subject) ||
      !/^[!-~]{1,256}$/.test(input.id) || unsafeHeader(input.id) ||
      (input.inReplyTo !== undefined && !reply) || !options.sendKey.trim() ||
      unsafeHeader(options.sendKey)
    ) {
      return { status: "failed" };
    }
    let files: MailFile[];
    try {
      files = input.files === undefined ? [] : validateFiles(input.files);
    } catch {
      return { status: "failed" };
    }
    const payload = {
      from: "CureMed Kuwait <" + MAILBOX + ">",
      to: [input.to],
      reply_to: MAILBOX,
      subject: input.subject,
      text: stripNul(input.text),
      html: input.html === undefined ? undefined : stripNul(input.html),
      attachments: files.length
        ? files.map((file) => ({
          ...file,
          content_type: fileContentType(file.filename),
        }))
        : undefined,
      headers: reply ? { "In-Reply-To": reply, References: reply } : undefined,
    };
    try {
      const response = await request("/emails", options.sendKey, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": input.id,
        },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        const ambiguous = response.status >= 500 || response.status === 409 ||
          response.status === 408;
        return { status: ambiguous ? "uncertain" : "failed" };
      }
      const data = object(
        decodeJson(await readBounded(response, RESPONSE_LIMIT)),
      );
      return providerId(data?.id)
        ? { status: "sent", provider_id: data.id }
        : { status: "uncertain" };
    } catch {
      return { status: "uncertain" };
    }
  }

  async function sentMessageId(id: string): Promise<string | null> {
    if (!providerId(id)) return null;
    try {
      const data = await read("/emails/" + id);
      return data.id === id ? messageId(data.message_id) : null;
    } catch {
      return null;
    }
  }

  async function receivedFiles(
    path: string,
    expectedCount: number,
  ): Promise<{ files: MailFile[]; skipped: boolean }> {
    const files: MailFile[] = [];
    const batch = AbortSignal.timeout(ATTACHMENT_BATCH_TIMEOUT_MS);
    const deadline = () =>
      AbortSignal.any([batch, AbortSignal.timeout(ATTACHMENT_TIMEOUT_MS)]);
    let listing: Record<string, unknown>;
    try {
      listing = await read(path + "/attachments", deadline());
    } catch {
      return { files, skipped: true };
    }
    const rows = listing.data;
    if (!Array.isArray(rows)) return { files, skipped: true };
    let skipped = listing.has_more === true || rows.length > MAX_MAIL_FILES ||
      rows.length < expectedCount;
    let remaining = MAX_MAIL_FILE_BYTES;
    for (const row of rows.slice(0, MAX_MAIL_FILES)) {
      if (batch.aborted) return { files, skipped: true };
      const attachment = object(row);
      const filename = attachment?.filename;
      const type = fileContentType(filename);
      const declaredType = typeof attachment?.content_type === "string"
        ? attachment.content_type.split(";", 1)[0].trim().toLowerCase()
        : undefined;
      const size = attachment?.size;
      const url = attachmentUrl(attachment?.download_url);
      if (
        typeof filename !== "string" || !type ||
        (declaredType && declaredType !== "application/octet-stream" &&
          declaredType !== type) ||
        typeof size !== "number" || !Number.isSafeInteger(size) ||
        size < 1 || size > remaining || !url
      ) {
        skipped = true;
        continue;
      }

      // Charge attempted downloads to the budget, including rejected contents.
      remaining -= size;
      try {
        const response = await fetcher(url.href, {
          method: "GET",
          credentials: "omit",
          redirect: "error",
          signal: deadline(),
        });
        if (!response.ok || response.redirected) {
          void response.body?.cancel().catch(() => {});
          throw new Error("invalid_files");
        }
        const bytes = await readBounded(response, size);
        if (bytes.length !== size) throw new Error("invalid_files");
        files.push(mailFileFromBytes(filename, bytes));
      } catch {
        skipped = true;
      }
    }
    return { files, skipped };
  }

  async function receive(req: Request): Promise<Inbound | null> {
    if (
      !req.headers.has("svix-id") || !req.headers.has("svix-timestamp") ||
      !req.headers.has("svix-signature")
    ) throw new Error("invalid_signature");
    let raw: Uint8Array<ArrayBuffer>;
    try {
      raw = await readBounded(req, WEBHOOK_LIMIT);
    } catch {
      throw new Error("invalid_payload");
    }
    await authenticateWebhook(req.headers, raw, options.webhookSecret, now());

    let event: Record<string, unknown> | null;
    try {
      event = object(decodeJson(raw));
    } catch {
      throw new Error("invalid_payload");
    }
    if (!event || typeof event.type !== "string" || !event.type) {
      throw new Error("invalid_payload");
    }
    if (event.type !== "email.received") return null;
    const metadata = object(event.data);
    if (
      !metadata || !providerId(metadata.email_id) ||
      !Array.isArray(metadata.to) ||
      !metadata.to.every((recipient) => bareMailbox(recipient) !== null)
    ) {
      throw new Error("invalid_payload");
    }
    if (!addressesMailbox(metadata)) return null;

    const id = metadata.email_id;
    const path = "/emails/receiving/" + id;
    const email = await read(path + "?html_format=cid");
    if (email.id !== id || !addressesMailbox(email)) {
      throw new Error("invalid_payload");
    }
    const signedFrom = fromMailbox(metadata.from);
    const fetchedFrom = fromMailbox(email.from);
    const sender = signedFrom ?? fetchedFrom ?? "";
    const dmarc = object(email.authentication)?.dmarc;
    const verified = signedFrom !== null && signedFrom === fetchedFrom &&
      validCustomer(signedFrom) &&
      typeof dmarc === "string" && dmarc.trim().toLowerCase() === "pass";
    const expectedCount = Math.max(
      Array.isArray(email.attachments) ? email.attachments.length : 0,
      Array.isArray(metadata.attachments) ? metadata.attachments.length : 0,
    );
    const { files, skipped } = expectedCount > 0
      ? await receivedFiles(path, expectedCount)
      : { files: [], skipped: false };
    const text = typeof email.text === "string" ? stripNul(email.text) : "";
    const body = text.trim()
      ? text
      : typeof email.html === "string"
      ? htmlToText(stripNul(email.html))
      : "";
    return {
      provider_id: id,
      sender,
      verified,
      subject: typeof email.subject === "string" ? stripNul(email.subject) : "",
      body: skipped
        ? [body, ATTACHMENT_NOTICE].filter(Boolean).join("\n\n")
        : body,
      message_id: messageId(email.message_id),
      refs: references(email.headers),
      attachments: files.map((file) => file.filename),
      ...(files.length > 0 ? { files } : {}),
    };
  }

  return { send, sentMessageId, receive };
}
