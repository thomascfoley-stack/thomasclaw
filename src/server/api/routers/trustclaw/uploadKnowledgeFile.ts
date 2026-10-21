import { protectedProcedure } from "~/server/api/trpc";
import { recordActivity } from "./activity-memory";
import { ingestUploadedFile, instanceIdForUser } from "./knowledge-service";
import { uploadKnowledgeFileInput } from "./uploadKnowledgeFile.schema";

export const uploadKnowledgeFile = protectedProcedure
  .input(uploadKnowledgeFileInput)
  .mutation(async ({ ctx, input }) => {
    const instanceId = await instanceIdForUser(ctx.session.user.id);
    const source = await ingestUploadedFile({
      instanceId,
      bucketSlug: input.bucket,
      file: input.file,
    });
    recordActivity(instanceId, {
      kind: "knowledge",
      title: `Uploaded "${input.file.name}" to knowledge (${input.bucket})`,
    });
    return source;
  });
