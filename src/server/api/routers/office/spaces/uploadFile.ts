import { protectedProcedure } from "~/server/api/trpc";
import { requireSpaceMember } from "~/server/office/spaces/access";
import { uploadFileToSpace } from "~/server/office/spaces/items";
import { uploadSpaceFileInput } from "./uploadFile.schema";

// A file into a space's memory (the company brain is one): members only,
// the same file rules as a personal knowledge upload.
export const uploadFile = protectedProcedure
  .input(uploadSpaceFileInput)
  .mutation(async ({ ctx, input }) => {
    const membership = await requireSpaceMember(
      ctx.session.user.id,
      input.spaceId,
    );
    return uploadFileToSpace({ membership, file: input.file });
  });
