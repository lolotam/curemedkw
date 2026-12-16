import type { MailProvider } from "./order-mail-delivery.ts";
import { createResend } from "./order-mail-resend.ts";
import { createGmail } from "./order-mail-gmail.ts";

const env = (name: string) => Deno.env.get(name) ?? "";

// No connection, login or outbound call is made while reading configuration.
export function mailProvider(): MailProvider {
  const sendKey = env("ORDER_RESEND_SEND_KEY");
  const readKey = env("ORDER_RESEND_READ_KEY");
  return {
    resend: createResend({ sendKey, readKey, webhookSecret: env("ORDER_RESEND_WEBHOOK_SECRET") }),
    resendReady: [sendKey, readKey].every(key => /^[!-~]+$/.test(key)),
    gmail: createGmail({
      user: env("ORDER_GMAIL_USER"),
      password: env("ORDER_GMAIL_APP_PASSWORD"),
      environment: env("SUPABASE_URL"),
      revision: env("ORDER_GMAIL_CONFIG_REVISION"),
      proof: env("ORDER_GMAIL_IDENTITY_PROOF"),
    }),
  };
}
