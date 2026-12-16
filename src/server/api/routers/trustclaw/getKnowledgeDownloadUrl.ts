import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import {
  hydraCollectionFor,
  hydraKnowledgeDownloadUrl,
  isHydraConfigured,
} from "~/server/clients/hydradb";
import { findOwnedSource, instanceIdForUser } from "./knowledge-service";
import { knowledgeSourceIdInput } from "./knowledgeSourceId.schema";

// A mutation, not a query: each call mints a fresh time-limited link, which
// must never be cached or prefetched.
export const getKnowledgeDownloadUrl = protectedProcedure
  .input(knowledgeSourceIdInput)
  .mutation(async ({ ctx, input }) => {
    if (!isHydraConfigured()) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "Only the text of a file is kept, not the file itself.",
      });
    }
    const instanceId = await instanceIdForUser(ctx.session.user.id);
    const row = await findOwnedSource(instanceId, input.id);

    let url: string | null;
    try {
      url = await hydraKnowledgeDownloadUrl({
        collection: hydraCollectionFor(instanceId),
        id: row.hydraId,
      });
    } catch (err) {
      throw new TRPCError({
        code: "BAD_GATEWAY",
        message: `Couldn't get a download link: ${
          err instanceof Error ? err.message : "unknown error"
        }`,
      });
    }
    if (!url) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "The original file wasn't kept for this source.",
      });
    }
    return { url };
  });
