import { ArrowDown, ArrowUp, Minus } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import { ScoreSparkline } from "./score-sparkline";
import { StatTile } from "./stat-tile";

type Review = RouterOutputs["trustclaw"]["getAgentReview"];
type Latest = NonNullable<Review["latest"]>;

interface AgentScorecardProps {
  name: string;
  latest: Latest;
  trend: Review["trend"];
}

// The latest week: the score with its trend, the numbers behind it, and
// the review the agent's model wrote from them.
export function AgentScorecard({ name, latest, trend }: AgentScorecardProps) {
  const { stats, review } = latest;
  const scored = trend.filter((week) => week.score !== null);
  const previous = scored.length >= 2 ? scored[scored.length - 2]?.score ?? null : null;
  const delta =
    latest.score !== null && previous !== null ? latest.score - previous : null;
  const runs = stats.tasks.runs + stats.heartbeats.runs;
  const failed = stats.tasks.failed + stats.heartbeats.failed;
  const redone = stats.corrections.corrected + stats.corrections.regenerated;

  return (
    <div className="space-y-3">
      <div className="border-border flex items-end justify-between gap-3 rounded-lg border p-3">
        <div className="min-w-0">
          <p className="text-muted-foreground text-xs">Score · {latest.weekKey}</p>
          <p className="flex items-baseline gap-2">
            <span className="text-3xl font-semibold tabular-nums">
              {latest.score ?? "–"}
            </span>
            {delta !== null && (
              <span className="text-muted-foreground flex items-center gap-0.5 text-xs tabular-nums">
                {delta > 0 ? (
                  <ArrowUp className="size-3" />
                ) : delta < 0 ? (
                  <ArrowDown className="size-3" />
                ) : (
                  <Minus className="size-3" />
                )}
                {delta > 0 ? `+${delta}` : delta} vs last scored week
              </span>
            )}
          </p>
          <p className="text-muted-foreground text-xs">
            From run reliability and how rarely you had to correct it.
          </p>
        </div>
        <ScoreSparkline
          points={trend.map((week) => ({ label: week.weekKey, value: week.score }))}
        />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <StatTile
          label="Runs"
          value={String(runs)}
          note={failed ? `${failed} failed` : "none failed"}
        />
        <StatTile
          label="Heartbeats that found something"
          value={`${stats.heartbeats.found} of ${stats.heartbeats.runs}`}
          note={`${stats.heartbeats.quiet} quiet`}
        />
        <StatTile
          label="Flags raised"
          value={String(stats.flags.raised)}
          note={
            stats.flags.medianHoursToClear === null
              ? `${stats.flags.cleared} cleared`
              : `cleared in ${stats.flags.medianHoursToClear} h (median)`
          }
        />
        <StatTile
          label="Corrected or redone"
          value={String(redone)}
          note={`${stats.work.userMessages} messages on ${stats.work.activeDays} ${stats.work.activeDays === 1 ? "day" : "days"}`}
        />
      </div>

      {review ? (
        <dl className="space-y-2.5 text-sm">
          <div>
            <dt className="text-muted-foreground text-xs font-medium">How it went</dt>
            <dd className="break-words">{review.performance}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-xs font-medium">Working with you</dt>
            <dd className="break-words">{review.collaboration}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-xs font-medium">{name}&apos;s note to you</dt>
            <dd className="break-words">{review.toUser}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-xs font-medium">What {name} takes from it</dt>
            <dd className="break-words">{review.toAgent}</dd>
          </div>
        </dl>
      ) : (
        <p className="text-muted-foreground text-sm">
          {latest.reviewError
            ? `The written review failed: ${latest.reviewError}`
            : "The written review isn't in yet."}
        </p>
      )}
    </div>
  );
}
