export type MailFile = { filename: string; content: string };

export const MAX_MAIL_FILES = 10;
export const MAX_MAIL_FILE_BYTES = 10_000_000;

const TYPES: Readonly<Record<string, string>> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  mp4: "video/mp4",
  mov: "video/quicktime",
  docx:
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx:
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

function extension(filename: unknown): string {
  if (
    typeof filename !== "string" || filename.length > 200 ||
    filename.trim() !== filename || filename.startsWith(".") ||
    /[<>:"/\\|?*\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(filename) ||
    /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:[ .]|$)/i.test(filename)
  ) return "";
  return /\.([a-z0-9]+)$/i.exec(filename)?.[1].toLowerCase() ?? "";
}

export function fileContentType(filename: unknown): string | undefined {
  const suffix = extension(filename);
  return Object.hasOwn(TYPES, suffix) ? TYPES[suffix] : undefined;
}

function matches(bytes: Uint8Array, offset: number, prefix: string): boolean {
  return Array.from(prefix).every((char, index) =>
    bytes[offset + index] === char.charCodeAt(0)
  );
}

const PACKAGE_PARTS: Record<string, string> = {
  docx: "word/document.xml",
  xlsx: "xl/workbook.xml",
  pptx: "ppt/presentation.xml",
};

function safeZipExtras(zip: DataView, start: number, end: number): boolean {
  for (let cursor = start; cursor < end;) {
    if (cursor + 4 > end) return false;
    const type = zip.getUint16(cursor, true);
    const length = zip.getUint16(cursor + 2, true);
    cursor += length + 4;
    // ZIP64 can override size/offset fields. Unicode Path can alias a part name.
    if (cursor > end || type === 0x0001 || type === 0x7075) return false;
  }
  return true;
}

function officePackage(bytes: Uint8Array, suffix: string): boolean {
  if (!matches(bytes, 0, "PK\x03\x04") || bytes.length < 22) return false;
  const zip = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // OOXML uses ZIP. Confirm the package structure without expanding entries.
  const end = bytes.length - 22;
  const entries = zip.getUint16(end + 10, true);
  const directory = zip.getUint32(end + 16, true);
  if (
    !matches(bytes, end, "PK\x05\x06") || zip.getUint32(end + 4, true) !== 0 ||
    zip.getUint16(end + 8, true) !== entries ||
    zip.getUint16(end + 20, true) !== 0 || directory < 30 ||
    directory + zip.getUint32(end + 12, true) !== end
  ) return false;

  const decoder = new TextDecoder("utf-8", { fatal: true });
  const names = new Map<string, number>();
  const ranges: Array<[number, number]> = [];
  let cursor = directory;
  for (let index = 0; index < entries; index++) {
    if (cursor + 46 > end || !matches(bytes, cursor, "PK\x01\x02")) {
      return false;
    }
    const flags = zip.getUint16(cursor + 8, true);
    const method = zip.getUint16(cursor + 10, true);
    const crc = zip.getUint32(cursor + 16, true);
    const compressed = zip.getUint32(cursor + 20, true);
    const expanded = zip.getUint32(cursor + 24, true);
    const nameLength = zip.getUint16(cursor + 28, true);
    const local = zip.getUint32(cursor + 42, true);
    const disk = zip.getUint16(cursor + 34, true);
    const nameStart = cursor + 46;
    const extraStart = nameStart + nameLength;
    const extraEnd = extraStart + zip.getUint16(cursor + 30, true);
    cursor = extraEnd + zip.getUint16(cursor + 32, true);
    if (
      cursor > end || !nameLength || disk !== 0 || (flags & ~0x80e) !== 0 ||
      (method !== 0 && method !== 8) ||
      (method === 0 && compressed !== expanded) ||
      !safeZipExtras(zip, extraStart, extraEnd) || local + 30 > directory ||
      !matches(bytes, local, "PK\x03\x04") ||
      zip.getUint16(local + 6, true) !== flags ||
      zip.getUint16(local + 8, true) !== method ||
      zip.getUint16(local + 26, true) !== nameLength
    ) return false;
    const dataStart = local + 30 + nameLength + zip.getUint16(local + 28, true);
    const partName = bytes.subarray(nameStart, nameStart + nameLength);
    if (
      dataStart + compressed > directory ||
      !safeZipExtras(zip, local + 30 + nameLength, dataStart) ||
      !partName.every((byte, index) => byte === bytes[local + 30 + index])
    ) return false;

    let partEnd = dataStart + compressed;
    if ((flags & 8) !== 0) {
      if (matches(bytes, partEnd, "PK\x07\x08")) partEnd += 4;
      if (
        partEnd + 12 > directory || zip.getUint32(partEnd, true) !== crc ||
        zip.getUint32(partEnd + 4, true) !== compressed ||
        zip.getUint32(partEnd + 8, true) !== expanded
      ) return false;
      partEnd += 12;
    } else if (
      zip.getUint32(local + 14, true) !== crc ||
      zip.getUint32(local + 18, true) !== compressed ||
      zip.getUint32(local + 22, true) !== expanded
    ) return false;

    let name: string;
    try {
      name = decoder.decode(partName).toLowerCase();
    } catch {
      return false;
    }
    if (
      names.has(name) || name.startsWith("/") || name.includes("//") ||
      /[\\:%\p{Cc}\p{Cf}]|(?:^|\/)\.{1,2}(?:\/|$)/u.test(name) ||
      /(?:^|\/)(?:vbaproject|vbadata|activex|embeddings|macrosheets|customui)/
        .test(name) ||
      /\.(?:bin|exe|dll|com|bat|cmd|js|vbs|ps1|html?|svg|docm|xlsm|pptm)$/i
        .test(name)
    ) return false;
    names.set(name, expanded);
    ranges.push([local, partEnd]);
  }
  if (cursor !== end) return false;
  let next = 0;
  for (
    const [start, stop] of ranges.sort((left, right) => left[0] - right[0])
  ) {
    if (start !== next) return false;
    next = stop;
  }
  return next === directory &&
    ["[content_types].xml", "_rels/.rels", PACKAGE_PARTS[suffix]].every(
      (part) => (names.get(part) ?? 0) > 0,
    );
}

function hasSignature(bytes: Uint8Array, suffix: string): boolean {
  switch (suffix) {
    case "pdf":
      return bytes.length >= 8 && matches(bytes, 0, "%PDF-") &&
        (bytes[5] === 49 || bytes[5] === 50) && bytes[6] === 46 &&
        bytes[7] >= 48 && bytes[7] <= 57;
    case "jpg":
    case "jpeg":
      return matches(bytes, 0, "\xff\xd8\xff");
    case "png":
      return matches(bytes, 0, "\x89PNG\r\n\x1a\n");
    case "gif":
      return matches(bytes, 0, "GIF87a") || matches(bytes, 0, "GIF89a");
    case "webp":
      return matches(bytes, 0, "RIFF") && matches(bytes, 8, "WEBP");
    case "wav":
      return matches(bytes, 0, "RIFF") && matches(bytes, 8, "WAVE");
    case "mp3":
      return matches(bytes, 0, "ID3") ||
        (bytes.length >= 4 && bytes[0] === 0xff &&
          (bytes[1] & 0xe0) === 0xe0 && (bytes[1] & 0x06) === 0x02 &&
          (bytes[1] & 0x18) !== 0x08 && (bytes[2] & 0xf0) !== 0xf0 &&
          (bytes[2] & 0x0c) !== 0x0c);
    case "m4a":
    case "mp4":
    case "mov": {
      if (bytes.length < 16 || !matches(bytes, 4, "ftyp")) return false;
      const boxSize = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0);
      if (boxSize < 16 || boxSize > bytes.length || boxSize % 4 !== 0) {
        return false;
      }
      if (suffix === "m4a") return matches(bytes, 8, "M4A ");
      if (suffix === "mov") return matches(bytes, 8, "qt  ");
      return [
        "isom",
        "iso2",
        "iso4",
        "iso5",
        "iso6",
        "mp41",
        "mp42",
        "avc1",
        "M4V ",
        "dash",
      ].some((brand) => matches(bytes, 8, brand));
    }
    case "docx":
    case "xlsx":
    case "pptx":
      return officePackage(bytes, suffix);
    default:
      return false;
  }
}

function encodeBase64(bytes: Uint8Array): string {
  // Multiples of three keep padding confined to the last chunk.
  const chunkSize = 24 * 1024;
  const chunks: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    chunks.push(
      btoa(String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))),
    );
  }
  return chunks.join("");
}

export function mailFileFromBytes(
  filename: string,
  bytes: Uint8Array,
): MailFile {
  if (
    bytes.length === 0 || bytes.length > MAX_MAIL_FILE_BYTES ||
    !hasSignature(bytes, extension(filename))
  ) throw new Error("invalid_files");
  return { filename, content: encodeBase64(bytes) };
}

export function validateFiles(files: MailFile[]): MailFile[] {
  if (!Array.isArray(files) || files.length > MAX_MAIL_FILES) {
    throw new Error("invalid_files");
  }
  let total = 0;
  const validated: MailFile[] = [];
  for (const file of files) {
    if (
      !file || !fileContentType(file.filename) ||
      typeof file.content !== "string" ||
      !file.content.length ||
      file.content.length > Math.ceil((MAX_MAIL_FILE_BYTES - total) / 3) * 4
    ) throw new Error("invalid_files");

    let bytes: Uint8Array;
    try {
      const decoded = atob(file.content);
      bytes = new Uint8Array(decoded.length);
      for (let index = 0; index < bytes.length; index++) {
        bytes[index] = decoded.charCodeAt(index);
      }
    } catch {
      throw new Error("invalid_files");
    }
    total += bytes.length;
    if (total > MAX_MAIL_FILE_BYTES) throw new Error("invalid_files");
    const checked = mailFileFromBytes(file.filename, bytes);
    if (checked.content !== file.content) throw new Error("invalid_files");
    validated.push(checked);
  }
  return validated;
}
