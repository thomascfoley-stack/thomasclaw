import { CornerDownRight } from "lucide-react";

interface SteerNoteProps {
  text: string;
}

// A message the user added while the task was running. It is shown at once
// and the run folds it in at its next step.
export function SteerNote({ text }: SteerNoteProps) {
  return (
    <div className="animate-in fade-in slide-in-from-bottom-2 flex flex-col items-end duration-300">
      <div className="border-primary/20 bg-primary/12 text-foreground max-w-[80%] rounded-3xl rounded-br-lg border px-4 py-2.5 text-sm md:text-base">
        <p className="break-words whitespace-pre-wrap">{text}</p>
      </div>
      <p className="text-muted-foreground mt-1 mr-1 flex items-center gap-1 text-xs">
        <CornerDownRight className="size-3" />
        Added to the running task
      </p>
    </div>
  );
}
