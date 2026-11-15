import { OUTCOMES, percent, type LabOutcome } from "./lab-format";

// How every comparison so far came out, as one bar and its key.
export function LabOutcomeBar({
  counts,
  total,
}: {
  counts: Record<LabOutcome, number>;
  total: number;
}) {
  return (
    <div className="space-y-4">
      <div
        aria-hidden="true"
        className="bg-muted flex h-2 gap-0.5 overflow-hidden rounded-full"
      >
        {OUTCOMES.map(
          (outcome) =>
            counts[outcome.key] > 0 && (
              <span
                key={outcome.key}
                className={outcome.barClass}
                style={{ flexGrow: counts[outcome.key] }}
              />
            ),
        )}
      </div>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-4 lg:grid-cols-4">
        {OUTCOMES.map((outcome) => (
          <div key={outcome.key} className="min-w-0">
            <dt className="text-muted-foreground flex items-center gap-2 text-xs">
              <span
                className={`size-2 shrink-0 rounded-full ${outcome.barClass}`}
              />
              <span className="truncate">{outcome.label}</span>
            </dt>
            <dd className="text-foreground mt-1 text-xl font-semibold tracking-tight tabular-nums">
              {percent(counts[outcome.key], total)}%
              <span className="text-muted-foreground ml-1.5 text-xs font-normal">
                {counts[outcome.key]}
              </span>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
