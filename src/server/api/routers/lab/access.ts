import { TRPCError } from "@trpc/server";
import { db } from "~/server/clients/db";
import { isHydraConfigured } from "~/server/clients/hydradb";
import { isCompanyMember } from "~/server/company/access";

type Viewer = { id: string; email: string; emailVerified: boolean };

export function requireHydraForLab(): void {
  if (!isHydraConfigured()) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        "The Lab needs HydraDB. Set HYDRADB_API_KEY and HYDRADB_DATABASE.",
    });
  }
}

// Rows a viewer may read in full: their own, and the company brain's when
// they are an employee. Everyone else's personal queries stay private; only
// the totals count them.
export function visibleComparisons(viewer: Viewer) {
  return isCompanyMember(viewer)
    ? { OR: [{ userId: viewer.id }, { scope: "company" }] }
    : { userId: viewer.id };
}

export async function requireInstance(userId: string): Promise<string> {
  const instance = await db.composioClawInstance.findUnique({
    where: { userId },
    select: { id: true },
  });
  if (!instance) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Instance not found" });
  }
  return instance.id;
}
