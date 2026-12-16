import { createTransport, type SendMailOptions } from "npm:nodemailer@10.6.7";
import { fileContentType, validateFiles } from "./order-mail-files.ts";
import { formatOrderMail } from "./order-mail-format.ts";
import {
  type createResend,
  MAILBOX,
  validCustomer,
} from "./order-mail-resend.ts";

interface GmailConfig {
  user: string;
  password: string;
  environment: string;
  revision: string;
  proof: string;
}

type SendInput = Parameters<ReturnType<typeof createResend>["send"]>[0];
type SendResult = Awaited<ReturnType<ReturnType<typeof createResend>["send"]>> & {
  beforeSmtp?: "identity_unavailable";
};

interface GmailTransport {
  sendMail(message: SendMailOptions): Promise<{
    accepted: readonly unknown[];
    rejected: readonly unknown[];
    response: string;
    messageId: string;
  }>;
}

const MAX_PROOF_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const SEND_TIMEOUT_MS = 30_000;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// deno-lint-ignore no-control-regex
const UNSAFE_HEADER = /[\x00-\x1f\x7f\u0085\u2028\u2029]/;
const ATOM = "[a-zA-Z0-9!#$%&'*+/=?^_\\x60{|}~-]+";
const DOT_ATOM = ATOM + "(?:\\." + ATOM + ")*";
const REPLY_ID = new RegExp(
  "^<" + DOT_ATOM + "@(?:" + DOT_ATOM + "|\\[[!-Z^-~]+\\])>$",
);
const ISO_TIMESTAMP =
  /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-][01]\d:[0-5]\d)$/;

function messageId(id: string): string {
  return "<" + id + "@" + MAILBOX.split("@")[1] + ">";
}

function validEnvironment(value: string): boolean {
  if (
    !/^https?:\/\//i.test(value) || /\s|\\/.test(value) ||
    UNSAFE_HEADER.test(value)
  ) {
    return false;
  }
  const url = URL.parse(value);
  return url !== null &&
    (url.protocol === "https:" || url.protocol === "http:") &&
    !url.username && !url.password;
}

function freshProofDate(value: unknown): boolean {
  if (typeof value !== "string" || !ISO_TIMESTAMP.test(value)) return false;
  const day = value.slice(0, 10);
  const midnight = new Date(day + "T00:00:00Z");
  if (
    !Number.isFinite(midnight.getTime()) ||
    midnight.toISOString().slice(0, 10) !== day
  ) {
    return false;
  }
  const age = Date.now() - Date.parse(value);
  return age >= 0 && age <= MAX_PROOF_AGE_MS;
}

function hasProof(config: GmailConfig): boolean {
  if (
    (config.user !== MAILBOX && !validCustomer(config.user)) ||
    !config.password?.trim() ||
    UNSAFE_HEADER.test(config.password) || !config.revision?.trim() ||
    config.revision !== config.revision.trim() ||
    UNSAFE_HEADER.test(config.revision) ||
    typeof config.environment !== "string" ||
    !validEnvironment(config.environment)
  ) return false;

  try {
    const proof = JSON.parse(config.proof);
    // The operator supplies a new revision with each configuration change.
    return proof?.account === config.user &&
      typeof proof.mailboxId === "string" && UUID.test(proof.mailboxId) &&
      proof.environment === config.environment &&
      proof.revision === config.revision && proof.from === MAILBOX &&
      proof.replyTo === MAILBOX &&
      typeof proof.sampleId === "string" && UUID.test(proof.sampleId) &&
      proof.messageId === messageId(proof.sampleId) &&
      freshProofDate(proof.verifiedAt);
  } catch {
    return false;
  }
}

function explicitRejection(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { response, responseCode } = error as Record<string, unknown>;
  return typeof responseCode === "number" && typeof response === "string" &&
    /^[45][0-9]{2}(?:[ -]|$)/.test(response) &&
    Number(response.slice(0, 3)) === responseCode;
}

export function createGmail(
  config: GmailConfig,
  mockTransport?: GmailTransport,
) {
  const ready = () => hasProof(config);
  // The database independently checks this value against its own UUID.
  const mailboxId = (): string | null => ready() ? JSON.parse(config.proof).mailboxId : null;

  async function send(input: SendInput): Promise<SendResult> {
    if (!ready()) return { status: "failed", beforeSmtp: "identity_unavailable" };
    const reply = input.inReplyTo;
    if (
      !validCustomer(input.to) || typeof input.id !== "string" ||
      !UUID.test(input.id) ||
      typeof input.subject !== "string" || UNSAFE_HEADER.test(input.subject) ||
      typeof input.text !== "string" ||
      (input.html !== undefined && typeof input.html !== "string") ||
      (reply !== undefined &&
        (typeof reply !== "string" || reply.length > 998 ||
          UNSAFE_HEADER.test(reply) || !REPLY_ID.test(reply)))
    ) return { status: "failed" };

    let attachments: SendMailOptions["attachments"];
    try {
      attachments =
        (input.files === undefined ? [] : validateFiles(input.files)).map((
          file,
        ) => ({
          filename: file.filename,
          content: file.content,
          encoding: "base64",
          contentType: fileContentType(file.filename),
        }));
    } catch {
      return { status: "failed" };
    }

    const id = messageId(input.id);
    const text = input.text.replaceAll("\x00", "");
    try {
      const transport = mockTransport ?? createTransport({
        host: "smtp.gmail.com",
        port: 465,
        secure: true,
        tls: { rejectUnauthorized: true },
        auth: { user: config.user, pass: config.password },
        forceAuth: true,
        connectionTimeout: 10_000,
        greetingTimeout: 5_000,
        socketTimeout: 15_000,
        logger: false,
        debug: false,
        transactionLog: false,
        disableFileAccess: true,
        disableUrlAccess: true,
      });
      const receipt = await transport.sendMail({
        from: { name: "CureMed Kuwait", address: MAILBOX },
        replyTo: MAILBOX,
        to: input.to,
        envelope: { from: MAILBOX, to: [input.to] },
        messageId: id,
        inReplyTo: reply,
        references: reply,
        subject: input.subject,
        text: text || { content: "" },
        html: input.html?.replaceAll("\x00", "") || formatOrderMail(text),
        attachments,
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
      return receipt.messageId === id &&
          /^250(?:[ -]|$)/.test(receipt.response) &&
          receipt.accepted.length === 1 && receipt.accepted[0] === input.to &&
          receipt.rejected.length === 0
        ? { status: "sent", provider_id: id }
        : { status: "uncertain" };
    } catch (error) {
      return { status: explicitRejection(error) ? "failed" : "uncertain" };
    }
  }

  return { ready, mailboxId, send };
}
