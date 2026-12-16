import { readAction, type MailAction } from "./actions.ts";
import type { createMailAI } from "./ai.ts";
import { handleOptions, isAllowedOrigin, jsonError, jsonResponse } from "../_shared/cors.ts";
import { deliverOrderMail, type MailProvider, type MailRpc } from "../_shared/order-mail-delivery.ts";
import { validCustomer } from "../_shared/order-mail-resend.ts";
import type { ShipaAdminAuthorization } from "../_shared/shipa-auth.ts";

interface Options {
  ai: ReturnType<typeof createMailAI>;
  rpc: MailRpc;
  provider: MailProvider;
  authorize: (request: Request) => Promise<ShipaAdminAuthorization>;
}

async function adminAction(request: Request, options: Options) {
  const access = await options.authorize(request);
  if (!access.ok) return jsonError(request, access.code, "Administrator access required.", access.status);
  const input = await readAction(request);
  if (!input) return jsonError(request, "invalid_request", "Invalid request.", 400);
  return await performAction(options, input, request, access.actor.userId);
}

async function performAction(options: Options, input: MailAction, request: Request, actor: string) {
  const { rpc, provider } = options;
  switch (input.action) {
    case "provider":
    case "setProvider": {
      const binding = provider.gmail.mailboxId();
      if (input.action === "setProvider" && !(input.provider === "gmail" ? binding : provider.resendReady)) {
        return jsonError(request, "provider_unavailable", "The selected sender is not ready.", 409);
      }
      const state = (input.action === "provider"
        ? await rpc("omi_provider", { p_actor: actor })
        : await rpc("omi_set_provider", {
          p_actor: actor, p_provider: input.provider, p_revision: input.revision, p_mailbox_id: binding,
        })) as { mode: string; provider: string; revision: number; mailbox_id: string } | null;
      if (!state || typeof state !== "object") {
        return jsonError(request, "provider_conflict", "Check the current mode and pending sends, then refresh.", 409);
      }
      return jsonResponse(request, {
        mode: state.mode, provider: state.provider, revision: state.revision,
        ready: { gmail: !!binding && binding === state.mailbox_id, resend: provider.resendReady },
      });
    }
    case "list":
      return jsonResponse(request, await rpc("omi_list", {
        p_filter: input.filter, p_search: input.search, p_offset: input.offset,
      }));
    case "open": {
      const detail = await rpc("omi_open", { p_id: input.id, p_trash: input.trash ?? false }) as
        { email: string; can_reply: boolean } | null;
      if (!detail) return jsonError(request, "not_found", "Conversation unavailable.", 404);
      return jsonResponse(request, { ...detail, can_reply: detail.can_reply && validCustomer(detail.email) });
    }
    case "read":
      return jsonResponse(request, { ok: await rpc("omi_read", { p_id: input.id, p_last_id: input.last_id }) });
    case "delivery":
      return jsonResponse(request, await rpc("omi_delivery", {
        p_actor: actor, p_request_id: input.request_id, p_draft_id: input.draft_id ?? null,
      }));
    case "trash":
    case "restore": {
      const count = await rpc("omi_trash", { p_ids: input.ids, p_trash: input.action === "trash" });
      return jsonResponse(request, { ok: true, count });
    }
    case "drafts":
    case "deleteDraft":
    case "saveDraft":
      return jsonResponse(request, await rpc("omi_draft", {
        p_action: input.action, p_actor: actor, p_id: "id" in input ? input.id : null,
        p_payload: "payload" in input ? input.payload : null,
      }));
    case "aiPreview":
    case "aiApply":
      return jsonResponse(request, await options.ai(actor, input));
    case "download": {
      const file = await rpc("omi_download", { p_id: input.id, p_index: input.index });
      return file ? jsonResponse(request, file) : jsonError(request, "not_found", "File unavailable.", 404);
    }
    case "compose":
    case "forward":
    case "reply": {
      const content = { actor, requestId: input.request_id, draftId: input.draft_id, text: input.body, files: input.files };
      const status = await deliverOrderMail(rpc, provider, input.action === "reply"
        ? { ...content, kind: "reply", threadId: input.id }
        : { ...content, kind: input.action, to: input.to.trim().toLowerCase(), subject: input.subject.trim() });
      return status ? jsonResponse(request, { status })
        : jsonError(request, "reply_disabled", "Reply unavailable.", 409);
    }
  }
}

async function inbound(request: Request, options: Options) {
  const mail = await options.provider.resend.receive(request);
  if (mail && await options.rpc("omi_receive", { p_mail: mail }) !== true) {
    throw new Error("storage_unavailable");
  }
  return jsonResponse(request, { ok: true });
}

export function createOrderInboxHandler(options: Options) {
  return async (request: Request): Promise<Response> => {
    const origin = request.headers.get("origin");
    if (origin && !isAllowedOrigin(origin)) return jsonError(request, "forbidden", "Origin refused.", 403);
    const preflight = handleOptions(request);
    if (preflight) return preflight;
    if (request.method !== "POST") return jsonError(request, "method_not_allowed", "POST required.", 405);
    try {
      const isWebhook = new URL(request.url).pathname.endsWith("/webhook");
      const response = await (isWebhook ? inbound(request, options) : adminAction(request, options));
      response.headers.set("Cache-Control", "no-store");
      return response;
    } catch (error) {
      if (error instanceof Error && error.message === "draft_conflict") {
        return jsonError(request, "draft_conflict", "This draft has a different delivery attempt.", 409);
      }
      if (error instanceof Error && ["preview_expired", "invalid_files", "invalid_recipient"].includes(error.message)) {
        return jsonError(request, error.message, "Please review your request.", 400);
      }
      if (error instanceof Error && error.message === "ai_unavailable") {
        return jsonError(request, "ai_unavailable", "Writing assistant unavailable.", 503);
      }
      if (error instanceof Error && error.message === "invalid_signature") {
        return jsonError(request, "unauthorized", "Signature required.", 401);
      }
      if (error instanceof Error && error.message === "invalid_payload") {
        return jsonError(request, "invalid_payload", "Invalid message.", 400);
      }
      return jsonError(request, "inbox_unavailable", "Inbox unavailable.", 503);
    }
  };
}
