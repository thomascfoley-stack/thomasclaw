import dayjs from "~/lib/dayjs";
import type { RouterOutputs } from "~/clients/trpc";
import { Badge } from "~/components/ui/badge";
import { REP_EVENT_LABELS } from "~/server/radar/config";

type RepEvent = RouterOutputs["radar"]["getRepEvents"]["items"][number];

export function RepEventItem({
  event,
  showRep,
}: {
  event: RepEvent;
  showRep: boolean;
}) {
  const change =
    event.fromValue || event.toValue
      ? `${event.fromValue ?? "—"} → ${event.toValue ?? "—"}`
      : null;
  const who =
    event.source === "manual"
      ? `manual${event.actorEmail ? ` by ${event.actorEmail}` : ""}`
      : "auto";

  return (
    <li className="space-y-1 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Badge variant="secondary">{REP_EVENT_LABELS[event.type]}</Badge>
        {showRep && (
          <span className="min-w-0 truncate font-medium">
            {`${event.repName} · ${event.competitorName}`}
          </span>
        )}
      </div>
      {change && (
        <p className="text-muted-foreground text-xs break-words">{change}</p>
      )}
      <p className="text-muted-foreground text-xs">
        <time
          dateTime={dayjs(event.at).toISOString()}
          title={dayjs(event.at).format("MMM D, YYYY h:mm A")}
        >
          {dayjs(event.at).fromNow()}
        </time>
        {` · ${who}`}
      </p>
    </li>
  );
}
