"use client";

import { Crown } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { EmptyState } from "~/components/core/empty-state";
import { ErrorDisplay } from "~/components/core/error-display";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { RADAR_WINDOW_LABELS } from "~/server/radar/config";
import { CeoLeadItem } from "./ceo-lead-item";
import { CeoLeadsCardSkeleton } from "./ceo-leads-card.skeleton";
import { radarCeoLeadsInput, type RadarParams } from "./radar-format";

export function CeoLeadsCard({
  params,
  onSelectCompany,
}: {
  params: RadarParams;
  onSelectCompany: (companyId: string) => void;
}) {
  const { data, isLoading, error, refetch } = trpc.radar.getCeoLeads.useQuery(
    radarCeoLeadsInput(params),
  );
  const windowLabel = RADAR_WINDOW_LABELS[params.window].label;

  if (isLoading) return <CeoLeadsCardSkeleton />;

  return (
    <Card className="gap-3 py-4">
      <CardHeader className="px-4">
        <CardTitle className="text-base">CEO leads</CardTitle>
        <CardDescription>
          {`A competitor's CEO engaged with someone's post, ${windowLabel}. The account turns Super only when another rep of that competitor engaged there too; Radar digs into the competitor's reps to check.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="px-0">
        {error || !data ? (
          <div className="px-4">
            <ErrorDisplay
              message={error?.message ?? "Couldn't load CEO leads."}
              retryText="Try again"
              onRetry={() => void refetch()}
            />
          </div>
        ) : data.items.length === 0 ? (
          <div className="px-4">
            <EmptyState
              icon={Crown}
              title="No CEO leads"
              description={`No competitor CEO engaged with a person at a prospect account, and no lead changed, in the ${windowLabel}.`}
            />
          </div>
        ) : (
          <ul className="divide-border divide-y">
            {data.items.map((lead) => (
              <CeoLeadItem
                key={lead.id}
                lead={lead}
                windowDays={data.corroborationWindowDays}
                onSelectCompany={onSelectCompany}
              />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
