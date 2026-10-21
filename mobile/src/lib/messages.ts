import type { UIMessage } from "ai";
import { z } from "zod";

// What the chat screen shows of a message: its text, plus whether the
// assistant used tools on the way (rendered as one "Working…" line, never the
// tool arguments or results).
export type ChatMessage = UIMessage<{ usedTools?: boolean }>;

const storedPart = z.object({ type: z.string() }).passthrough();
const textPart = z.object({ type: z.literal("text"), text: z.string() });
const storedParts = z.array(storedPart);

function isToolPart(type: string): boolean {
  return type.startsWith("tool-") || type === "dynamic-tool";
}

export function messageText(parts: ReadonlyArray<{ type: string }>): string {
  return parts
    .map((part) => textPart.safeParse(part))
    .flatMap((parsed) => (parsed.success ? [parsed.data.text] : []))
    .join("")
    .trim();
}

export function messageUsedTools(message: ChatMessage): boolean {
  return (
    message.metadata?.usedTools === true ||
    message.parts.some((part) => isToolPart(part.type))
  );
}

interface HistoryRow {
  id: string;
  role: "user" | "assistant";
  content: unknown;
}

// Stored rows hold AI SDK UI message parts. The app keeps only their text
// (re-sent history is ignored by the server, which reads the last user
// message), and remembers tool use in metadata. Rows a failed stream left
// empty are skipped, like the web chat does.
export function historyToMessages(
  rows: ReadonlyArray<HistoryRow>,
): ChatMessage[] {
  return rows.flatMap((row) => {
    const parsed = storedParts.safeParse(row.content);
    if (!parsed.success || parsed.data.length === 0) return [];
    const text = messageText(parsed.data);
    const usedTools = parsed.data.some((part) => isToolPart(part.type));
    if (!text && !usedTools) return [];
    return [
      {
        id: row.id,
        role: row.role,
        metadata: { usedTools },
        parts: text ? [{ type: "text" as const, text }] : [],
      },
    ];
  });
}
