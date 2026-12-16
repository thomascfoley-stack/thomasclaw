import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { listHydraDatabasesForKey } from "~/server/clients/hydradb-user-key";
import { connectOwnIndex } from "~/server/memory";
import { recordActivity } from "./activity-memory";
import { setHydraApiKeyInput } from "./setHydraApiKey.schema";

const MAX_LISTED_DATABASES = 10;

export const setHydraApiKey = protectedProcedure
  .input(setHydraApiKeyInput)
  .mutation(async ({ ctx, input }) => {
    const userId = ctx.session.user.id;

    const instance = await db.composioClawInstance.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!instance) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Agent instance not found.",
      });
    }

    const check = await listHydraDatabasesForKey(input.apiKey);
    if (check.status === "unreachable") {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Couldn't reach HydraDB to validate the key. Try again.",
      });
    }
    if (check.status === "rejected") {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "HydraDB didn't accept that key.",
      });
    }
    if (!check.databases.includes(input.database)) {
      const names = check.databases.slice(0, MAX_LISTED_DATABASES);
      const more = check.databases.length - names.length;
      throw new TRPCError({
        code: "BAD_REQUEST",
        message:
          names.length === 0
            ? `That key works, but it can't reach any database, so "${input.database}" isn't available.`
            : `That key works, but it can't reach "${input.database}". It can reach: ${names.join(", ")}${more > 0 ? ` and ${more} more` : ""}.`,
      });
    }

    const { apiKey, database, copyMemory = false, deleteOldCopy } = input;
    const { leftCollection } = await connectOwnIndex(
      instance.id,
      { apiKey, database },
      { copyMemory, deleteOldCopy },
    );
    recordActivity(instance.id, {
      kind: "integration",
      title: `Set a HydraDB API key (database ${input.database})`,
    });

    return { ok: true as const, leftCollection };
  });
