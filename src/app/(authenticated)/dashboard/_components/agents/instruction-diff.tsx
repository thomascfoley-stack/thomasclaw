import type { RouterOutputs } from "~/clients/trpc";
import { cn } from "~/lib/utils";

type DiffLine =
  RouterOutputs["trustclaw"]["getAgentReview"]["proposals"][number]["diff"][number];

interface InstructionDiffProps {
  lines: DiffLine[];
}

// A proposed change against the current instructions: removed lines struck
// through, added lines marked, unchanged stretches folded.
export function InstructionDiff({ lines }: InstructionDiffProps) {
  return (
    <div className="border-border bg-muted/40 overflow-x-auto rounded-lg border font-mono text-xs leading-5">
      {lines.map((line, index) =>
        line.kind === "gap" ? (
          <p key={index} className="text-muted-foreground px-2 italic">
            ⋯ {line.count} unchanged {line.count === 1 ? "line" : "lines"}
          </p>
        ) : (
          <p
            key={index}
            className={cn(
              "flex gap-2 px-2 break-words whitespace-pre-wrap",
              line.kind === "add" && "bg-chart-5/15",
              line.kind === "remove" && "bg-destructive/10 text-muted-foreground line-through",
            )}
          >
            <span aria-hidden className="text-muted-foreground w-3 shrink-0 select-none">
              {line.kind === "add" ? "+" : line.kind === "remove" ? "−" : " "}
            </span>
            <span className="sr-only">
              {line.kind === "add" ? "Added: " : line.kind === "remove" ? "Removed: " : ""}
            </span>
            <span className="min-w-0">{line.text || " "}</span>
          </p>
        ),
      )}
    </div>
  );
}
