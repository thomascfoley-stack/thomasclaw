import { z } from "zod";

const parts = z.array(
  z.object({ type: z.string(), text: z.string().optional() }).passthrough(),
);

// The first line of text in a stored message, for a roster row. Message
// content is UI parts JSON; anything that isn't text (tool calls, files) is
// skipped.
export function messagePreview(content: unknown, max = 90): string {
  const parsed = parts.safeParse(content);
  if (!parsed.success) return "";
  const text = parsed.data
    .filter((part) => part.type === "text" && part.text)
    .map((part) => part.text ?? "")
    .join(" ")
    // A scheduled task's message is stored inside these tags.
    .replace(/<\/?scheduled-task>/g, "")
    .replace(/[#*_`>]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}
