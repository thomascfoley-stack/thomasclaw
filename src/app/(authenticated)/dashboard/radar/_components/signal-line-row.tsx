"use client";

import { ExternalLink } from "lucide-react";
import type { RouterOutputs } from "~/clients/trpc";
import dayjs from "~/lib/dayjs";
import { cn } from "~/lib/utils";
import { Badge } from "~/components/ui/badge";
import { personLabel, repLabel, safeLinkedInHref } from "./radar-format";
import { SignalQualityLine } from "./signal-quality-line";

export type SignalLineData =
  RouterOutputs["radar"]["getQueue"]["items"][number]["latest"] & object;

const LINK_CLASS = "hover:text-primary underline-offset-4 hover:underline";

// One counted signal in two lines: who did what to whose post (with
// LinkedIn links), then the judge's verdict. Used by the queue row's latest
// line and the account timeline (docs/radar-redesign-plan.md 5.5, 5.6).
export function SignalLineRow({
  signal,
  showTime = true,
  showQuality = true,
  className,
}: {
  signal: SignalLineData;
  showTime?: boolean;
  showQuality?: boolean;
  className?: string;
}) {
  const actionHref =
    safeLinkedInHref(signal.actionUrl) ?? safeLinkedInHref(signal.postUrl);
  const repHref = safeLinkedInHref(signal.rep.linkedinUrl);
  const personHref = safeLinkedInHref(signal.person.linkedinUrl);

  return (
    <div className={cn("min-w-0 space-y-1 text-sm", className)}>
      <p className="text-muted-foreground min-w-0">
        {showTime && (
          <time
            dateTime={dayjs(signal.actedAt).toISOString()}
            title={dayjs(signal.actedAt).format("MMM D, YYYY h:mm A")}
            className="mr-2 text-xs tabular-nums"
          >
            {`${signal.actedAtExact ? "" : "≈ "}${dayjs(signal.actedAt).fromNow()}`}
          </time>
        )}
        {repHref ? (
          <a
            href={repHref}
            target="_blank"
            rel="noopener noreferrer"
            className={cn("text-foreground", LINK_CLASS)}
          >
            {repLabel(signal.rep)}
          </a>
        ) : (
          <span className="text-foreground">{repLabel(signal.rep)}</span>
        )}{" "}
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
            {signal.actionLabel.toLowerCase()}
            <ExternalLink className="size-3" aria-hidden="true" />
            <span className="sr-only">(opens LinkedIn)</span>
          </a>
        ) : (
          <span>{signal.actionLabel.toLowerCase()}</span>
        )}{" "}
        {signal.person.isCompanyPage ? (
          <>
            {"a post by "}
            <span className="text-foreground">
              {signal.person.name ?? "a company page"}
            </span>{" "}
            <Badge variant="outline">Company page</Badge>
          </>
        ) : (
          <>
            {"a post by "}
            {personHref ? (
              <a
                href={personHref}
                target="_blank"
                rel="noopener noreferrer"
                className={cn("text-foreground", LINK_CLASS)}
              >
                {personLabel(signal.person)}
              </a>
            ) : (
              <span className="text-foreground">
                {personLabel(signal.person)}
              </span>
            )}
            {signal.person.isIcpBuyer && (
              <Badge className="ml-1.5 align-middle">ICP</Badge>
            )}
          </>
        )}
      </p>
      {signal.text && (
        <p className="text-muted-foreground line-clamp-2 text-xs">
          {signal.text}
        </p>
      )}
      {showQuality && (
        <SignalQualityLine quality={signal.quality} excluded={false} />
      )}
    </div>
  );
}
