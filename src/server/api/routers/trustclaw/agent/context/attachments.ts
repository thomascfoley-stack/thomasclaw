import { APICallError, RetryError, type UserModelMessage } from "ai";
import { z } from "zod";
import { db } from "~/server/clients/db";

// Files attached to chat messages. A message's content carries one marker per
// file; the bytes are a ChatAttachment row under the marker's id. Messages
// from before files were kept, and incognito ones, have markers without an id.

// How much of what was attached earlier goes back to the model with each turn:
// as much as one message may carry, newest first, so a retried message always
// gets all of its own files. Anything older is only named.
const MAX_EARLIER_FILES = 8;
const MAX_EARLIER_BYTES = 3 * 1024 * 1024;
// Text files are pasted into the message, so this is also how much text goes
// back from before the newest message: more would soon fill the model's window.
const MAX_TEXT_FILE_CHARS = 200_000;

const fileMarkerSchema = z.object({
  type: z.literal("file-attachment"),
  name: z.string(),
  mediaType: z.string(),
  id: z.string().optional(),
  size: z.number().optional(),
});

export type FileMarker = z.infer<typeof fileMarkerSchema>;

export interface AttachedFile {
  name: string;
  mediaType: string;
  bytes: Uint8Array<ArrayBuffer>;
}

// What the model takes as it is.
export interface AcceptedFiles {
  images: boolean;
  pdfs: boolean;
}

export interface EarlierFiles {
  byId: ReadonlyMap<string, AttachedFile>;
  accepts: AcceptedFiles;
}

type UserContent = UserModelMessage["content"];

export function fileMarkers(content: unknown): FileMarker[] {
  if (!Array.isArray(content)) return [];
  return content.flatMap((part) => {
    const parsed = fileMarkerSchema.safeParse(part);
    return parsed.success ? [parsed.data] : [];
  });
}

const TEXT_FILE_RE = /\.(csv|tsv|txt|md|markdown|json|ya?ml|xml|log)$/i;
const TEXT_MEDIA_TYPES = [
  "application/json",
  "application/xml",
  "application/csv",
];

function isTextual(file: Pick<AttachedFile, "name" | "mediaType">): boolean {
  return (
    file.mediaType.startsWith("text/") ||
    TEXT_MEDIA_TYPES.includes(file.mediaType) ||
    TEXT_FILE_RE.test(file.name)
  );
}

// A user turn as the model reads it. Pictures and PDFs are native model parts
// where the model takes them; text-like files are inlined into the message
// text.
export function withFiles(
  text: string,
  files: readonly AttachedFile[],
  accepts: AcceptedFiles,
): UserContent {
  const media: Exclude<UserContent, string> = [];
  for (const file of files) {
    const isImage = file.mediaType.startsWith("image/");
    if (isImage && !accepts.images) {
      text += `\n\n[Attached picture "${file.name}" - this model can't look at pictures; tell the user, and suggest switching to a model that can.]`;
    } else if (isImage) {
      media.push({
        type: "image",
        image: file.bytes,
        mediaType: file.mediaType,
      });
    } else if (file.mediaType === "application/pdf" && accepts.pdfs) {
      media.push({
        type: "file",
        data: file.bytes,
        mediaType: "application/pdf",
        filename: file.name,
      });
    } else if (file.mediaType === "application/pdf") {
      text += `\n\n[Attached PDF "${file.name}" - this model can't read PDFs; ask the user to share it as text/CSV or switch to a Claude model to read it directly.]`;
    } else if (isTextual(file)) {
      const contents = Buffer.from(file.bytes)
        .toString("utf8")
        .slice(0, MAX_TEXT_FILE_CHARS);
      text += `\n\n--- Attached file: ${file.name} ---\n${contents}`;
    } else {
      text += `\n\n[Attached file "${file.name}" (${file.mediaType}) - unsupported format; ask the user to share it as PDF, CSV, or text if you need its contents.]`;
    }
  }
  return media.length > 0 ? [{ type: "text", text }, ...media] : text;
}

// A user turn from the stored transcript: the files that were loaded for it in
// full, the rest by name so the model can ask for them again.
export function pastUserContent(
  text: string,
  content: unknown,
  earlier?: EarlierFiles,
): UserContent {
  const files: AttachedFile[] = [];
  const named: string[] = [];
  for (const marker of fileMarkers(content)) {
    const file = marker.id ? earlier?.byId.get(marker.id) : undefined;
    if (file) files.push(file);
    else named.push(`[attached earlier: ${marker.name}]`);
  }
  if (earlier && named.length > 0) {
    named.push(
      "[Only the name is left of what is marked as attached earlier. If you need to see it, ask the user to attach it again.]",
    );
  }
  return withFiles(
    [text, ...named].filter(Boolean).join("\n"),
    files,
    earlier?.accepts ?? { images: true, pdfs: true },
  );
}

// Marks a reply that failed because the provider refused the request itself,
// not for its key, its credit or an outage.
export const REFUSED_MARK = { refused: true } as const;

const refusedPart = z.object({ refused: z.literal(true) });

export function isMarkedRefused(content: unknown): boolean {
  return (
    Array.isArray(content) &&
    content.some((part) => refusedPart.safeParse(part).success)
  );
}

// A refused question that is asked again. Any file could have been the cause,
// so from here on only its own go, not those from before it.
export function retriedAfterRefusal(content: unknown): unknown[] {
  const parts: unknown[] = Array.isArray(content) ? content : [];
  return [...parts, { type: "retried", ...REFUSED_MARK }];
}

export function wasRequestRefused(error: unknown): boolean {
  const cause = RetryError.isInstance(error) ? error.lastError : error;
  if (!APICallError.isInstance(cause) || cause.isRetryable) return false;
  // Also a 400: a low balance at Anthropic, a wrong key at Google and xAI.
  const answer = `${cause.message} ${cause.responseBody ?? ""}`;
  if (/credit balance|api key/i.test(answer)) return false;
  const status = cause.statusCode ?? 0;
  return status >= 400 && status < 500 && ![401, 402, 403].includes(status);
}

// The bytes of the files in a transcript that still go back to the model.
export async function loadEarlierFiles(
  instanceId: string,
  rows: ReadonlyArray<{ role: string; content: unknown }>,
): Promise<ReadonlyMap<string, AttachedFile>> {
  const ids: string[] = [];
  let bytes = 0;
  let textChars = 0;
  // The newest message may be the one being answered: it keeps all its files.
  let newest = true;
  for (const { role, content } of [...rows].reverse()) {
    // A file the model can't take (a picture on a text-only model, a format
    // the provider doesn't know) would get every later message refused too.
    const refused = isMarkedRefused(content);
    if (refused && role === "assistant") break;
    for (const marker of fileMarkers(content)) {
      const { id, size = 0 } = marker;
      if (!id || ids.length >= MAX_EARLIER_FILES) continue;
      if (bytes + size > MAX_EARLIER_BYTES) continue;
      const chars = isTextual(marker) ? Math.min(size, MAX_TEXT_FILE_CHARS) : 0;
      if (!newest && chars > 0 && textChars + chars > MAX_TEXT_FILE_CHARS) {
        continue;
      }
      ids.push(id);
      bytes += size;
      textChars += chars;
    }
    if (refused) break;
    if (role === "user") newest = false;
  }
  if (ids.length === 0) return new Map();
  const stored = await db.chatAttachment.findMany({
    where: { id: { in: ids }, instanceId },
    select: { id: true, name: true, mimeType: true, data: true },
  });
  return new Map(
    stored.map(({ id, name, mimeType, data }) => [
      id,
      { name, mediaType: mimeType, bytes: data },
    ]),
  );
}
