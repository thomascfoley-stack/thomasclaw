"use client";

import { trpc } from "~/clients/trpc";
import { ErrorDisplay } from "~/components/core/error-display";
import { RADAR_WINDOW_LABELS } from "~/server/radar/config";
import type { Tier } from "~/server/radar/types";
import { radarSummaryInput, type RadarParams } from "./radar-format";
import { AccountsSectionSkeleton } from "./accounts-section.skeleton";
import { TierAccountsTable } from "./tier-accounts-table";

export function AccountsSection({
  params,
  selectedCompanyId,
  onSelectCompany,
}: {
  params: RadarParams;
  selectedCompanyId: string | null;
  onSelectCompany: (companyId: string) => void;
}) {
  const { data, isLoading, error, refetch } = trpc.radar.getAccounts.useQuery(
    radarSummaryInput(params),
  );

  if (isLoading) return <AccountsSectionSkeleton />;

  if (error || !data) {
    return (
      <ErrorDisplay
        message={error?.message ?? "Couldn't load accounts."}
        retryText="Try again"
        onRetry={() => void refetch()}
      />
    );
  }

  const tiers: Tier[] =
    params.window === "all"
      ? ["super", "hot", "warm", "cooled"]
      : ["super", "hot", "warm"];
  const windowLabel = RADAR_WINDOW_LABELS[params.window].label;

  return (
    <section aria-label="Accounts by tier" className="space-y-4">
      {tiers.map((tier) => (
        <TierAccountsTable
          key={tier}
          tier={tier}
          rows={data.groups[tier]}
          truncated={data.truncated[tier]}
          windowLabel={windowLabel}
          selectedCompanyId={selectedCompanyId}
          onSelectCompany={onSelectCompany}
        />
      ))}
    </section>
  );
}
