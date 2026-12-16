"use client";

import { trpc } from "~/clients/trpc";
import { KnowledgeFileDrop } from "./knowledge-file-drop";

// Files into the user's own knowledge, in the chosen bucket.
export function KnowledgeUploadZone({ bucket }: { bucket: string }) {
  const utils = trpc.useUtils();
  const upload = trpc.trustclaw.uploadKnowledgeFile.useMutation();

  return (
    <KnowledgeFileDrop
      disabled={false}
      upload={async (file) => {
        const form = new FormData();
        form.set("file", file);
        form.set("bucket", bucket);
        const source = await upload.mutateAsync(form);
        return source.error;
      }}
      onAdded={() => {
        void utils.trustclaw.getKnowledgeSources.invalidate();
        void utils.trustclaw.getHydraGraph.invalidate();
        void utils.trustclaw.getMemoryUsage.invalidate();
      }}
    />
  );
}
