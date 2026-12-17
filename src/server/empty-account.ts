import type { Prisma } from "~/generated/prisma/client";
import { loginGateConfig } from "~/server/auth";

// "Continue with Google" makes a new account when no account has that address,
// also for somebody who has one with a password and another address. The new
// one then holds on to that Google account. This says what made it as long as
// there is nothing in it, and null for every other account. Answers typed in
// setup don't count: without an agent nothing uses them.
export async function emptyAccountProvider(
  db: Prisma.TransactionClient,
  userId: string,
): Promise<"google" | "vercel" | null> {
  // Where passwords are off there is no other account to go to.
  if (loginGateConfig().ssoOnly) return null;
  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      accounts: { select: { providerId: true } },
      officeFeed: { select: { id: true } },
      // Every list the schema gives a person, also one added later.
      _count: true,
    },
  });
  if (!user || user.officeFeed) return null;
  const holdsSomething = Object.entries(user._count).some(
    ([what, count]) => count > 0 && what !== "sessions" && what !== "accounts",
  );
  const made = user.accounts.map((account) => account.providerId);
  if (holdsSomething || made.includes("credential")) return null;
  // These name their person without a relation.
  const loose = [
    await db.officeSpaceItem.count({ where: { userId } }),
    await db.radarAction.count({ where: { actorUserId: userId } }),
  ];
  if (loose.some((count) => count > 0)) return null;
  return (
    (["google", "vercel"] as const).find((id) => made.includes(id)) ?? null
  );
}
