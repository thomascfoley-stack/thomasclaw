import type { RouterOutputs } from "~/clients/trpc";
import { LaneCard } from "./lane-card";
import { laneRank } from "./sdr-format";

type Overview = RouterOutputs["sdr"]["getOverview"];

export function LanesView({ overview }: { overview: Overview }) {
  const lanes = [...overview.lanes].sort(
    (a, b) => laneRank(a.lane) - laneRank(b.lane),
  );
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      {lanes.map((lane) => (
        <LaneCard key={lane.lane} lane={lane} overview={overview} />
      ))}
    </div>
  );
}
