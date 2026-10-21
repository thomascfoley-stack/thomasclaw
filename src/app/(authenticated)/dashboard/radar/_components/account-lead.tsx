"use client";

import { ExternalLink } from "lucide-react";
import type { ReactNode } from "react";
import type { RouterOutputs } from "~/clients/trpc";
import dayjs from "~/lib/dayjs";
import { cn } from "~/lib/utils";
import { CeoLeadStatusBadge } from "./ceo-lead-status-badge";
import { DEFAULT_CORROBORATION_WINDOW_DAYS, statusLine } from "./lead-copy";
import { personLabel, plural, safeLinkedInHref } from "./radar-format";
import { SignalLineRow } from "./signal-line-row";

type Leads = RouterOutputs["radar"]["getAccount"]["leads"];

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

// The account's live CEO leads (docs/competitor-radar.md 4.8): who the
// competitor's CEO engaged with, where the dig stands, and the rep
// engagements that confirmed it.
export function AccountLead({
  leads,
  windowDays = DEFAULT_CORROBORATION_WINDOW_DAYS,
}: {
  leads: Leads;
  windowDays?: number;
}) {
  if (leads.length === 0) return null;

  return (
    <div className="space-y-4">
      {leads.map((lead) => {
        const actionHref =
          safeLinkedInHref(lead.ceoAction?.url) ??
          safeLinkedInHref(lead.ceoAction?.postUrl);
        return (
          <section
            key={lead.id}
            aria-labelledby={`account-lead-${lead.id}`}
            className="space-y-2 text-sm"
          >
            <h3 id={`account-lead-${lead.id}`} className="text-sm font-medium">
              {`CEO lead · ${lead.competitorName}`}
            </h3>
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <span className="inline-flex items-center gap-1">
                <span className="text-muted-foreground text-xs">Lead</span>
                <CeoLeadStatusBadge status={lead.status} />
              </span>
              <span className="text-muted-foreground text-xs">
                {`${plural(lead.repsChecked, "rep", "reps")} checked`}
              </span>
            </div>

            <p className="text-muted-foreground min-w-0">
              <MaybeLink
                href={lead.ceo.linkedinUrl}
                className="text-foreground"
              >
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
                <span>
                  {(lead.ceoAction?.label ?? "engaged").toLowerCase()}
                </span>
              )}{" "}
              a post by{" "}
              <MaybeLink
                href={lead.author?.linkedinUrl}
                className="text-foreground"
              >
                {personLabel({
                  name: lead.author?.name ?? null,
                  title: lead.author?.title ?? null,
                })}
              </MaybeLink>
              <span className="text-xs">{` · ${dayjs(lead.ceoActedAt).fromNow()}`}</span>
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
              <div className="border-border space-y-2 border-l pl-3">
                <p className="text-muted-foreground text-xs italic">
                  {`Rep engagement within the ${windowDays}-day look-back`}
                </p>
                <ul className="space-y-2">
                  {lead.engagements.map((s) => (
                    <li key={s.id}>
                      <SignalLineRow signal={s} showQuality={false} />
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
