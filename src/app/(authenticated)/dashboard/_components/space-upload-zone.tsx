"use client";

import { trpc } from "~/clients/trpc";
import { showInfoToast } from "~/components/core/toast-notifications";
import { KnowledgeFileDrop } from "../settings/_components/knowledge-file-drop";

// Files into a shared space's memory: the company graph is one.
export function SpaceUploadZone({ spaceId }: { spaceId: string }) {
  const utils = trpc.useUtils();
  const upload = trpc.office.spaces.uploadFile.useMutation();

  return (
    <KnowledgeFileDrop
      disabled={false}
      upload={async (file) => {
        const form = new FormData();
        form.set("file", file);
        form.set("spaceId", spaceId);
        const { clipped } = await upload.mutateAsync(form);
        if (clipped) {
          showInfoToast(
            `${file.name} is very long, so only its beginning was added.`,
          );
        }
      }}
      onAdded={() => {
        void utils.office.spaces.listItems.invalidate();
        void utils.office.spaces.getLog.invalidate();
        void utils.trustclaw.getHydraGraph.invalidate();
      }}
    />
  );
}
