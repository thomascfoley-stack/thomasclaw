"use client";

import { ExternalLink } from "lucide-react";
import type { ReactNode } from "react";
import type { RouterOutputs } from "~/clients/trpc";
import dayjs from "~/lib/dayjs";
import { cn } from "~/lib/utils";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "~/components/ui/tooltip";
import {
  DIG_SKIP_REASON_LABELS,
  RADAR_TIER_RULES,
} from "~/server/radar/config";
import { CeoLeadStatusBadge } from "./ceo-lead-status-badge";
import { personLabel, plural, safeLinkedInHref } from "./radar-format";
import { TierPill } from "./tier-pill";

type CeoLead = RouterOutputs["radar"]["getCeoLeads"]["items"][number];

const LINK_CLASS = "hover:text-primary underline-offset-4 hover:underline";

function MaybeLink({
  href,
  className,
  children,
}: {
  href: string | null | undefined;
  className?: string;
  children: ReactNode;
}) {
  const safe = safeLinkedInHref(href);
  if (!safe) return <span className={className}>{children}</span>;
  return (
    <a
      href={safe}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(LINK_CLASS, className)}
    >
      {children}
    </a>
  );
}

// The lead's expiry is always ceoActedAt + the tier window (section 4.8):
// say so instead of "watching until", which read as a separate clock.
export function leadExpiryText(expiresAt: Date): string {
  return `Lead expires ${dayjs(expiresAt).format("MMM D")} (${RADAR_TIER_RULES.windowDays} days after the CEO's engagement).`;
}

export function statusLine(lead: CeoLead, windowDays: number): string {
  switch (lead.status) {
    case "queued":
      return lead.skipReason
        ? DIG_SKIP_REASON_LABELS[lead.skipReason]
        : "Waiting for the next dig";
    case "digging":
      return `Checking ${lead.competitorName}'s reps for engagement here`;
    case "corroborated":
      return lead.tierReason ?? "Confirmed by another rep";
    case "none_found":
      return `No ${lead.competitorName} rep engagement in ${windowDays} days${
        lead.skipReason ? ` (${DIG_SKIP_REASON_LABELS[lead.skipReason]})` : ""
      }. ${leadExpiryText(lead.expiresAt)}`;
    case "expired":
      return `Lead expired ${dayjs(lead.expiresAt).format("MMM D")}.`;
  }
}

export function CeoLeadItem({
  lead,
  windowDays,
  onSelectCompany,
}: {
  lead: CeoLead;
  windowDays: number;
  onSelectCompany: (companyId: string) => void;
}) {
  const actionHref =
    safeLinkedInHref(lead.ceoAction?.url) ??
    safeLinkedInHref(lead.ceoAction?.postUrl);

  return (
    <li className="space-y-2 px-4 py-3 text-sm">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <button
          type="button"
          onClick={() => onSelectCompany(lead.company.id)}
          className="hover:text-primary max-w-full truncate text-left font-medium underline-offset-4 hover:underline"
          title={`Show signals for ${lead.company.name}`}
        >
          {lead.company.name}
        </button>
        {lead.company.tier && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="inline-flex items-center gap-1">
                <span className="text-muted-foreground text-xs">Account</span>
                <TierPill tier={lead.company.tier} />
              </span>
            </TooltipTrigger>
            <TooltipContent className="max-w-xs">
              {`The account's tier over the ${RADAR_TIER_RULES.windowDays} days before the last scan. It can differ from this lead's status: Super also comes from two or more competitors.`}
            </TooltipContent>
          </Tooltip>
        )}
        <span className="inline-flex items-center gap-1">
          <span className="text-muted-foreground text-xs">Lead</span>
          <CeoLeadStatusBadge status={lead.status} />
        </span>
        <span className="text-muted-foreground text-xs">
          {`${plural(lead.repsChecked, "rep", "reps")} checked`}
        </span>
      </div>

      <p className="text-muted-foreground min-w-0">
        <MaybeLink href={lead.ceo.linkedinUrl} className="text-foreground">
          {`${lead.ceo.name}, ${lead.competitorName} CEO`}
        </MaybeLink>{" "}
        {actionHref ? (
          <a
            href={actionHref}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(
              "text-primary inline-flex items-center gap-1",
              LINK_CLASS,
            )}
          >
            {(lead.ceoAction?.label ?? "engaged").toLowerCase()}
            <ExternalLink className="size-3" aria-hidden="true" />
            <span className="sr-only">(opens LinkedIn)</span>
          </a>
        ) : (
          <span>{(lead.ceoAction?.label ?? "engaged").toLowerCase()}</span>
        )}{" "}
        a post by{" "}
        <MaybeLink href={lead.author?.linkedinUrl} className="text-foreground">
          {personLabel({
            name: lead.author?.name ?? null,
            title: lead.author?.title ?? null,
          })}
        </MaybeLink>{" "}
        <span className="text-xs">{dayjs(lead.ceoActedAt).fromNow()}</span>
      </p>

      <p
        className={cn(
          "text-xs",
          lead.status === "corroborated"
            ? "text-destructive font-medium"
            : "text-muted-foreground",
        )}
      >
        {statusLine(lead, windowDays)}
      </p>

      {lead.engagements.length > 0 && (
        <div className="border-border space-y-1 border-l pl-3">
          <p className="text-muted-foreground text-xs italic">
            {`Rep engagement within the ${windowDays}-day look-back`}
          </p>
          <ul className="space-y-1">
            {lead.engagements.slice(0, 5).map((e) => (
              <li key={e.id} className="text-muted-foreground min-w-0 text-xs">
                <MaybeLink href={e.rep.linkedinUrl} className="text-foreground">
                  {e.rep.roleLabel
                    ? `${e.rep.name} (${e.rep.roleLabel})`
                    : e.rep.name}
                </MaybeLink>{" "}
                <MaybeLink href={e.url ?? e.postUrl} className="text-primary">
                  {e.label.toLowerCase()}
                </MaybeLink>{" "}
                {e.personName ? (
                  <>
                    {"a post by "}
                    <MaybeLink href={e.personLinkedinUrl}>
                      {e.personName}
                    </MaybeLink>
                  </>
                ) : (
                  "a post there"
                )}{" "}
                {dayjs(e.actedAt).fromNow()}
              </li>
            ))}
            {lead.engagements.length > 5 && (
              <li className="text-muted-foreground text-xs">
                {`+${lead.engagements.length - 5} more`}
              </li>
            )}
          </ul>
        </div>
      )}
    </li>
  );
}
