import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { decryptSecret } from "~/server/clients/crypto";
import { isHydraConfigured } from "~/server/clients/hydradb";
import { ownIndexStatus } from "~/server/memory";

function hint(key: string): string {
  if (key.length <= 8) return "•".repeat(key.length);
  return `…${key.slice(-4)}`;
}

export const getHydraKeyStatus = protectedProcedure.query(async ({ ctx }) => {
  const instance = await db.composioClawInstance.findUnique({
    where: { userId: ctx.session.user.id },
    select: {
      id: true,
      hydraApiKey: true,
      hydraDatabase: true,
      memoryCopySince: true,
    },
  });
  // Where the site has a HydraDB for everybody, the key is only for Ultra Agent.
  const copiesMemory = !isHydraConfigured();
  const stored = instance?.hydraApiKey ?? null;
  if (!instance || !stored) {
    return {
      hasKey: false,
      database: null,
      keyHint: null,
      copiesMemory,
      copyOn: false,
      copy: null,
    };
  }

  const copyOn = copiesMemory && instance.memoryCopySince !== null;
  const status = {
    hasKey: true,
    database: instance.hydraDatabase,
    copiesMemory,
    // They asked for a copy of their memory there.
    copyOn,
    // How far that copy is. Null with a key that can't be read.
    copy: copyOn ? await ownIndexStatus(instance.id) : null,
  };
  try {
    return { ...status, keyHint: hint(decryptSecret(stored)) };
  } catch {
    return { ...status, keyHint: null };
  }
});
