"use client";

import { trpc } from "~/clients/trpc";
import { KnowledgeFileDrop } from "../../settings/_components/knowledge-file-drop";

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
        await upload.mutateAsync(form);
      }}
      onAdded={() => {
        void utils.office.spaces.listItems.invalidate();
        void utils.trustclaw.getHydraGraph.invalidate();
      }}
    />
  );
}
