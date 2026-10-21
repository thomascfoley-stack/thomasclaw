"use client";

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "~/components/ui/sheet";
import {
  TIER_RULE_TEXT,
  TRIAGE_BAND_LABELS,
  TRIAGE_BAND_RULE,
} from "~/server/radar/config";
import { TIERS, TRIAGE_BANDS } from "~/server/radar/types";
import { BandGlyph } from "./band-glyph";
import { TierPill } from "./tier-pill";

// "How Radar ranks" (docs/radar-redesign-plan.md 5.9): the two clocks, the
// bands, the tiers and the counting rules, opened from the info icons.
export function RulesSheet({
  open,
  onOpenChange,
  asOfLabel,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  asOfLabel: string | null;
}) {
  const scanLabel = asOfLabel ? `${asOfLabel} scan` : "last scan";

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader className="pr-10">
          <SheetTitle className="font-heading text-lg">
            How Radar ranks
          </SheetTitle>
          <SheetDescription>
            What the bands and tiers mean, and which clock each number uses.
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-6 px-4 pb-6 text-sm">
          <section className="space-y-2">
            <h3 className="text-sm font-medium">Two clocks</h3>
            <p className="text-muted-foreground">
              {`State (tiers, CEO leads) is the 30 days before the ${scanLabel}. Activity (signals, new) is the window you pick, counted back from that same scan; This scan is what the scan inserted.`}
            </p>
          </section>

          <section className="space-y-3">
            <h3 className="text-sm font-medium">Bands</h3>
            <ul className="space-y-3">
              {TRIAGE_BANDS.map((band) => (
                <li key={band} className="flex items-start gap-3">
                  <BandGlyph band={band} className="mt-0.5" />
                  <div className="min-w-0">
                    <p className="font-medium">{TRIAGE_BAND_LABELS[band]}</p>
                    <p className="text-muted-foreground">
                      {TRIAGE_BAND_RULE[band]}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </section>

          <section className="space-y-3">
            <h3 className="text-sm font-medium">Tiers</h3>
            <ul className="space-y-3">
              {TIERS.map((tier) => (
                <li key={tier} className="flex items-start gap-3">
                  <TierPill
                    tier={tier}
                    className="mt-0.5 w-16 justify-center"
                  />
                  <span className="text-muted-foreground">
                    {TIER_RULE_TEXT[tier]}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <section className="space-y-2">
            <h3 className="text-sm font-medium">What counts</h3>
            <p className="text-muted-foreground text-xs">
              Only engagement on posts written by technical people counts
              (engineers, data, ML/AI, platform, architects, CTOs, technical
              founders). Company-page posts never count.
            </p>
            <p className="text-muted-foreground text-xs">
              A competitor CEO&apos;s engagement counts like any rep&apos;s and
              opens a CEO lead. Radar then checks that competitor&apos;s other
              reps (stored activity first, then a deeper pull); if one of them
              engaged with anyone at the company recently (90 days by default),
              it becomes Super. It stays Super while the CEO&apos;s engagement
              is under 30 days old and a rep engagement is inside that window.
            </p>
            <p className="text-muted-foreground text-xs">
              Only engagements judged a signal count; Unjudged and Noise are
              listed under Activity.
            </p>
          </section>
        </div>
      </SheetContent>
    </Sheet>
  );
}
