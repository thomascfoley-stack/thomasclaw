import { createHash, randomBytes } from "node:crypto";

// Crockford base32: no I, L, O or U, so a code read aloud or retyped survives.
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const LINK_CODE_LENGTH = 8;

// 8 characters of 5 bits each: 40 bits from 5 random bytes. Looked up across
// all tenants by hash, hence the entropy.
export function generateLinkCode(bytes: Buffer = randomBytes(5)): string {
  let bits = 0;
  let value = 0;
  let code = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      code += CROCKFORD[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return code.slice(0, LINK_CODE_LENGTH);
}

// What the user typed back to a canonical code, or null. Accepts lower case,
// spaces and dashes, and Crockford's look-alikes (I/L -> 1, O -> 0).
export function normalizeLinkCode(input: string): string | null {
  const cleaned = input
    .toUpperCase()
    .replace(/[\s-]/g, "")
    .replace(/[IL]/g, "1")
    .replace(/O/g, "0");
  if (cleaned.length !== LINK_CODE_LENGTH) return null;
  for (const ch of cleaned) {
    if (!CROCKFORD.includes(ch)) return null;
  }
  return cleaned;
}

export function hashLinkCode(kind: string, code: string): string {
  return createHash("sha256").update(`${kind}:${code}`).digest("hex");
}

// "LINK 7F3K-9QXA" (the wa.me button pre-fills it). Anything else is not a
// link attempt.
export function parseLinkCommand(text: string): string | null {
  const match = /^\s*link\s+([0-9a-z][0-9a-z\s-]{6,14})\s*$/i.exec(text);
  return match?.[1] ? normalizeLinkCode(match[1]) : null;
}

// Whole-message opt-out words, matched in code before any agent turn.
export function isUnlinkCommand(text: string): boolean {
  return /^\s*(unlink|stop)\s*$/i.test(text);
}

export function formatLinkCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}
