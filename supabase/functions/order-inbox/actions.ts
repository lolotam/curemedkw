import { z } from "npm:zod@3";

const id = z.string().uuid();
const field = z.string().max(240).regex(/^[^\p{Cc}\p{Zl}\p{Zp}]*$/u);
const body = z.string().max(10000).refine(text => !text.includes("\0"));
const content = {
  body: body.refine(text => text.trim().length > 0),
  request_id: id,
  draft_id: id.optional(),
  files: z.array(z.object({ filename: z.string().max(255), content: z.string().max(13_333_336) }).strict()).max(10).optional(),
};
const envelope = { ...content, to: field, subject: field.refine(text => text.trim().length > 0) };
const ai = { mode: z.enum(["suggest", "rewrite"]), text: body };
const ids = z.array(id).min(1).max(100);
const payload = z.object({
  mode: z.enum(["compose", "reply", "forward"]), to: field, subject: field, body,
  threadId: id.optional(), reattach: z.boolean().optional(),
}).strict();

const action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("provider") }).strict(),
  z.object({ action: z.literal("setProvider"), provider: z.enum(["gmail", "resend"]),
    revision: z.number().int().min(0).max(2147483647) }).strict(),
  z.object({ action: z.literal("list"), filter: z.enum(["all", "inbox", "unread", "failed", "sent", "held", "trash"]),
    search: z.string().trim().max(200), offset: z.number().int().min(0).max(1_000_000) }).strict(),
  z.object({ action: z.literal("open"), id, trash: z.boolean().optional() }).strict(),
  z.object({ action: z.literal("read"), id, last_id: id.nullable() }).strict(),
  z.object({ action: z.literal("delivery"), request_id: id, draft_id: id.optional() }).strict(),
  z.object({ action: z.literal("reply"), id, ...content }).strict(),
  z.object({ action: z.literal("compose"), ...envelope }).strict(),
  z.object({ action: z.literal("forward"), ...envelope }).strict(),
  z.object({ action: z.literal("trash"), ids }).strict(),
  z.object({ action: z.literal("restore"), ids }).strict(),
  z.object({ action: z.literal("drafts") }).strict(),
  z.object({ action: z.literal("saveDraft"), id, payload }).strict(),
  z.object({ action: z.literal("deleteDraft"), id }).strict(),
  z.object({ action: z.literal("download"), id, index: z.number().int().min(0).max(9) }).strict(),
  z.object({ action: z.literal("aiPreview"), ...ai, id: id.optional() }).strict(),
  z.object({ action: z.literal("aiApply"), ...ai, token: z.string().max(256) }).strict(),
]);

export type MailAction = z.infer<typeof action>;

export async function readAction(request: Request) {
  // JSON envelope includes base64 plus bounded metadata for at most 10 MB.
  const limit = 14_000_000;
  if (Number(request.headers.get("content-length")) > limit || !request.body) return null;
  let size = 0;
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  for await (const chunk of request.body) {
    size += chunk.length;
    if (size > limit) return null;
    chunks.push(new Uint8Array(chunk));
  }
  const parsed = action.safeParse(await new Response(new Blob(chunks)).json().catch(() => null));
  return parsed.success ? parsed.data : null;
}
