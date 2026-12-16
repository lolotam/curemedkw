import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { redactMail } from "./ai-redaction.ts";
import {
  callMailModel,
  isProvider,
  providerKey,
  type Slot,
} from "./ai-provider.ts";

type Mode = "suggest" | "rewrite";
type Input =
  | { action: "aiPreview"; mode: Mode; text: string; id?: string }
  | { action: "aiApply"; mode: Mode; text: string; token: string };

interface Options {
  fetcher?: typeof fetch;
  env?: (key: string) => string;
  now?: () => number;
}

const encoder = new TextEncoder();
const approvalTtlMs = 5 * 60 * 1000;
const unavailable = () => new Error("ai_unavailable");

async function primarySlot(admin: SupabaseClient): Promise<Slot> {
  const { data, error } = await admin.from("site_settings").select("value")
    .eq("key", "ai_import_models").maybeSingle();
  const slot = Array.isArray(data?.value?.chat)
    ? data.value.chat[0]
    : undefined;
  if (error || !isProvider(slot?.provider) || typeof slot.model !== "string") {
    throw unavailable();
  }
  const model = slot.model.trim();
  if (!/^[a-z0-9][a-z0-9._:/@+-]{0,199}$/i.test(model)) throw unavailable();
  return { provider: slot.provider, model };
}

async function redactions(
  admin: SupabaseClient,
  id?: string,
): Promise<string[]> {
  if (id === undefined) return [];
  const { data, error } = await admin.rpc("omi_ai_redactions", { p_id: id });
  if (
    error || !Array.isArray(data) ||
    data.some((value) => typeof value !== "string")
  ) {
    throw unavailable();
  }
  return data;
}

function approvalData(
  actor: string,
  mode: Mode,
  text: string,
  slot: Slot,
  expiry: number,
) {
  return encoder.encode(JSON.stringify([
    "order-inbox-ai-v1",
    expiry,
    actor,
    mode,
    slot.provider,
    slot.model,
    text,
  ]));
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

async function verifyApproval(
  key: CryptoKey,
  token: string,
  now: number,
  actor: string,
  input: Input,
  slot: Slot,
) {
  const match = /^(0|[1-9]\d{0,15})\.([a-f0-9]{64})$/.exec(token);
  if (!match) return false;
  const expiry = Number(match[1]);
  if (
    !Number.isSafeInteger(expiry) || expiry <= now ||
    expiry > now + approvalTtlMs
  ) return false;
  const signature = Uint8Array.from(
    match[2].match(/../g)!,
    (pair) => parseInt(pair, 16),
  );
  return await crypto.subtle.verify(
    "HMAC",
    key,
    signature,
    approvalData(actor, input.mode, input.text, slot, expiry),
  );
}

export function createMailAI(admin: SupabaseClient, options: Options = {}) {
  const {
    fetcher = fetch,
    env = (key) => Deno.env.get(key) ?? "",
    now = Date.now,
  } = options;

  return async (
    actor: string,
    input: Input,
  ): Promise<{ text: string; token?: string; model?: string }> => {
    try {
      if (!actor || !input.text.trim() || input.text.length > 10_000) {
        throw unavailable();
      }
      const secret = env("ORDER_MAIL_PREVIEW_SECRET");
      if (!secret.trim() || encoder.encode(secret).byteLength < 32) {
        throw unavailable();
      }
      const slot = await primarySlot(admin);
      const model = slot.provider + ":" + slot.model;
      const key = await crypto.subtle.importKey(
        "raw",
        encoder.encode(secret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign", "verify"],
      );
      const credential = env(providerKey(slot.provider));
      if (input.action === "aiPreview") {
        if (!credential.trim()) throw unavailable();
        const sensitive = await redactions(admin, input.id);
        const text = redactMail(input.text, [...sensitive, secret, credential]);
        if (
          !text || text.length > 10_000 ||
          !text.replaceAll("[redacted]", "").trim()
        ) {
          throw unavailable();
        }
        const expiry = now() + approvalTtlMs;
        const signature = await crypto.subtle.sign(
          "HMAC",
          key,
          approvalData(actor, input.mode, text, slot, expiry),
        );
        return {
          text,
          token: expiry + "." + hex(new Uint8Array(signature)),
          model,
        };
      }

      if (!await verifyApproval(key, input.token, now(), actor, input, slot)) {
        throw new Error("preview_expired");
      }
      if (!credential.trim()) throw unavailable();
      const draft = await callMailModel(
        fetcher,
        slot,
        credential,
        input.mode,
        input.text,
      );
      const text = redactMail(draft, [secret, credential]);
      if (
        !text || text.length > 5000 || !text.replaceAll("[redacted]", "").trim()
      ) {
        throw unavailable();
      }
      return { text, model };
    } catch (error) {
      if (error instanceof Error && error.message === "preview_expired") {
        throw error;
      }
      throw unavailable();
    }
  };
}
