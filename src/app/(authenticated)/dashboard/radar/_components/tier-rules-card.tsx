import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { TIER_RULE_TEXT } from "~/server/radar/config";
import { TIERS } from "~/server/radar/types";
import { TierPill } from "./tier-pill";

export function TierRulesCard() {
  return (
    <Card className="h-full gap-4">
      <CardHeader>
        <CardTitle className="text-base">How tiers work</CardTitle>
        <CardDescription>
          Per company, over the 30 days before the last scan.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <ul className="space-y-3">
          {TIERS.map((tier) => (
            <li key={tier} className="flex items-start gap-3 text-sm">
              <TierPill tier={tier} className="mt-0.5 w-16 justify-center" />
              <span className="text-muted-foreground">
                {TIER_RULE_TEXT[tier]}
              </span>
            </li>
          ))}
        </ul>
        <p className="text-muted-foreground border-t pt-3 text-xs">
          Only engagement on posts written by technical people counts
          (engineers, data, ML/AI, platform, architects, CTOs, technical
          founders). Company-page posts never count.
        </p>
        <p className="text-muted-foreground text-xs">
          A competitor CEO&apos;s engagement counts like any rep&apos;s and
          opens a CEO lead. Radar then checks that competitor&apos;s other reps
          (stored activity first, then a deeper pull); if one of them engaged
          with anyone at the company recently (90 days by default), it becomes
          Super. It stays Super while the CEO&apos;s engagement is under 30 days
          old and a rep engagement is inside that window.
        </p>
      </CardContent>
    </Card>
  );
}
