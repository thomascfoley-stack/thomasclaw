import { createHash, randomBytes } from "node:crypto";

// Bearer tokens for POST /api/office/feed. Only the sha256 hash is stored,
// so a database read never yields a usable token; the plaintext is shown
// once, when it is created or rotated.

export const OFFICE_TOKEN_PREFIX = "office_";

export function hashOfficeToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function newOfficeToken(): {
  token: string;
  tokenHash: string;
  tokenHint: string;
} {
  const token = `${OFFICE_TOKEN_PREFIX}${randomBytes(24).toString("base64url")}`;
  return {
    token,
    tokenHash: hashOfficeToken(token),
    tokenHint: token.slice(-4),
  };
}

export function bearerOfficeToken(header: string | null): string | null {
  const match = /^Bearer\s+(\S+)$/i.exec(header?.trim() ?? "");
  const token = match?.[1];
  return token?.startsWith(OFFICE_TOKEN_PREFIX) ? token : null;
}
