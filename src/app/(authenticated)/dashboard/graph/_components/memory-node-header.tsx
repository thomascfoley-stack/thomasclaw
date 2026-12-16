import { X } from "lucide-react";
import { Button } from "~/components/ui/button";
import type { GraphNode } from "./graph-model";

// The top of a side panel: what was opened, its kind, and the way out.
export function MemoryNodeHeader({
  node,
  dotClass,
  onClose,
}: {
  node: GraphNode;
  dotClass: string;
  onClose: () => void;
}) {
  return (
    <header className="flex items-start gap-3">
      <span
        className={`mt-2 size-3 shrink-0 rounded-full ${dotClass}`}
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1">
        <h2 className="text-foreground text-lg leading-snug font-semibold break-words">
          {node.label}
        </h2>
        <p className="text-muted-foreground text-sm capitalize">{node.type}</p>
      </div>
      <Button
        variant="ghost"
        size="icon"
        className="size-10 shrink-0 sm:size-8"
        onClick={onClose}
        aria-label="Close"
      >
        <X className="size-4" />
      </Button>
    </header>
  );
}
