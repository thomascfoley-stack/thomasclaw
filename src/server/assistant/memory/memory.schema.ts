import { z } from "zod";

// Explicit memory from the Assistant page: the user types what to remember,
// what to look up, which exact item to correct and which exact item to
// forget. Ids come from a list the user saw; a model never chooses one.

export const MEMORY_TEXT_MAX = 2000;
const memoryText = z.string().trim().min(1).max(MEMORY_TEXT_MAX);
// HydraDB item ids as we mint them (`mem_<uuid>`) or as legacy copies carry
// them (`mem_<row id>`); anything else cannot be one of the user's items.
export const memoryId = z
  .string()
  .trim()
  .min(5)
  .max(200)
  .regex(/^[A-Za-z0-9_-]+$/);

export const saveMemoryInput = z.object({ text: memoryText });
export type SaveMemoryInput = z.infer<typeof saveMemoryInput>;

export const recallMemoriesInput = z.object({
  query: z.string().trim().min(1).max(500),
  limit: z.number().int().min(1).max(10).default(5),
});
export type RecallMemoriesInput = z.infer<typeof recallMemoriesInput>;

export const correctMemoryInput = z.object({
  id: memoryId,
  text: memoryText,
  // The text the user saw, used only as a recall query to check that no
  // copy of it survives the correction.
  previousText: memoryText.optional(),
  confirm: z.literal(true),
});
export type CorrectMemoryInput = z.infer<typeof correctMemoryInput>;

export const forgetMemoryInput = z.object({
  id: memoryId,
  // The text the user saw, used only as a recall query after the delete.
  text: memoryText.optional(),
  confirm: z.literal(true),
});
export type ForgetMemoryInput = z.infer<typeof forgetMemoryInput>;

// Positive provenance: present only when every field was read back from the
// item and the authorizer is the caller. Items without it (chat-saved,
// legacy copies, compaction summaries) are shown as such, never guessed.
export const memoryProvenanceSchema = z.object({
  origin: z.literal("assistant"),
  source: z.enum(["assistant_page"]),
  authorizedBy: z.string(),
  authorizedAt: z.string().datetime(),
  correctedAt: z.string().datetime().nullable(),
});
export type MemoryProvenance = z.infer<typeof memoryProvenanceSchema>;

export const assistantMemoryItemSchema = z.object({
  id: z.string(),
  text: z.string(),
  bucket: z.string(),
  relevance: z.number().nullable(),
  provenance: memoryProvenanceSchema.nullable(),
  tainted: z.literal(true),
});
export type AssistantMemoryItem = z.infer<typeof assistantMemoryItemSchema>;

export const recallMemoriesOutput = z.object({
  query: z.string(),
  recalledAt: z.string().datetime(),
  items: z.array(assistantMemoryItemSchema),
  // Hits HydraDB returned without an item id: shown nowhere, because they
  // could not be corrected or forgotten by id.
  unbound: z.number().int().nonnegative(),
});
export type RecallMemoriesOutput = z.infer<typeof recallMemoriesOutput>;

// Observed on the recall that follows a write, not assumed: did the new
// text come back under this id, and did any copy of the previous text
// (the item or anything derived from it) still come back?
export const writeVerificationSchema = z.object({
  status: z.enum(["verified", "stale", "unverified"]),
  present: z.boolean(),
  staleHits: z.number().int().nonnegative(),
  notice: z.string().nullable(),
});
export type WriteVerification = z.infer<typeof writeVerificationSchema>;

export const memoryWriteOutput = z.object({
  item: assistantMemoryItemSchema,
  verification: writeVerificationSchema,
});

// Observed on the recall and the graph lookup that follow a forget: hits
// still carrying the id or its text (derived chunks included) and relations
// HydraDB still attributes to the id.
export const forgetVerificationSchema = z.object({
  status: z.enum(["gone", "residual", "unchecked"]),
  residualHits: z.number().int().nonnegative(),
  residualRelations: z.number().int().nonnegative(),
  notice: z.string().nullable(),
});
export type ForgetVerification = z.infer<typeof forgetVerificationSchema>;

export const forgetMemoryOutput = z.object({
  id: z.string(),
  forgotten: z.literal(true),
  verification: forgetVerificationSchema,
});
