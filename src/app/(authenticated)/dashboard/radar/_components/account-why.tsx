import type { RouterOutputs } from "~/clients/trpc";
import dayjs from "~/lib/dayjs";
import { TIER_LABELS } from "~/server/radar/config";
import { ReasonChips } from "./reason-chips";

type Account = RouterOutputs["radar"]["getAccount"];

// The "Why" block of the account sheet (docs/radar-redesign-plan.md 5.6):
// every reason chip, then the tier line with its clock named.
export function AccountWhy({ account }: { account: Account }) {
  const { tier } = account;
  const tierLabel = tier.tier ? TIER_LABELS[tier.tier] : "Not tiered";
  const tierLine = [
    `${tierLabel}: ${tier.tierReason ?? "no competitor activity in 30 days"}`,
    `${tier.signals30d} ${tier.signals30d === 1 ? "signal" : "signals"}`,
    `${tier.people30d} ${tier.people30d === 1 ? "person" : "people"}`,
    `30 days before the ${account.asOfLabel} scan`,
  ].join(" · ");

  return (
    <section aria-labelledby="account-why-heading" className="space-y-2">
      <h3 id="account-why-heading" className="text-sm font-medium">
        Why
      </h3>
      {account.reasons.length > 0 ? (
        <ReasonChips reasons={account.reasons} />
      ) : (
        <p className="text-muted-foreground text-xs">
          Competitor activity, but nothing that stands out in this window.
        </p>
      )}
      <p className="text-muted-foreground text-xs">{tierLine}</p>
      {tier.previousTier && tier.tier && tier.tierChangedAt && (
        <p className="text-muted-foreground text-xs">
          {`${TIER_LABELS[tier.previousTier]} → ${TIER_LABELS[tier.tier]} on ${dayjs(
            tier.tierChangedAt,
          ).format("MMM D")}`}
        </p>
      )}
      {tier.competitors30d.length > 0 && (
        <p className="text-muted-foreground text-xs">
          {`Competitors (30 d): ${tier.competitors30d.join(", ")}`}
        </p>
      )}
    </section>
  );
}
