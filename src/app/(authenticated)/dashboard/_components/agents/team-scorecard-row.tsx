import type { RouterOutputs } from "~/clients/trpc";
import { agentLabel } from "~/server/api/routers/trustclaw/agent/agent-identity";
import { AgentAvatar } from "./agent-avatar";
import { ScoreSparkline } from "./score-sparkline";

type Team = NonNullable<RouterOutputs["trustclaw"]["getAgentTeam"]>;

interface TeamScorecardRowProps {
  agent: Team["agents"][number];
  weekKeys: string[];
  onOpen: (conversationId: string) => void;
}

// One agent in the team comparison: its latest score as a meter, the
// numbers behind it, and its score over recent weeks.
export function TeamScorecardRow({ agent, weekKeys, onOpen }: TeamScorecardRowProps) {
  const latest = agent.latest;
  const stats = latest?.stats;
  const score = latest?.score ?? null;
  const details = stats
    ? [
        `${stats.tasks.runs + stats.heartbeats.runs} runs`,
        `${stats.tasks.failed + stats.heartbeats.failed} failed`,
        `${stats.corrections.corrected + stats.corrections.regenerated} corrected or redone`,
        stats.flags.medianHoursToClear === null
          ? `${stats.flags.raised} flags`
          : `flags cleared in ${stats.flags.medianHoursToClear} h`,
      ].join(" · ")
    : "No scorecard yet";

  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(agent.id)}
        className="hover:bg-accent/60 focus-visible:ring-ring/50 flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left outline-none focus-visible:ring-2"
      >
        <AgentAvatar
          color={agent.agentColor}
          look={agent.agentShape}
          seed={agent.id}
          size={30}
        />
        <span className="min-w-0 flex-1 space-y-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className="truncate text-sm font-medium">
              {agentLabel(agent.title, agent.agentRole)}
            </span>
            <span className="shrink-0 text-sm font-semibold tabular-nums">
              {score ?? "–"}
            </span>
          </span>
          <span
            className="bg-primary/15 block h-2 overflow-hidden rounded-full"
            role="meter"
            aria-label={`${agent.title}'s score`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={score ?? 0}
          >
            <span
              className="bg-primary block h-full rounded-full"
              style={{ width: `${score ?? 0}%` }}
            />
          </span>
          <span className="text-muted-foreground block truncate text-xs">
            {latest ? `${latest.weekKey} · ${details}` : details}
          </span>
        </span>
        <ScoreSparkline
          points={weekKeys.map((week, index) => ({
            label: week,
            value: agent.trend[index] ?? null,
          }))}
          className="hidden sm:block"
        />
      </button>
    </li>
  );
}
