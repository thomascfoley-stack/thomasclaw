"use client";

import { useState } from "react";
import { BookmarkCheck, BookmarkPlus } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { Spinner } from "~/components/ui/spinner";
import {
  showSuccessToast,
  trpcToastOnError,
} from "~/components/core/toast-notifications";
import { useMemoryOn } from "../../use-memory-on";

const MEMORY_TEXT_MAX = 8000;

interface SaveToMemoryButtonProps {
  getText: () => string;
}

export function SaveToMemoryButton({ getText }: SaveToMemoryButtonProps) {
  const utils = trpc.useUtils();
  const memoryOn = useMemoryOn();
  const [saved, setSaved] = useState(false);
  const save = trpc.trustclaw.saveMemory.useMutation({
    onError: trpcToastOnError,
    onSuccess: () => {
      setSaved(true);
      showSuccessToast("Saved to memory");
      void utils.trustclaw.getMemories.invalidate();
    },
  });
  if (!memoryOn) return null;

  return (
    <button
      type="button"
      disabled={save.isPending || saved}
      onClick={() =>
        void save
          .mutateAsync({ content: getText().slice(0, MEMORY_TEXT_MAX) })
          .catch(() => undefined)
      }
      aria-label={saved ? "Saved to memory" : "Save this reply to memory"}
      title={saved ? "Saved to memory" : "Save to memory"}
      className="text-muted-foreground/70 hover:text-foreground duration-fast ease-out-quad p-2 transition-colors disabled:pointer-events-none"
    >
      {save.isPending ? (
        <Spinner className="size-3.5" />
      ) : saved ? (
        <BookmarkCheck className="text-primary size-3.5" />
      ) : (
        <BookmarkPlus className="size-3.5" />
      )}
    </button>
  );
}
