import {
  fileContentType,
  type MailFile,
  MAX_MAIL_FILE_BYTES,
  MAX_MAIL_FILES,
  validateFiles,
} from "../../_shared/order-mail-files.ts";

function file(filename: string, signature: string): MailFile {
  return { filename, content: btoa(signature) };
}

function invalid(files: MailFile[]): void {
  try {
    validateFiles(files);
  } catch (error) {
    if (error instanceof Error && error.message === "invalid_files") return;
    throw error;
  }
  throw new Error("Expected invalid_files");
}

function zip(parts: string[]): string {
  const encoder = new TextEncoder();
  const names = parts.map((name) => encoder.encode(name));
  const namesLength = names.reduce((sum, name) => sum + name.length, 0);
  const entry = encoder.encode("<placeholder/>");
  const directory = (30 + entry.length) * names.length + namesLength;
  const directorySize = 46 * names.length + namesLength;
  const end = directory + directorySize;
  const bytes = new Uint8Array(end + 22);
  const view = new DataView(bytes.buffer);
  let local = 0;
  let central = directory;
  for (const name of names) {
    view.setUint32(local, 0x04034b50, true);
    view.setUint32(local + 18, entry.length, true);
    view.setUint32(local + 22, entry.length, true);
    view.setUint16(local + 26, name.length, true);
    bytes.set(name, local + 30);
    bytes.set(entry, local + 30 + name.length);
    view.setUint32(central, 0x02014b50, true);
    view.setUint32(central + 20, entry.length, true);
    view.setUint32(central + 24, entry.length, true);
    view.setUint16(central + 28, name.length, true);
    view.setUint32(central + 42, local, true);
    bytes.set(name, central + 46);
    local += 30 + name.length + entry.length;
    central += 46 + name.length;
  }
  view.setUint32(end, 0x06054b50, true);
  view.setUint16(end + 8, names.length, true);
  view.setUint16(end + 10, names.length, true);
  view.setUint32(end + 12, directorySize, true);
  view.setUint32(end + 16, directory, true);
  return btoa(String.fromCharCode(...bytes));
}

Deno.test("validateFiles accepts formats with matching signatures and canonical base64", () => {
  const files = [
    file("order.PDF", "%PDF-1.7"),
    file("photo.jpeg", "\xff\xd8\xff"),
    file("label.png", "\x89PNG\r\n\x1a\n"),
    file("photo.gif", "GIF89a"),
    file("photo.webp", "RIFF\x00\x00\x00\x00WEBP"),
    file("call.wav", "RIFF\x00\x00\x00\x00WAVE"),
    file("call.mp3", "\xff\xfb\x90\x64"),
    file("call.m4a", "\x00\x00\x00\x10ftypM4A \x00\x00\x00\x00"),
    file("clip.mp4", "\x00\x00\x00\x10ftypmp42\x00\x00\x00\x00"),
    file("clip.mov", "\x00\x00\x00\x10ftypqt  \x00\x00\x00\x00"),
  ];
  if (JSON.stringify(validateFiles(files)) !== JSON.stringify(files)) {
    throw new Error("Validated files differ from input");
  }
  if (fileContentType("Label.PNG") !== "image/png") {
    throw new Error("Expected a case-insensitive MIME type lookup");
  }
});

Deno.test("validateFiles rejects unsafe names, unsupported types and malformed content", () => {
  for (
    const name of [
      "../invoice.pdf",
      "..\\invoice.pdf",
      "folder/invoice.pdf",
      ".hidden.pdf",
      "invoice.pdf ",
      " invoice.pdf",
      "invoice\n.pdf",
      "invoice\x00.pdf",
      "invoice\u202e.pdf",
      "nul.pdf",
      "invoice.pdf.exe",
      "script.html",
      "logo.svg",
      "word.docm",
      "sheet.xlsm",
      "slides.pptm",
      "legacy.doc",
    ]
  ) invalid([file(name, "%PDF-1.7")]);
  for (
    const content of [
      "",
      "not base64",
      "data:application/pdf;base64,JVBERi0xLjc=",
      "JVBERi0xLjc",
      "JVBE\nRi0xLjc=",
      "JVBERi0xLjd=",
    ]
  ) {
    invalid([{ filename: "document.pdf", content }]);
  }
  invalid([file("photo.jpg", "<svg>")]);
  invalid([file("label.png", "%PDF-1.7")]);
  invalid([file("invoice.pdf", "MZ\x90\x00")]);
  invalid([file("clip.mp4", "\x00\x00\x00\x10ftypavif\x00\x00\x00\x00")]);
  invalid([file("standard.m4a", "\x00\x00\x00\x10ftypmp42\x00\x00\x00\x00")]);
  invalid([, file("order.pdf", "%PDF-1.7")] as MailFile[]);
});

Deno.test("validateFiles checks Office package parts and rejects generic ZIP and macros", () => {
  const required = ["[Content_Types].xml", "_rels/.rels"];
  validateFiles([
    {
      filename: "order.docx",
      content: zip([...required, "word/document.xml"]),
    },
    { filename: "order.xlsx", content: zip([...required, "xl/workbook.xml"]) },
    {
      filename: "order.pptx",
      content: zip([...required, "ppt/presentation.xml"]),
    },
  ]);
  invalid([file("order.docx", "PK\x03\x04")]);
  invalid([{
    filename: "order.docx",
    content: zip([...required, "xl/workbook.xml"]),
  }]);
  for (
    const part of [
      "word/vbaProject.bin",
      "word/vbaData.xml",
      "word/activeX/activeX1.xml",
      "word/embeddings/embedded.xlsx",
      "word/../evil.exe",
      "word/DOCUMENT.xml",
    ]
  ) {
    invalid([{
      filename: "order.docx",
      content: zip([...required, "word/document.xml", part]),
    }]);
  }
});

Deno.test("validateFiles caps count and total decoded bytes", () => {
  const maximum = {
    filename: "limit.pdf",
    content: btoa("%PDF-1.7" + "\x00".repeat(MAX_MAIL_FILE_BYTES - 8)),
  };
  validateFiles([maximum]);
  invalid([maximum, file("over.pdf", "%PDF-1.7")]);
  const small = file("small.pdf", "%PDF-1.7");
  validateFiles(Array.from({ length: MAX_MAIL_FILES }, () => small));
  invalid(Array.from({ length: MAX_MAIL_FILES + 1 }, () => small));
});
