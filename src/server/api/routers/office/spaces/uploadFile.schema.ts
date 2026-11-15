import { z } from "zod";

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
      file: z.instanceof(File, { message: "Choose a file to upload." }),
      spaceId: z.string().min(1).max(100),
    }),
  );

export type UploadSpaceFileInput = z.infer<typeof uploadSpaceFileInput>;
