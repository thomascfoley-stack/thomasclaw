import { protectedProcedure } from "~/server/api/trpc";
import { ingestUploadedFile, instanceIdForUser } from "./knowledge-service";
import { uploadKnowledgeFileInput } from "./uploadKnowledgeFile.schema";

export const uploadKnowledgeFile = protectedProcedure
  .input(uploadKnowledgeFileInput)
  .mutation(async ({ ctx, input }) => {
    const instanceId = await instanceIdForUser(ctx.session.user.id);
    return ingestUploadedFile({
      instanceId,
      bucketSlug: input.bucket,
      file: input.file,
    });
  });
