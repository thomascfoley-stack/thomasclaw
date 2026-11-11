import "server-only";

import type { SdrLane } from "~/generated/prisma/client";
import { resolveLaneSettings, type LaneLimits } from "./lane-settings";
import { getSdrLanes } from "./settings";
import { SDR_LANES, type SdrLaneId } from "./types";

// Every lane's resolved settings from its row (lane-settings.ts), for the
// schedulers and the overview; the runner resolves its one lane itself.
export async function laneLimitsOf(
  lanes?: Map<SdrLaneId, SdrLane>,
): Promise<Record<SdrLaneId, LaneLimits>> {
  const rows = lanes ?? (await getSdrLanes());
  const out = {} as Record<SdrLaneId, LaneLimits>;
  for (const lane of SDR_LANES)
    out[lane] = resolveLaneSettings(lane, rows.get(lane));
  return out;
}
