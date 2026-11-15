import { cn } from "~/lib/utils";

// One comparison at a glance: the passages both returned, then those only
// the graph did, then those only vector search did.
export function LabDiffBar({
  shared,
  onlyGraph,
  onlyVector,
  className,
}: {
  shared: number;
  onlyGraph: number;
  onlyVector: number;
  className?: string;
}) {
  const total = shared + onlyGraph + onlyVector;
  const parts = [
    { count: shared, className: "bg-muted-foreground/35" },
    { count: onlyGraph, className: "bg-chart-2" },
    { count: onlyVector, className: "bg-chart-4" },
  ];
  return (
    <div
      role="img"
      aria-label={`${shared} passages in both, ${onlyGraph} only from the graph, ${onlyVector} only from vector search`}
      className={cn(
        "bg-muted flex h-1.5 w-24 gap-px overflow-hidden rounded-full",
        className,
      )}
    >
      {total > 0 &&
        parts.map(
          (part, i) =>
            part.count > 0 && (
              <span
                key={i}
                className={part.className}
                style={{ flexGrow: part.count }}
              />
            ),
        )}
    </div>
  );
}
