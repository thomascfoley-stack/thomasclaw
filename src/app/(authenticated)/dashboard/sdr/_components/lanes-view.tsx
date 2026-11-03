import type { RouterOutputs } from "~/clients/trpc";
import { LaneCard } from "./lane-card";

type Overview = RouterOutputs["sdr"]["getOverview"];

export function LanesView({ overview }: { overview: Overview }) {
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      {overview.lanes.map((lane) => (
        <LaneCard key={lane.lane} lane={lane} globalPaused={overview.paused} />
      ))}
    </div>
  );
}
