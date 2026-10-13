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
import { CeoLeadItem } from "./ceo-lead-item";
import { CeoLeadsCardSkeleton } from "./ceo-leads-card.skeleton";
import { RADAR_CEO_LEADS_INPUT } from "./radar-format";

export function CeoLeadsCard({
  onSelectCompany,
}: {
  onSelectCompany: (companyId: string) => void;
}) {
  const { data, isLoading, error, refetch } = trpc.radar.getCeoLeads.useQuery(
    RADAR_CEO_LEADS_INPUT,
  );

  if (isLoading) return <CeoLeadsCardSkeleton />;

  return (
    <Card className="gap-3 py-4">
      <CardHeader className="px-4">
        <CardTitle className="text-base">CEO leads</CardTitle>
        <CardDescription>
          A competitor&apos;s CEO engaged with someone&apos;s post. The account
          turns Super only when another rep of that competitor engaged there
          too; Radar digs into the competitor&apos;s reps to check.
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
              description="None of the competitors' CEOs engaged with a person at a prospect account in the last 30 days."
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
