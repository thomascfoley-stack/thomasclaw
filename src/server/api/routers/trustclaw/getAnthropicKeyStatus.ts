import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { decryptSecret } from "~/server/clients/crypto";
import { companyName } from "~/server/company/access";
import { claudeKeySourceFor } from "./agent/resolve-model";

function mask(key: string): string {
  if (key.length <= 12) return "•".repeat(key.length);
  return `${key.slice(0, 8)}…${key.slice(-4)}`;
}

export const getAnthropicKeyStatus = protectedProcedure.query(async ({ ctx }) => {
  const userId = ctx.session.user.id;
  const instance = await db.composioClawInstance.findUnique({
    where: { userId },
    select: { anthropicApiKey: true },
  });
  const stored = instance?.anthropicApiKey ?? null;
  if (!stored) {
    // A company member without a key of their own runs Claude on the
    // company's key; name the company, never the key.
    const companyKey =
      claudeKeySourceFor(ctx.session.user, false) === "company"
        ? companyName()
        : null;
    return { hasKey: false, maskedKey: null, companyKey };
  }

  // Decrypt only to build the masked preview. If it can't be decrypted
  // (missing/rotated key), still report a key exists but skip the preview.
  try {
    return {
      hasKey: true,
      maskedKey: mask(decryptSecret(stored)),
      companyKey: null,
    };
  } catch {
    return { hasKey: true, maskedKey: null, companyKey: null };
  }
});
