import { cn } from "~/lib/utils";

// One passage a side returned. A passage the other side missed is marked,
// in that side's colour; one both returned stays quiet.
export function LabPassage({
  rank,
  title,
  text,
  shared,
  onlyLabel,
  dotClass,
}: {
  rank: number;
  title: string | null;
  text: string;
  shared: boolean;
  onlyLabel: string;
  dotClass: string;
}) {
  return (
    <li
      className={cn(
        "border-border rounded-md border px-3 py-2.5",
        shared ? "bg-transparent" : "bg-muted/40",
      )}
    >
      <div className="flex items-center gap-2 text-xs">
        <span className="text-muted-foreground tabular-nums">{rank}</span>
        <span className="text-foreground min-w-0 flex-1 truncate font-medium">
          {title ?? "Untitled"}
        </span>
        {!shared && (
          <span className="text-foreground flex shrink-0 items-center gap-1.5">
            <span className={`size-1.5 rounded-full ${dotClass}`} />
            {onlyLabel}
          </span>
        )}
      </div>
      <p className="text-muted-foreground mt-1.5 line-clamp-4 text-xs leading-relaxed whitespace-pre-line">
        {text}
      </p>
    </li>
  );
}
