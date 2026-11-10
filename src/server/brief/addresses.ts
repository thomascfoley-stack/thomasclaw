import { z } from "zod";

// Conservative RFC 5322 address-list parsing for Gmail header values. Returns
// null rather than guessing when any part is not a plain address or
// `Name <address>`; callers treat null as unsupported metadata.
export function addresses(value: string): string[] | null {
  if (value.length > 16_000) return null;
  const parts: string[] = [];
  let quoted = false;
  let escaped = false;
  let offset = 0;
  for (let index = 0; index < value.length; index++) {
    const character = value[index];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (quoted && character === "\\") {
      escaped = true;
      continue;
    }
    if (character === '"') quoted = !quoted;
    if (character === "," && !quoted) {
      parts.push(value.slice(offset, index));
      offset = index + 1;
      if (parts.length >= 500) return null;
    }
  }
  if (quoted || escaped) return null;
  parts.push(value.slice(offset));
  const result: string[] = [];
  for (const part of parts) {
    const match = /^(?:[^<>]*<([^<>]+)>|([^<>]+))$/.exec(part.trim());
    const parsed = z
      .string()
      .trim()
      .email()
      .safeParse(match?.[1] ?? match?.[2]);
    if (!parsed.success) return null;
    result.push(parsed.data.toLowerCase());
  }
  return result;
}
