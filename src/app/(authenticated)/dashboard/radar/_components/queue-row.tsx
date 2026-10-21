"use client";

import { motion, useReducedMotion } from "framer-motion";
import type { RouterOutputs } from "~/clients/trpc";
import dayjs from "~/lib/dayjs";
import { cn } from "~/lib/utils";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { ICP_FIT_THRESHOLD } from "~/server/radar/config";
import { BandGlyph } from "./band-glyph";
import { personLabel, plural } from "./radar-format";
import { ReasonChips } from "./reason-chips";
import { SignalLineRow } from "./signal-line-row";
import { TierPill } from "./tier-pill";

export type QueueRowData = RouterOutputs["radar"]["getQueue"]["items"][number];

// What an unresolved CEO lead says on the row (docs/radar-redesign-plan.md
// 5.5): the company tier and the lead status never share a badge.
export function leadLine(lead: NonNullable<QueueRowData["lead"]>): string {
  const action = (lead.ceoAction?.label ?? "engaged").toLowerCase();
  const author = lead.author
    ? ` a post by ${personLabel({ name: lead.author.name, title: lead.author.title })}`
    : "";
  const head = `${lead.competitorName} CEO ${action}${author} · ${dayjs(lead.ceoActedAt).fromNow()}`;
  switch (lead.status) {
    case "none_found":
      return `${head} · no ${lead.competitorName} rep in the look-back (${plural(
        lead.repsChecked,
        "rep",
        "reps",
      )} checked) · lead expires ${dayjs(lead.expiresAt).format("MMM D")}`;
    case "queued":
    case "digging":
      return `${head} · checking ${lead.competitorName}'s reps`;
    case "expired":
      return `${head} · lead expired ${dayjs(lead.expiresAt).format("MMM D")}`;
    case "corroborated":
      return head;
  }
}

function localPart(email: string): string {
  const at = email.indexOf("@");
  return at > 0 ? email.slice(0, at) : email;
}

export function QueueRow({
  row,
  selected,
  onSelect,
}: {
  row: QueueRowData;
  selected: boolean;
  onSelect: (companyId: string) => void;
}) {
  const reduced = useReducedMotion();
  const icpBadge =
    row.company.icpFit !== null && row.company.icpFit >= ICP_FIT_THRESHOLD;
  const tierReasonShown =
    row.company.tierReason && row.reasons[0]?.text !== row.company.tierReason
      ? row.company.tierReason
      : null;
  const lead = row.lead && row.lead.status !== "corroborated" ? row.lead : null;
  const lastActivity = row.lastSignalAt
    ? dayjs(row.lastSignalAt).fromNow()
    : null;
  const lastActivityTitle = row.lastSignalAt
    ? dayjs(row.lastSignalAt).format("MMM D, YYYY h:mm A")
    : undefined;
  // A snoozed row stays listed (last in its band) but muted, without its
  // latest signal line; "done" rows never reach the client.
  const snoozed =
    row.triage.status === "snoozed" &&
    row.triage.snoozedUntil !== null &&
    dayjs(row.triage.snoozedUntil).isAfter(dayjs());
  const owner = row.triage.ownerEmail;

  return (
    <motion.li
      layout={reduced ? false : "position"}
      transition={{ duration: 0.2, ease: [0.25, 0.46, 0.45, 0.94] }}
      data-state={selected ? "selected" : undefined}
      className={cn(
        "hover:bg-accent/40 transition-colors",
        selected && "bg-accent/40",
        snoozed && "opacity-60",
      )}
    >
      {/* Desktop: three lines plus the lead line. */}
      <div className="hidden space-y-1.5 px-4 py-3 md:block">
        <div className="flex min-w-0 items-center gap-2">
          <BandGlyph band={row.band} />
          <button
            type="button"
            onClick={() => onSelect(row.company.id)}
            className="hover:text-primary min-w-0 truncate text-left font-medium underline-offset-4 hover:underline"
            title={`Open ${row.company.name}`}
          >
            {row.company.name}
          </button>
          {row.company.tier && <TierPill tier={row.company.tier} />}
          {icpBadge && (
            <Badge className="px-1.5">{`ICP ${row.company.icpFit}`}</Badge>
          )}
          <div className="text-muted-foreground ml-auto flex min-w-0 shrink-0 items-center gap-3 text-xs tabular-nums">
            {row.counts.newInWindow > 0 && (
              <span className="text-foreground font-medium">
                {`${row.counts.newInWindow} new`}
              </span>
            )}
            <span>{plural(row.counts.people30d, "person", "people")}</span>
            {row.counts.competitors30d.length > 0 && (
              <span className="max-w-48 truncate">
                {row.counts.competitors30d.join(", ")}
              </span>
            )}
            {lastActivity && (
              <span title={lastActivityTitle}>{lastActivity}</span>
            )}
            {owner && (
              <Badge variant="outline" className="px-1.5" title={owner}>
                {localPart(owner)}
              </Badge>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onSelect(row.company.id)}
            >
              Details
            </Button>
          </div>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <ReasonChips reasons={row.reasons} max={3} />
          {tierReasonShown && (
            <span className="text-muted-foreground min-w-0 truncate text-xs">
              {tierReasonShown}
            </span>
          )}
        </div>
        {row.latest && !snoozed && <SignalLineRow signal={row.latest} />}
        {lead && (
          <p className="text-muted-foreground text-xs">{leadLine(lead)}</p>
        )}
      </div>

      {/* Mobile: a tappable card. */}
      <button
        type="button"
        onClick={() => onSelect(row.company.id)}
        className="flex min-h-11 w-full flex-col gap-1.5 px-4 py-3 text-left md:hidden"
        aria-label={`Open ${row.company.name}`}
      >
        <span className="flex min-w-0 items-center gap-2">
          <BandGlyph band={row.band} />
          <span className="min-w-0 truncate font-medium">
            {row.company.name}
          </span>
          {row.company.tier && <TierPill tier={row.company.tier} />}
        </span>
        <ReasonChips reasons={row.reasons} max={2} />
        <span className="text-muted-foreground flex flex-wrap items-center gap-x-3 text-xs tabular-nums">
          {row.counts.newInWindow > 0 && (
            <span className="text-foreground font-medium">
              {`${row.counts.newInWindow} new`}
            </span>
          )}
          <span>{plural(row.counts.people30d, "person", "people")}</span>
          {lastActivity && <span>{lastActivity}</span>}
          {owner && (
            <Badge variant="outline" className="px-1.5" title={owner}>
              {localPart(owner)}
            </Badge>
          )}
        </span>
      </button>
    </motion.li>
  );
}
