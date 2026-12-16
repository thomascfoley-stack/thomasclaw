import { createHash, randomBytes } from "node:crypto";

// Invite codes are pasted into a chat, so they are short, and stored only as a
// hash. The join URL carries the code; the row says how many people it is for
// and until when.

export const INVITE_CODE_PREFIX = "join_";
export const INVITE_TTL_DAYS = 7;

export function hashInviteCode(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

export function newInviteCode(): {
  code: string;
  codeHash: string;
  codeHint: string;
} {
  const code = `${INVITE_CODE_PREFIX}${randomBytes(18).toString("base64url")}`;
  return { code, codeHash: hashInviteCode(code), codeHint: code.slice(-4) };
}

export function isInviteCode(value: string): boolean {
  return (
    value.startsWith(INVITE_CODE_PREFIX) &&
    value.length > INVITE_CODE_PREFIX.length + 8 &&
    value.length < 80
  );
}
