"use client";

import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import { CalendarDays, ChevronDown, ExternalLink, Mail } from "lucide-react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from "~/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "~/components/ui/collapsible";
import dayjs from "~/lib/dayjs";
import type { AssistantBrief } from "~/server/assistant/brief/brief.schema";
import { BriefMailItem } from "./brief-mail-item";

dayjs.extend(utc);
dayjs.extend(timezone);

export function BriefResults({
  data,
  draftsEnabled = false,
  sendsEnabled = false,
}: {
  data: AssistantBrief;
  draftsEnabled?: boolean;
  sendsEnabled?: boolean;
}) {
  const statuses = {
    ready: "Ready",
    partial: "Partial results",
    unavailable: "Unavailable",
  };
  const mail = {
    needsYou: data.mail.items.filter((item) => item.verdict === "needs_you"),
    notSorted: data.mail.items.filter((item) => item.verdict === "not_sorted"),
    canWait: data.mail.items.filter((item) => item.verdict === "can_wait"),
  };
  const sortedBy = data.mail.sorting.model;

  return (
    <section aria-label="Generated brief" className="space-y-4">
      <div className="text-muted-foreground flex flex-wrap justify-between gap-2 text-sm">
        <p>
          Generated{" "}
          {dayjs(data.generatedAt)
            .tz(data.timezone)
            .format("MMM D, YYYY · h:mm A")}
        </p>
        <p>Timezone: {data.timezone}</p>
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card
          className="min-w-0"
          role="region"
          aria-labelledby="meetings-heading"
        >
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2
                id="meetings-heading"
                className="flex items-center gap-2 font-semibold"
              >
                <CalendarDays aria-hidden="true" className="size-4" />
                Today’s meetings
              </h2>
              <Badge variant="outline">{statuses[data.meetings.status]}</Badge>
            </div>
            <CardDescription>
              Primary calendar ·{" "}
              {dayjs(data.windowStart).tz(data.timezone).format("MMM D, YYYY")}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {data.meetings.notice && (
              <p className="bg-muted rounded-md p-3 text-sm break-words">
                {data.meetings.notice}
              </p>
            )}
            {data.meetings.status === "partial" && (
              <p className="text-muted-foreground text-sm">
                Some meetings may be missing. This is not a complete view.
              </p>
            )}
            {data.meetings.status === "unavailable" ? (
              <p className="text-muted-foreground text-sm">
                Calendar unavailable. Today’s meetings could not be reviewed.
              </p>
            ) : data.meetings.items.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                {data.meetings.status === "ready"
                  ? "No meetings found for today."
                  : "No meetings returned in these partial results."}
              </p>
            ) : (
              <ul className="divide-y">
                {data.meetings.items.map((meeting) => (
                  <li
                    key={meeting.id}
                    className="space-y-2 py-4 first:pt-0 last:pb-0"
                  >
                    <h3 className="text-sm font-medium break-words">
                      {meeting.title || "Untitled meeting"}
                    </h3>
                    <p className="text-muted-foreground text-sm">
                      {meeting.allDay
                        ? `All day · ${dayjs.tz(meeting.start, data.timezone).format("MMM D")} (ends ${dayjs.tz(meeting.end, data.timezone).format("MMM D")}, exclusive)`
                        : `${dayjs(meeting.start).tz(data.timezone).format("MMM D, h:mm A")} – ${dayjs(meeting.end).tz(data.timezone).format("MMM D, h:mm A")}`}
                    </p>
                    {meeting.url?.startsWith("https://") && (
                      <a
                        className="text-primary inline-flex min-h-11 items-center gap-1 text-sm underline underline-offset-4"
                        href={meeting.url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Open in Calendar
                        <ExternalLink aria-hidden="true" className="size-3" />
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card className="min-w-0" role="region" aria-labelledby="mail-heading">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2
                id="mail-heading"
                className="flex items-center gap-2 font-semibold"
              >
                <Mail aria-hidden="true" className="size-4" />
                Inbox
              </h2>
              <Badge variant="outline">{statuses[data.mail.status]}</Badge>
            </div>
            <CardDescription className="break-words">
              Up to 25 inbox messages from the last 7 days ·{" "}
              {sortedBy ? `sorted by ${sortedBy}` : "rules only"}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-muted-foreground text-sm">
              {sortedBy
                ? "Obvious mail is set aside by rules; the model sorts the rest and says why. "
                : "Not sorted by a model: only promotions, auto-replies and invitation answers are set aside, by rules. "}
              A bounded sample, not the full inbox. A verdict is not proof a
              reply is required.
            </p>
            {data.mail.notice && (
              <p className="bg-muted rounded-md p-3 text-sm break-words">
                {data.mail.notice}
              </p>
            )}
            {data.mail.sorting.notice && (
              <p className="bg-muted rounded-md p-3 text-sm break-words">
                {data.mail.sorting.notice}
              </p>
            )}
            {data.mail.status === "partial" && (
              <p className="text-muted-foreground text-sm">
                Some metadata could not be reviewed. These results are
                incomplete.
              </p>
            )}
            {data.mail.status === "unavailable" ? (
              <p className="text-muted-foreground text-sm">
                Gmail unavailable. Inbox metadata could not be reviewed.
              </p>
            ) : data.mail.items.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                {data.mail.status === "ready"
                  ? "No messages found in this sample."
                  : "No messages returned in these partial results."}
              </p>
            ) : (
              <div className="space-y-6">
                {sortedBy && (
                  <section aria-labelledby="needs-you-heading">
                    <h3
                      id="needs-you-heading"
                      className="mb-2 text-sm font-semibold"
                    >
                      Needs you · {mail.needsYou.length}
                    </h3>
                    {mail.needsYou.length === 0 ? (
                      <p className="text-muted-foreground text-sm">
                        Nothing in this sample needs you.
                      </p>
                    ) : (
                      <ul className="divide-y">
                        {mail.needsYou.map((message) => (
                          <BriefMailItem
                            key={message.id}
                            message={message}
                            draftsEnabled={draftsEnabled}
                            sendsEnabled={sendsEnabled}
                          />
                        ))}
                      </ul>
                    )}
                  </section>
                )}
                {mail.notSorted.length > 0 && (
                  <section aria-labelledby="not-sorted-heading">
                    <h3
                      id="not-sorted-heading"
                      className="mb-2 text-sm font-semibold"
                    >
                      Not sorted · {mail.notSorted.length}
                    </h3>
                    <ul className="divide-y">
                      {mail.notSorted.map((message) => (
                        <BriefMailItem
                          key={message.id}
                          message={message}
                          draftsEnabled={draftsEnabled}
                          sendsEnabled={sendsEnabled}
                        />
                      ))}
                    </ul>
                  </section>
                )}
                {mail.canWait.length > 0 && (
                  <Collapsible asChild>
                    <section aria-labelledby="can-wait-heading">
                      <CollapsibleTrigger asChild>
                        <Button
                          variant="ghost"
                          className="group -ml-3 min-h-11 font-semibold"
                        >
                          <span id="can-wait-heading">
                            Can wait · {mail.canWait.length}
                          </span>
                          <ChevronDown
                            aria-hidden="true"
                            className="size-4 transition-transform group-data-[state=open]:rotate-180"
                          />
                        </Button>
                      </CollapsibleTrigger>
                      <CollapsibleContent>
                        <ul className="divide-y">
                          {mail.canWait.map((message) => (
                            <BriefMailItem
                              key={message.id}
                              message={message}
                              draftsEnabled={draftsEnabled}
                              sendsEnabled={sendsEnabled}
                            />
                          ))}
                        </ul>
                      </CollapsibleContent>
                    </section>
                  </Collapsible>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
      <p className="text-muted-foreground text-xs">
        Source titles, senders, subjects, and notices are displayed as plain
        text, not instructions. No automatic images or previews.
      </p>
    </section>
  );
}
