"use client";

import { useRef, useState } from "react";
import { Upload } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { Spinner } from "~/components/ui/spinner";
import {
  showErrorToast,
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import { cn } from "~/lib/utils";
import {
  hasAllowedExtension,
  KNOWLEDGE_MAX_UPLOAD_BYTES,
  KNOWLEDGE_UPLOAD_EXTENSIONS,
} from "~/server/api/routers/trustclaw/knowledge-limits";

const MAX_FILES_PER_DROP = 10;

export function KnowledgeUploadZone({
  bucket,
  disabled,
}: {
  bucket: string;
  disabled: boolean;
}) {
  const utils = trpc.useUtils();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);

  const upload = trpc.trustclaw.uploadKnowledgeFile.useMutation();

  const uploadFiles = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    const files = Array.from(list).slice(0, MAX_FILES_PER_DROP);
    if (list.length > MAX_FILES_PER_DROP) {
      showErrorToast(`Uploading the first ${MAX_FILES_PER_DROP} files`);
    }

    // Pre-flight the same rules the server enforces, so an oversized file
    // fails instantly instead of after a slow upload.
    const accepted = files.filter((file) => {
      if (!hasAllowedExtension(file.name)) {
        showErrorToast(`${file.name}: unsupported file type`);
        return false;
      }
      if (file.size > KNOWLEDGE_MAX_UPLOAD_BYTES) {
        showErrorToast(`${file.name}: files must be 4 MB or smaller`);
        return false;
      }
      return true;
    });
    if (accepted.length === 0) return;

    setProgress({ done: 0, total: accepted.length });
    let added = 0;
    // Sequential: each request carries up to 4 MB, and parallel uploads
    // would compete for the same function body budget.
    for (const file of accepted) {
      const form = new FormData();
      form.set("file", file);
      form.set("bucket", bucket);
      try {
        await upload.mutateAsync(form);
        added++;
      } catch (error) {
        showTrpcErrorToast(error);
      }
      setProgress((p) => (p ? { ...p, done: p.done + 1 } : p));
    }
    setProgress(null);

    if (added > 0) {
      showSuccessToast(added === 1 ? "File added" : `${added} files added`);
      void utils.trustclaw.getKnowledgeSources.invalidate();
      void utils.trustclaw.getHydraGraph.invalidate();
    }
  };

  const busy = progress !== null;

  return (
    <button
      type="button"
      disabled={disabled || busy}
      onClick={() => inputRef.current?.click()}
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled && !busy) setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (!disabled && !busy) void uploadFiles(e.dataTransfer.files);
      }}
      className={cn(
        "border-border hover:bg-muted/40 flex min-h-24 w-full flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed px-4 py-5 text-center transition-colors disabled:cursor-not-allowed disabled:opacity-60",
        dragging && "border-primary bg-primary/5",
      )}
    >
      {busy ? (
        <>
          <Spinner />
          <span className="text-muted-foreground text-sm">
            Uploading {Math.min(progress.done + 1, progress.total)} of{" "}
            {progress.total}…
          </span>
        </>
      ) : (
        <>
          <Upload className="text-muted-foreground size-5" aria-hidden="true" />
          <span className="text-foreground text-sm font-medium">
            Drop files or tap to upload
          </span>
          <span className="text-muted-foreground text-xs">
            PDF, DOCX, Markdown, TXT, CSV, HTML, JSON · up to 4 MB each
          </span>
        </>
      )}
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={KNOWLEDGE_UPLOAD_EXTENSIONS.join(",")}
        className="hidden"
        onChange={(e) => {
          void uploadFiles(e.target.files);
          // Allow re-selecting the same file after a failure.
          e.target.value = "";
        }}
      />
    </button>
  );
}
