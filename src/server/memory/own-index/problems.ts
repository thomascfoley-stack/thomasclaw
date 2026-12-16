import { HydraError, type HydraAuth } from "~/server/clients/hydradb";
import { listHydraDatabasesForKey } from "~/server/clients/hydradb-user-key";

// Why a person's own HydraDB didn't do what it was asked.
export type Problem =
  | "key"
  | "database"
  // No answer, a late one or a broken one.
  | "down"
  | "busy"
  // The key and the database are fine: it is about what was sent.
  | "refused";

// What ends a pass early: a problem, or the person saved another key or removed
// this one.
export type Stop = Problem | "replaced";

// What Settings says. Never what HydraDB answered, which can have the key in it.
export const PROBLEM_WORDS: Record<Problem, string> = {
  key: "HydraDB doesn't accept this key any more. Replace it to go on.",
  database:
    "This database is gone, or the key can't reach it any more. Replace them to go on.",
  down: "HydraDB isn't answering. Copying goes on by itself when it does.",
  busy: "HydraDB takes no more for now. Copying goes on by itself later.",
  refused:
    "HydraDB refuses what is copied to it. Try again with another database, or disconnect it.",
};

// Asks HydraDB what the key can reach: the one answer that tells a bad key, a
// missing database and a bad request apart.
export async function checkAuth(auth: HydraAuth): Promise<Problem | null> {
  const check = await listHydraDatabasesForKey(auth.apiKey);
  if (check.status === "rejected") return "key";
  if (check.status === "unreachable") return "down";
  return check.databases.includes(auth.database) ? null : "database";
}

export async function problemFrom(
  error: Error | null,
  auth: HydraAuth,
): Promise<Problem> {
  const status = error instanceof HydraError ? error.status : undefined;
  if (status === 429) return "busy";
  if (status === undefined || status === 408 || status >= 500) return "down";
  return (await checkAuth(auth)) ?? "refused";
}

// For the log: an error without what it says, which can have the key in it.
export function errorName(error: Error | null): string {
  if (error instanceof HydraError) return `HydraDB ${error.status ?? "error"}`;
  return error?.name ?? "error";
}
