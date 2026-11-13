import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { decryptSecret } from "~/server/clients/crypto";

function hint(key: string): string {
  if (key.length <= 8) return "•".repeat(key.length);
  return `…${key.slice(-4)}`;
}

export const getHydraKeyStatus = protectedProcedure.query(async ({ ctx }) => {
  const instance = await db.composioClawInstance.findUnique({
    where: { userId: ctx.session.user.id },
    select: { hydraApiKey: true, hydraDatabase: true },
  });
  const stored = instance?.hydraApiKey ?? null;
  if (!stored) return { hasKey: false, database: null, keyHint: null };

  const database = instance?.hydraDatabase ?? null;
  try {
    return { hasKey: true, database, keyHint: hint(decryptSecret(stored)) };
  } catch {
    return { hasKey: true, database, keyHint: null };
  }
});
