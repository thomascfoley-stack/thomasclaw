"use client";

import { useRef, useState } from "react";
import { Upload } from "lucide-react";
import { Spinner } from "~/components/ui/spinner";
import {
  showErrorToast,
  showInfoToast,
  showSuccessToast,
  showTrpcErrorToast,
} from "~/components/core/toast-notifications";
import {
  parseTrpcError,
  redirectToLoginOnUnauthorized,
} from "~/clients/trpc/errors";
import { cn } from "~/lib/utils";
import {
  hasAllowedExtension,
  KNOWLEDGE_MAX_UPLOAD_BYTES,
  KNOWLEDGE_UPLOAD_EXTENSIONS,
} from "~/server/api/routers/trustclaw/knowledge-limits";

const MAX_FILES_PER_DROP = 10;

// The drop area for knowledge files. Where a file goes is the caller's
// `upload`; the file rules and the progress are the same everywhere.
export function KnowledgeFileDrop({
  upload,
  onAdded,
  disabled,
}: {
  // May answer with something to say about the file.
  upload: (file: File) => Promise<string | null | void>;
  onAdded: (count: number) => void;
  disabled: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);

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
    const notes: string[] = [];
    // Sequential: each request carries up to 4 MB, and parallel uploads
    // would compete for the same function body budget.
    for (const file of accepted) {
      try {
        const note = await upload(file);
        added++;
        if (note) notes.push(`${file.name}: ${note}`);
      } catch (error) {
        // Say which one it is, when there are several.
        if (accepted.length > 1) {
          showErrorToast(`${file.name}: ${parseTrpcError(error).title}`);
          redirectToLoginOnUnauthorized(error);
        } else {
          showTrpcErrorToast(error);
        }
      }
      setProgress((p) => (p ? { ...p, done: p.done + 1 } : p));
    }
    setProgress(null);

    if (added > 0) {
      showSuccessToast(added === 1 ? "File added" : `${added} files added`);
      onAdded(added);
    }
    // Last, so that they lie on top.
    notes.forEach((note) => showInfoToast(note));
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
