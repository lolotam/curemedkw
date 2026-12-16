import type { MailAttachment } from "@/lib/orderInbox";

export const MAX_FILES = 10;
export const MAX_BYTES = 10_000_000;
const EXTENSIONS = ["jpg", "jpeg", "png", "gif", "webp", "mp3", "wav", "m4a", "mp4", "mov", "pdf", "docx", "xlsx", "pptx"];
export const FILE_ACCEPT = EXTENSIONS.map((extension) => "." + extension).join(",");

export function allowedFile(filename: string) {
  const extension = filename.slice(filename.lastIndexOf(".") + 1).toLowerCase();
  return filename.length <= 200 && filename.trim() === filename && !filename.startsWith(".")
    && filename.includes(".") && EXTENSIONS.includes(extension)
    && !/[<>:"/\\|?*\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(filename)
    && !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:[ .]|$)/i.test(filename);
}

export function attachmentError(files: { name: string; size: number }[]) {
  if (files.length > MAX_FILES) return "Attach up to 10 files.";
  if (files.some(({ name }) => !allowedFile(name))) return "One or more file types are unsupported.";
  if (files.reduce((total, file) => total + file.size, 0) > MAX_BYTES) return "Attachments must total 10 MB or less.";
  return "";
}

export function encodeFile(file: File): Promise<MailAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onabort = reject;
    reader.onload = () => {
      if (typeof reader.result !== "string") {
        reject(new Error("file_unreadable"));
        return;
      }
      resolve({ filename: file.name, content: reader.result.split(",")[1] });
    };
    reader.readAsDataURL(file);
  });
}

export function decodeFile(attachment: MailAttachment) {
  const bytes = Uint8Array.from(atob(attachment.content), (character) => character.charCodeAt(0));
  return new File([bytes], attachment.filename, { type: "application/octet-stream" });
}

export function downloadAttachment(attachment: MailAttachment) {
  const file = decodeFile(attachment);
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
