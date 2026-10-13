import { TIER_SHORT_RULE } from "~/server/radar/config";
import { KpiTile } from "./kpi-tile";

export function KpiTiles({
  tiers,
  signals,
  windowLabel,
}: {
  tiers: { super: number; hot: number; warm: number };
  signals: number;
  windowLabel: string;
}) {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-4">
      <KpiTile
        label="Super accounts"
        value={tiers.super}
        caption={TIER_SHORT_RULE.super}
      />
      <KpiTile
        label="Hot accounts"
        value={tiers.hot}
        caption={TIER_SHORT_RULE.hot}
      />
      <KpiTile
        label="Warm accounts"
        value={tiers.warm}
        caption={TIER_SHORT_RULE.warm}
      />
      <KpiTile
        label="Signals"
        value={signals}
        caption={`Likes and comments, ${windowLabel}`}
      />
    </div>
  );
}
