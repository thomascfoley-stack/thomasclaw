"use client";

import { trpc } from "~/clients/trpc";
import { KnowledgeFileDrop } from "./knowledge-file-drop";

// Files into the user's own knowledge, in the chosen bucket.
export function KnowledgeUploadZone({
  bucket,
  disabled,
}: {
  bucket: string;
  disabled: boolean;
}) {
  const utils = trpc.useUtils();
  const upload = trpc.trustclaw.uploadKnowledgeFile.useMutation();

  return (
    <KnowledgeFileDrop
      disabled={disabled}
      upload={async (file) => {
        const form = new FormData();
        form.set("file", file);
        form.set("bucket", bucket);
        await upload.mutateAsync(form);
      }}
      onAdded={() => {
        void utils.trustclaw.getKnowledgeSources.invalidate();
        void utils.trustclaw.getHydraGraph.invalidate();
      }}
    />
  );
}
