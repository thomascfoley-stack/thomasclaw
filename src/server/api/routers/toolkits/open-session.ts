import { TRPCError } from "@trpc/server";
import { getComposioForUser } from "~/server/clients/composio";

// Composio turned the key away. Only worth saying about the user's own key:
// they can replace it, but not the site's.
function isRefusedKey(error: unknown): boolean {
  const status =
    error instanceof Error && "status" in error ? error.status : null;
  return status === 401 || status === 403;
}

// The user's Composio session, or a plain sentence when their key no longer
// works (Composio's own error is raw JSON).
export async function openSession(userId: string) {
  const { client, composioUserId } = await getComposioForUser(userId);
  return client.create(composioUserId, {}).catch((error: unknown) => {
    // The site's key goes with a different id (see clients/composio.ts).
    const ownKey = composioUserId === userId;
    if (!ownKey || !isRefusedKey(error)) throw error;
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Composio refused your API key. Replace it in Settings.",
    });
  });
}
