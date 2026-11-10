import { getToolName, type DynamicToolUIPart, type ToolUIPart } from "ai";
import { z } from "zod";

const saved = z
  .object({
    saved: z.literal(true),
    id: z.string().min(1).optional(),
    content: z.string().min(1),
    category: z.string().min(1),
  })
  .passthrough();

const deleted = z
  .object({
    deleted: z.literal(true),
    id: z.string().min(1),
    content: z.string().min(1),
    category: z.string().min(1),
  })
  .passthrough();

export type MemoryCardData = {
  action: "saved" | "forgotten";
  id: string | null;
  content: string;
  bucket: string;
};

// A memory the agent saved or forgot, read from the tool's persisted
// output. A failed call yields null, so the plain chip shows its error.
export function parseMemoryResult(
  toolCall: DynamicToolUIPart | ToolUIPart,
): MemoryCardData | null {
  if (toolCall.state !== "output-available") return null;
  const name = getToolName(toolCall);

  if (name === "memory_save") {
    const parsed = saved.safeParse(toolCall.output);
    if (!parsed.success) return null;
    return {
      action: "saved",
      id: parsed.data.id ?? null,
      content: parsed.data.content,
      bucket: parsed.data.category,
    };
  }
  if (name === "memory_delete") {
    const parsed = deleted.safeParse(toolCall.output);
    if (!parsed.success) return null;
    return {
      action: "forgotten",
      id: parsed.data.id,
      content: parsed.data.content,
      bucket: parsed.data.category,
    };
  }
  return null;
}
