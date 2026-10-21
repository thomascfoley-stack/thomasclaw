"use client";

import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import { CalendarDays, ExternalLink, Mail } from "lucide-react";
import { Badge } from "~/components/ui/badge";
import dayjs from "~/lib/dayjs";
import type { AssistantMeetingPrep } from "~/server/assistant/prep/prep.schema";

dayjs.extend(utc);
dayjs.extend(timezone);

const statuses = {
  ready: "Ready",
  partial: "Partial",
  unavailable: "Unavailable",
};

// Model text is rendered as escaped plain text; every link comes from the
// server-bound source record, never from the model.
export function MeetingPrepResults({ data }: { data: AssistantMeetingPrep }) {
  return (
    <section aria-label="Meeting prep results" className="space-y-4">
      <div className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <p>
          Prepared{" "}
          {dayjs(data.generatedAt)
            .tz(data.timezone)
            .format("MMM D, YYYY · h:mm A")}
        </p>
        <p className="break-all">Model: {data.model}</p>
        <p>
          Calendar: {statuses[data.events.status]} · Mail:{" "}
          {statuses[data.mail.status]}
        </p>
      </div>
      {data.events.notice && (
        <p className="bg-muted rounded-md p-3 text-sm break-words">
          {data.events.notice}
        </p>
      )}
      {data.mail.notice && (
        <p className="bg-muted rounded-md p-3 text-sm break-words">
          {data.mail.notice}
        </p>
      )}
      {!data.modelCalled ? (
        <p className="text-muted-foreground text-sm">
          {data.events.status === "unavailable"
            ? "Calendar unavailable, so nothing was prepared and nothing was sent to the model."
            : "No meetings today, so nothing was sent to the model."}
        </p>
      ) : (
        <ul className="space-y-4">
          {data.items.map((item) => (
            <li
              key={item.event.id}
              className="border-border bg-card space-y-3 rounded-lg border p-4"
            >
              <div className="space-y-1">
                <h3 className="flex items-start gap-2 text-sm font-medium break-words">
                  <CalendarDays
                    aria-hidden="true"
                    className="mt-0.5 size-4 shrink-0"
                  />
                  <span>{item.event.title || "Untitled meeting"}</span>
                </h3>
                <p className="text-muted-foreground text-sm">
                  {item.event.allDay
                    ? `All day · ${dayjs.tz(item.event.start, data.timezone).format("MMM D")}`
                    : `${dayjs(item.event.start).tz(data.timezone).format("h:mm A")} – ${dayjs(item.event.end).tz(data.timezone).format("h:mm A")}`}
                  {" · "}
                  {item.sources.length} source
                  {item.sources.length === 1 ? "" : "s"}
                </p>
              </div>
              {item.summary ? (
                <p className="text-sm break-words">{item.summary}</p>
              ) : (
                <p className="text-muted-foreground text-sm">
                  The model produced no prep for this meeting.
                </p>
              )}
              {item.points.length > 0 && (
                <ul className="space-y-3">
                  {item.points.map((point, index) => (
                    <li
                      key={`${item.event.id}-${index}`}
                      className="space-y-1.5 text-sm"
                    >
                      <p className="break-words">{point.text}</p>
                      <div className="flex flex-wrap gap-2">
                        {point.sources.map((source) =>
                          source.url?.startsWith("https://") ? (
                            <a
                              key={source.id}
                              className="text-primary inline-flex min-h-11 items-center gap-1 text-xs underline underline-offset-4 sm:min-h-0"
                              href={source.url}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              {source.kind === "event" ? (
                                <CalendarDays
                                  aria-hidden="true"
                                  className="size-3"
                                />
                              ) : (
                                <Mail aria-hidden="true" className="size-3" />
                              )}
                              <span className="max-w-[16rem] truncate">
                                {source.label}
                              </span>
                              <ExternalLink
                                aria-hidden="true"
                                className="size-3"
                              />
                            </a>
                          ) : (
                            <Badge key={source.id} variant="outline">
                              {source.kind === "event" ? "Event" : "Mail"}:{" "}
                              <span className="max-w-[12rem] truncate">
                                {source.label}
                              </span>
                            </Badge>
                          ),
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
      {data.dropped > 0 && (
        <p className="text-muted-foreground text-xs">
          {data.dropped} model point{data.dropped === 1 ? " was" : "s were"}{" "}
          left out because {data.dropped === 1 ? "it" : "they"} cited no known
          source.
        </p>
      )}
      <p className="text-muted-foreground text-xs">
        Model output is shown as plain text and may be wrong. Check the linked
        event or message before acting on it.
      </p>
    </section>
  );
}
