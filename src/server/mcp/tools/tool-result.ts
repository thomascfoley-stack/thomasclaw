import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

// Tool results go back as one JSON text block. Search hits are clipped so a
// result stays well under claude.ai's ~150k-character tool result limit.

export const HIT_TEXT_MAX = 4_000;

export function clip(text: string, max: number): string {
  const t = text.trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

type JsonPrimitive = string | number | boolean | null | undefined;
export type JsonData =
  | JsonPrimitive
  | JsonData[]
  | { [key: string]: JsonData };

export function jsonResult(data: JsonData): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

export function errorResult(message: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text: message }] };
}
