import moment from "moment-timezone";
import { z } from "zod";

// What an outside agent pushes to POST /api/office/memory: everything that
// happens inside its platform, as items (a message, a routine's result, a
// document, a failure, a note). Parsing is lenient per field and per item,
// so one odd item never rejects the batch; only a body that isn't an items
// list, or has too many, is refused.

export const MAX_MEMORY_ITEMS = 100;
export const MAX_MEMORY_BYTES = 2_000_000;
export const MEMORY_TEXT_MAX = 20_000;
const SHORT_MAX = 80;
const URL_MAX = 500;

export const MEMORY_KINDS = [
  "message",
  "routine",
  "document",
  "failure",
  "note",
] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];

const scalar = z
  .union([z.string(), z.number(), z.boolean()])
  .nullish()
  .catch(null);

const rawItem = z
  .object({
    id: scalar,
    bot: scalar,
    room: scalar,
    kind: scalar,
    at: scalar,
    author: scalar,
    text: scalar,
    url: scalar,
  })
  .partial()
  .nullable()
  .catch(null);

export const memoryPayload = z.union([
  z.array(rawItem),
  z.object({ items: z.array(rawItem) }),
]);

export type MemoryItem = {
  // The sender's stable id, or a hash of the item when it sent none.
  id: string | null;
  bot: string;
  room: string | null;
  kind: MemoryKind;
  at: string | null;
  author: string | null;
  text: string;
  url: string | null;
};

function text(value: string | number | boolean | null | undefined): string {
  return value === null || value === undefined ? "" : String(value).trim();
}

function short(value: string | number | boolean | null | undefined): string | null {
  const s = text(value).replace(/\s+/g, " ").slice(0, SHORT_MAX);
  return s === "" ? null : s;
}

function kindOf(value: string | number | boolean | null | undefined): MemoryKind {
  const s = text(value).toLowerCase();
  return (MEMORY_KINDS as readonly string[]).includes(s)
    ? (s as MemoryKind)
    : "message";
}

function isoOf(value: string | number | boolean | null | undefined): string | null {
  const s = text(value);
  if (!s) return null;
  const m = moment(s, moment.ISO_8601, true);
  return m.isValid() ? m.toISOString() : null;
}

export function normalizeMemoryItems(
  parsed: z.infer<typeof memoryPayload>,
): { items: MemoryItem[]; dropped: number } {
  const raw = Array.isArray(parsed) ? parsed : parsed.items;
  const items: MemoryItem[] = [];
  let dropped = 0;
  for (const entry of raw) {
    const bot = short(entry?.bot);
    const body = text(entry?.text);
    if (!entry || !bot || !body) {
      dropped += 1;
      continue;
    }
    items.push({
      id: short(entry.id),
      bot,
      room: short(entry.room),
      kind: kindOf(entry.kind),
      at: isoOf(entry.at),
      author: short(entry.author),
      text: body.length > MEMORY_TEXT_MAX ? `${body.slice(0, MEMORY_TEXT_MAX - 1)}…` : body,
      url: text(entry.url).slice(0, URL_MAX) || null,
    });
  }
  return { items, dropped };
}
