"use client";

import { ChevronDown, ExternalLink } from "lucide-react";
import type { ReactNode } from "react";
import { trpc } from "~/clients/trpc";
import { EmptyState } from "~/components/core/empty-state";
import { ErrorDisplay } from "~/components/core/error-display";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "~/components/ui/collapsible";
import { Separator } from "~/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "~/components/ui/sheet";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";
import { RADAR_WINDOW_LABELS, TRIAGE_BAND_LABELS } from "~/server/radar/config";
import { AccountActions } from "./account-actions";
import { AccountMark } from "./account-mark";
import { AccountHistory } from "./account-history";
import { AccountLead } from "./account-lead";
import { AccountPeople } from "./account-people";
import { AccountSheetSkeleton } from "./account-sheet.skeleton";
import { AccountTimeline } from "./account-timeline";
import { AccountWhy } from "./account-why";
import { BandGlyph } from "./band-glyph";
import { EmailDraftsCard } from "./email-drafts-card";
import { IcpFitCell } from "./icp-fit-cell";
import { LinkedinTouchesCard } from "./linkedin-touches-card";
import {
  radarAccountInput,
  safeLinkedInHref,
  type RadarParams,
} from "./radar-format";
import { TierPill } from "./tier-pill";
import { useIsMobile } from "./use-is-mobile";

const TIMELINE_COLLAPSE_OVER = 10;

// On a phone every section but Why folds; on desktop they are plain sections.
function SheetSection({
  isMobile,
  title,
  defaultOpen = true,
  children,
}: {
  isMobile: boolean;
  title: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  if (!isMobile) return <>{children}</>;
  return (
    <Collapsible defaultOpen={defaultOpen}>
      <CollapsibleTrigger className="group flex min-h-11 w-full items-center justify-between gap-2 text-left text-sm font-medium">
        <span>{title}</span>
        <ChevronDown
          className="text-muted-foreground size-4 shrink-0 transition-transform group-data-[state=open]:rotate-180"
          aria-hidden="true"
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="[&_h3]:sr-only">
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}

// The one account surface (docs/radar-redesign-plan.md 5.6): the why, the
// people, the CEO lead, the timeline. Opened by the `company` URL param, so
// Slack's ?company= links land here.
export function AccountSheet({
  companyId,
  params,
  onClose,
  update,
}: {
  companyId: string | null;
  params: RadarParams;
  onClose: () => void;
  update: (patch: Partial<RadarParams>) => void;
}) {
  const isMobile = useIsMobile();
  const { data, isLoading, error, refetch } = trpc.radar.getAccount.useQuery(
    radarAccountInput(params, companyId ?? ""),
    {
      enabled: companyId !== null,
      // While the assistant drafts for this account, poll until the draft
      // lands (docs/radar-redesign-plan.md 6.4).
      refetchInterval: (query) =>
        query.state.data?.drafting.active ? 5_000 : false,
    },
  );

  const notFound = error?.data?.code === "NOT_FOUND";
  const linkedinHref = safeLinkedInHref(data?.company.linkedinUrl);
  const timelineSignals = data?.signalCount ?? 0;

  return (
    <Sheet open={companyId !== null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        side={isMobile ? "bottom" : "right"}
        className={cn(
          "w-full overflow-y-auto",
          isMobile ? "h-[92dvh]" : "sm:max-w-xl",
        )}
      >
        {isLoading || !companyId ? (
          <>
            <SheetHeader>
              <SheetTitle className="sr-only">Loading account</SheetTitle>
              <SheetDescription className="sr-only">
                Loading the account details.
              </SheetDescription>
            </SheetHeader>
            <AccountSheetSkeleton />
          </>
        ) : error || !data ? (
          <>
            <SheetHeader>
              <SheetTitle>{notFound ? "Not found" : "Account"}</SheetTitle>
              <SheetDescription className="sr-only">
                {notFound
                  ? "Radar does not track this account."
                  : "The account could not be loaded."}
              </SheetDescription>
            </SheetHeader>
            <div className="px-4 pb-4">
              {notFound ? (
                <EmptyState title="Not an account Radar tracks" />
              ) : (
                <ErrorDisplay
                  message={error?.message ?? "Couldn't load this account."}
                  retryText="Try again"
                  onRetry={() => void refetch()}
                />
              )}
            </div>
          </>
        ) : (
          <>
            <SheetHeader className="pr-10">
              <SheetTitle className="font-heading text-lg">
                {data.company.name}
              </SheetTitle>
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                {data.tier.tier && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="inline-flex">
                        <TierPill tier={data.tier.tier} />
                      </span>
                    </TooltipTrigger>
                    <TooltipContent>
                      {`Tier over the 30 days before the ${data.asOfLabel} scan`}
                    </TooltipContent>
                  </Tooltip>
                )}
                <span className="inline-flex items-center gap-1.5 text-xs">
                  <BandGlyph band={data.band} />
                  <span>{TRIAGE_BAND_LABELS[data.band]}</span>
                </span>
                {linkedinHref && (
                  <a
                    href={linkedinHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-muted-foreground hover:text-primary inline-flex min-h-8 items-center gap-1 text-xs underline-offset-4 hover:underline"
                  >
                    LinkedIn
                    <ExternalLink className="size-3" aria-hidden="true" />
                  </a>
                )}
                <IcpFitCell
                  companyId={data.company.id}
                  companyName={data.company.name}
                  icpFit={data.company.icpFit}
                  hasIcpBuyer={data.company.hasIcpBuyer}
                />
              </div>
              <SheetDescription>
                {`${data.signalCount} counted ${
                  data.signalCount === 1 ? "signal" : "signals"
                } in ${RADAR_WINDOW_LABELS[params.window].label}`}
              </SheetDescription>
            </SheetHeader>

            <div className="space-y-6 px-4 pb-6">
              <AccountWhy account={data} />
              <Separator />
              <AccountMark account={data} />
              <AccountActions account={data} params={params} />
              <EmailDraftsCard account={data} />
              <Separator />
              <SheetSection isMobile={isMobile} title="LinkedIn touches">
                <LinkedinTouchesCard account={data} />
              </SheetSection>
              <Separator />
              <SheetSection
                isMobile={isMobile}
                title={`People at this account (${data.people.length})`}
              >
                <AccountPeople people={data.people} />
              </SheetSection>
              {data.leads.length > 0 && (
                <>
                  <Separator />
                  <SheetSection
                    isMobile={isMobile}
                    title={`CEO ${data.leads.length === 1 ? "lead" : "leads"}`}
                  >
                    <AccountLead leads={data.leads} />
                  </SheetSection>
                </>
              )}
              <Separator />
              <SheetSection
                isMobile={isMobile}
                title={`Timeline · ${RADAR_WINDOW_LABELS[params.window].label}`}
                defaultOpen={timelineSignals <= TIMELINE_COLLAPSE_OVER}
              >
                <AccountTimeline
                  days={data.days}
                  window={params.window}
                  truncated={data.truncated}
                  onAllTime={() => update({ window: "all" })}
                />
              </SheetSection>
              <Separator />
              <SheetSection
                isMobile={isMobile}
                title={`History (${data.actions.length})`}
                defaultOpen={false}
              >
                <AccountHistory actions={data.actions} />
              </SheetSection>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
