import { ArrowRight } from "lucide-react";

type Step = { from: string; predicate: string; to: string };

const SHOWN = 6;

// The chains of entities the graph followed for this question, each read
// left to right.
export function LabPaths({ paths }: { paths: Step[][] }) {
  if (paths.length === 0) return null;
  const shown = paths.slice(0, SHOWN);
  return (
    <div className="space-y-2">
      <h4 className="text-muted-foreground text-xs">
        Paths followed ({paths.length})
      </h4>
      <ul className="space-y-1.5">
        {shown.map((path, i) => (
          <li
            key={i}
            className="border-border flex flex-wrap items-center gap-x-1.5 gap-y-1 rounded-md border px-2.5 py-1.5 text-xs"
          >
            {path.map((step, j) => (
              <span key={j} className="flex min-w-0 items-center gap-1.5">
                {(j === 0 || step.from !== path[j - 1]?.to) && (
                  <span className="text-foreground font-medium">
                    {j > 0 && (
                      <span className="text-muted-foreground mr-1.5 font-normal">
                        and
                      </span>
                    )}
                    {step.from}
                  </span>
                )}
                <span className="text-muted-foreground flex items-center gap-1">
                  {step.predicate.toLowerCase()}
                  <ArrowRight className="size-3 shrink-0" aria-hidden="true" />
                </span>
                <span className="text-foreground font-medium">{step.to}</span>
              </span>
            ))}
          </li>
        ))}
      </ul>
      {paths.length > SHOWN && (
        <p className="text-muted-foreground text-xs">
          and {paths.length - SHOWN} more
        </p>
      )}
    </div>
  );
}
