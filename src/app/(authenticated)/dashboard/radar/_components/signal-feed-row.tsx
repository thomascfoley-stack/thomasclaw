"use client";

import { ExternalLink } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import dayjs from "~/lib/dayjs";
import { cn } from "~/lib/utils";
import { Badge } from "~/components/ui/badge";
import { EXCLUDED_REASON_LABELS } from "~/server/radar/config";
import { personLabel, repLabel, safeLinkedInHref } from "./radar-format";
import { SignalQualityLine } from "./signal-quality-line";
import { TierPill } from "./tier-pill";

type FeedItem = RouterOutputs["radar"]["getFeed"]["items"][number];

const EXTERNAL_LINK_CLASS =
  "hover:text-primary underline-offset-4 hover:underline";

export function SignalFeedRow({
  item,
  onSelectCompany,
}: {
  item: FeedItem;
  onSelectCompany: (companyId: string) => void;
}) {
  const actionHref =
    safeLinkedInHref(item.actionUrl) ?? safeLinkedInHref(item.postUrl);
  const repHref = safeLinkedInHref(item.rep.linkedinUrl);
  const personHref = safeLinkedInHref(item.person.linkedinUrl);
  const excluded = item.status === "excluded";
  const company = item.company;

  return (
    <li
      className={cn(
        "grid grid-cols-1 gap-1.5 px-4 py-3 text-sm lg:grid-cols-[7rem_minmax(0,1fr)_minmax(0,1.2fr)] lg:gap-x-4",
        excluded && "opacity-70",
      )}
    >
      <div className="text-muted-foreground text-xs">
        <time
          dateTime={dayjs(item.actedAt).toISOString()}
          title={dayjs(item.actedAt).format("MMM D, YYYY h:mm A")}
          className="tabular-nums"
        >
          {`${item.actedAtExact ? "" : "≈ "}${dayjs(item.actedAt).fromNow()}`}
        </time>
      </div>

      <div className="min-w-0 space-y-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          {company ? (
            <button
              type="button"
              onClick={() => onSelectCompany(company.id)}
              className="hover:text-primary max-w-full truncate text-left font-medium underline-offset-4 hover:underline"
              title={`Show signals for ${company.name}`}
            >
              {company.name}
            </button>
          ) : (
            <span className="text-muted-foreground font-medium">
              Unknown company
            </span>
          )}
          {company?.tier && <TierPill tier={company.tier} />}
          {item.isBaseline && (
            <Badge variant="outline">{item.held ? "Held" : "Baseline"}</Badge>
          )}
          {item.posted && <Badge variant="outline">Posted</Badge>}
          {excluded && item.excludedReason && (
            <Badge variant="secondary">
              {EXCLUDED_REASON_LABELS[item.excludedReason]}
            </Badge>
          )}
        </div>
        <p className="text-muted-foreground min-w-0">
          {repHref ? (
            <a
              href={repHref}
              target="_blank"
              rel="noopener noreferrer"
              className={cn("text-foreground", EXTERNAL_LINK_CLASS)}
            >
              {repLabel(item.rep)}
            </a>
          ) : (
            <span className="text-foreground">{repLabel(item.rep)}</span>
          )}{" "}
          {actionHref ? (
            <a
              href={actionHref}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(
                "text-primary inline-flex items-center gap-1",
                EXTERNAL_LINK_CLASS,
              )}
            >
              {item.actionLabel.toLowerCase()}
              <ExternalLink className="size-3" aria-hidden="true" />
              <span className="sr-only">(opens LinkedIn)</span>
            </a>
          ) : (
            <span>{item.actionLabel.toLowerCase()}</span>
          )}
        </p>
        <SignalQualityLine quality={item.quality} excluded={excluded} />
      </div>

      <div className="min-w-0 space-y-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-muted-foreground text-xs">Engaged with</span>
          {item.person.isCompanyPage ? (
            <>
              <span className="font-medium">
                {item.person.name ?? company?.name ?? "A company page"}
              </span>
              <Badge variant="outline">Company page</Badge>
            </>
          ) : personHref ? (
            <a
              href={personHref}
              target="_blank"
              rel="noopener noreferrer"
              className={cn("min-w-0 font-medium", EXTERNAL_LINK_CLASS)}
            >
              {personLabel(item.person)}
            </a>
          ) : (
            <span className="min-w-0 font-medium">
              {personLabel(item.person)}
            </span>
          )}
          {item.person.isIcpBuyer && <Badge>ICP</Badge>}
        </div>
        {item.text && (
          <p className="text-muted-foreground line-clamp-2 text-xs">
            {item.text}
          </p>
        )}
      </div>
    </li>
  );
}
