import { z } from "zod";
import { uploadedFile } from "./knowledge-limits";

// Multipart input: the browser sends FormData { file, bucket? } and tRPC
// hands the raw FormData to the procedure. Pull the fields out, then validate
// them like any other input.
export const uploadKnowledgeFileInput = z
  .instanceof(FormData)
  .transform((form) => {
    const bucket = form.get("bucket");
    return {
      file: form.get("file"),
      bucket:
        typeof bucket === "string" && bucket.length > 0 ? bucket : undefined,
    };
  })
  .pipe(
    z.object({
      file: uploadedFile,
      bucket: z.string().max(40).optional(),
    }),
  );

export type UploadKnowledgeFileInput = z.infer<typeof uploadKnowledgeFileInput>;
