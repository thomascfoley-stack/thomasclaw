import { z } from "zod";

export type ItemKind = "memory" | "document";

// A few short tags. Everything in them is text, so a filter is an exact match.
export type MemoryMetadata = Record<string, string>;

// What we wrote ourselves, but the column is JSON: another shape reads as no
// tags instead of failing the list it is in.
const metadataColumn = z.record(z.string()).catch({});

// The columns every answer carries, as raw SQL returns them.
export const itemRow = z.object({
  id: z.string(),
  kind: z.enum(["memory", "document"]),
  title: z.string(),
  type: z.string(),
  url: z.string().nullable(),
  bucket: z.string().nullable(),
  metadata: metadataColumn,
  conversationId: z.string().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
});

// A hit of a search, with the text that matched.
export const hitRow = itemRow.extend({
  text: z.string(),
  relevance: z.number(),
});
export type HitRow = z.infer<typeof hitRow>;

// Two hits that are one to the reader: the same memory under two ids.
export const sameAs = (row: HitRow) =>
  `${row.kind} ${row.kind === "memory" ? row.text : row.id}`;

export type MemoryItemInfo = {
  id: string;
  kind: ItemKind;
  title: string;
  type: string;
  url: string | null;
  // The bucket it shows up in; always null for a document.
  bucket: string | null;
  metadata: MemoryMetadata;
  // The chat that saved it, when one did.
  conversationId: string | null;
  // When the thing happened, or when it was first saved.
  at: Date;
  // When it was last saved with something new in it, or changed bucket.
  updatedAt: Date;
};

export const itemColumns = {
  id: true,
  kind: true,
  title: true,
  type: true,
  url: true,
  bucket: true,
  metadata: true,
  conversationId: true,
  createdAt: true,
  updatedAt: true,
} as const;
