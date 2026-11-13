import { decryptSecret } from "~/server/clients/crypto";
import { db } from "~/server/clients/db";
import type { HydraAuth } from "~/server/clients/hydradb";

// The caller's own HydraDB key and database (Settings → HydraDB key), which
// is where their Ultra Agent runs write. Null when either is missing or the
// stored key can't be read. The key stays on the server: never returned to
// the browser, never logged.
export async function loadUltraAgentAuth(
  userId: string,
): Promise<HydraAuth | null> {
  const instance = await db.composioClawInstance.findUnique({
    where: { userId },
    select: { hydraApiKey: true, hydraDatabase: true },
  });
  const database = instance?.hydraDatabase?.trim();
  if (!instance?.hydraApiKey || !database) return null;
  try {
    const apiKey = decryptSecret(instance.hydraApiKey);
    return apiKey ? { apiKey, database } : null;
  } catch {
    return null;
  }
}
