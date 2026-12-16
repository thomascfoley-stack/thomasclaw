import "server-only";
import { htmlToText } from "~/server/clients/web-fetch";
import { LIMIT_MESSAGES, MAX_DOCUMENT_CHARS } from "~/server/memory/limits";
import { readDocx } from "./extract/docx";
import { readPdf } from "./extract/pdf";
import { type FileText, UnreadableFileError } from "./extract/unreadable";

export { type FileText, UnreadableFileError };

function plainText(bytes: Uint8Array): string {
  const [first, second] = bytes;
  if (first === 0xff && second === 0xfe) {
    return new TextDecoder("utf-16le").decode(bytes);
  }
  if (first === 0xfe && second === 0xff) {
    return new TextDecoder("utf-16be").decode(bytes);
  }
  if (bytes.includes(0)) {
    throw new UnreadableFileError("That file isn't text, so it can't be read.");
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // What Excel and older programs on Windows write.
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

const EXTENSION_OF: Record<string, string> = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    "docx",
  "text/html": "html",
};

// The text of an uploaded or downloaded file, or UnreadableFileError with a
// sentence for the person. Reading stops once there is more than one document
// can hold. Callers check the size and the type first (knowledge-limits.ts).
export async function extractFileText(file: {
  name: string;
  // Only asked when the name has no ending.
  type: string;
  bytes: Uint8Array;
}): Promise<FileText> {
  const { bytes } = file;
  const ending =
    /\.(\w+)$/.exec(file.name.toLowerCase())?.[1] ?? EXTENSION_OF[file.type];
  if (ending === "pdf") return readPdf(bytes, MAX_DOCUMENT_CHARS);
  let read: FileText;
  if (ending === "docx") {
    read = await readDocx(bytes, MAX_DOCUMENT_CHARS);
  } else {
    let text = plainText(bytes);
    if (ending === "html" || ending === "htm") {
      const page = htmlToText(text);
      text = [page.title, page.text].filter(Boolean).join("\n\n");
    }
    read = { text, clipped: false };
  }
  if (!read.text.trim()) {
    throw new UnreadableFileError(LIMIT_MESSAGES.noText);
  }
  return read;
}
