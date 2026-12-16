import { z } from "zod";
import { uploadedFile } from "~/server/api/routers/trustclaw/knowledge-limits";

// Multipart input, like the personal knowledge upload: FormData
// { file, spaceId }.
export const uploadSpaceFileInput = z
  .instanceof(FormData)
  .transform((form) => ({
    file: form.get("file"),
    spaceId: form.get("spaceId"),
  }))
  .pipe(
    z.object({
      file: uploadedFile,
      spaceId: z.string().min(1).max(100),
    }),
  );

export type UploadSpaceFileInput = z.infer<typeof uploadSpaceFileInput>;
