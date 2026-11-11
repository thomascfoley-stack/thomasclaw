import moment from "moment-timezone";
import { z } from "zod";
import { SourceReadError, type ReadArgument } from "../composio-reader";
import { normalizeEmail, peopleTag } from "~/server/knowledge/people";
import { boundText } from "../ids";
import { backfillSinceMs } from "../sources.schema";
import type { SourceAdapter, SourceItem, SourcePage } from "./types";

const PAGE_SIZE = 100;
const LOOKAHEAD_DAYS = 90;

export const calendarReadSlugs = ["GOOGLECALENDAR_EVENTS_LIST"] as const;

const EVENT_FIELDS =
  "items(id,status,summary,description,location,start,end,updated,htmlLink,organizer(email,displayName),attendees(email,displayName,responseStatus,self),recurringEventId),nextPageToken,nextSyncToken";

const eventTime = z.object({
  dateTime: z.string().max(64).nullish(),
  date: z.string().max(16).nullish(),
  timeZone: z.string().max(64).nullish(),
});

const person = z.object({
  email: z.string().max(320).nullish(),
  displayName: z.string().max(300).nullish(),
  responseStatus: z.string().max(40).nullish(),
  self: z.boolean().nullish(),
});

const event = z.object({
  id: z.string().min(1).max(1024),
  status: z.string().max(40).nullish(),
  summary: z.string().max(10_000).nullish(),
  description: z.string().max(200_000).nullish(),
  location: z.string().max(4000).nullish(),
  start: eventTime.nullish(),
  end: eventTime.nullish(),
  updated: z.string().max(64).nullish(),
  htmlLink: z.string().max(4000).nullish(),
  organizer: person.nullish(),
  attendees: z.array(person).max(2000).nullish(),
  recurringEventId: z.string().max(1024).nullish(),
});

const listing = z.object({
  items: z.array(event.nullable().catch(null)).max(2500).nullish(),
  nextPageToken: z.string().max(4000).nullish(),
  nextSyncToken: z.string().max(4000).nullish(),
});

export const calendarCheckpoint = z.object({
  v: z.literal(1),
  syncToken: z.string().max(4000).nullable(),
  pageToken: z.string().max(4000).nullable(),
});
export type CalendarCheckpoint = z.infer<typeof calendarCheckpoint>;

const initialCheckpoint: CalendarCheckpoint = {
  v: 1,
  syncToken: null,
  pageToken: null,
};

function safeCalendarUrl(link: string | null | undefined): string | null {
  if (!link) return null;
  try {
    const parsed = new URL(link);
    if (
      parsed.protocol === "https:" &&
      parsed.hostname === "calendar.google.com" &&
      !parsed.username &&
      !parsed.password
    )
      return parsed.href;
  } catch {
    return null;
  }
  return null;
}

function describeTime(
  value: z.infer<typeof eventTime> | null | undefined,
  timezone: string,
): { label: string; date: Date | null; allDay: boolean } {
  if (value?.dateTime) {
    const parsed = moment.parseZone(value.dateTime);
    if (parsed.isValid())
      return {
        label: parsed.tz(timezone).format("YYYY-MM-DD HH:mm z"),
        date: parsed.toDate(),
        allDay: false,
      };
  }
  if (value?.date) {
    const parsed = moment.tz(value.date, "YYYY-MM-DD", true, timezone);
    if (parsed.isValid())
      return {
        label: parsed.format("YYYY-MM-DD"),
        date: parsed.toDate(),
        allDay: true,
      };
  }
  return { label: "unknown", date: null, allDay: false };
}

function describePerson(value: z.infer<typeof person>): string {
  const name = (value.displayName ?? "").trim();
  // Same spelling as every other source (people.ts), so the graph joins.
  const email = normalizeEmail(value.email ?? "") ?? (value.email ?? "").trim();
  const base =
    name && email ? `${name} <${email}>` : name || email || "unknown";
  const marked = value.self ? `${base} (me)` : base;
  return value.responseStatus ? `${marked} (${value.responseStatus})` : marked;
}

export function normalizeCalendarEvent(
  value: z.infer<typeof event>,
  timezone: string,
): SourceItem {
  const start = describeTime(value.start, timezone);
  const end = describeTime(value.end, timezone);
  const summary = (value.summary ?? "").trim() || "(untitled event)";
  const attendees = (value.attendees ?? []).map(describePerson);
  const lines = [
    `Event: ${summary}`,
    `When: ${start.label} to ${end.label}${start.allDay ? " (all day)" : ""}`,
    value.location ? `Where: ${value.location.trim()}` : null,
    value.organizer ? `Organizer: ${describePerson(value.organizer)}` : null,
    attendees.length > 0 ? `Attendees: ${attendees.join("; ")}` : null,
    value.recurringEventId ? "Recurring: yes" : null,
    value.status ? `Status: ${value.status}` : null,
  ].filter((line): line is string => line !== null);
  const description = (value.description ?? "").trim();
  return {
    externalId: value.id,
    version: value.updated ?? `${start.label}|${end.label}`,
    title: summary,
    text: boundText(
      description ? `${lines.join("\n")}\n\n${description}` : lines.join("\n"),
    ),
    url: safeCalendarUrl(value.htmlLink),
    occurredAt: start.date,
    metadata: {
      starts: start.label.slice(0, 40),
      ...(value.organizer?.email
        ? { organizer: value.organizer.email.slice(0, 200) }
        : {}),
      ...peopleTag(
        [value.organizer, ...(value.attendees ?? [])]
          .map((p) => (p?.email ? normalizeEmail(p.email) : null))
          .filter((e): e is string => e !== null),
      ),
    },
  };
}

function isSyncTokenExpired(error: SourceReadError): boolean {
  const text = error.message.toLowerCase();
  return (
    error.code === "rejected" &&
    (text.includes("410") ||
      text.includes("fullsyncrequired") ||
      text.includes("sync token"))
  );
}

export const googleCalendarAdapter: SourceAdapter = {
  kind: "googlecalendar_events",
  toolkitSlug: "googlecalendar",
  readSlugs: calendarReadSlugs,
  async fetchPage(input): Promise<SourcePage> {
    const parsed = calendarCheckpoint.safeParse(input.checkpoint);
    const checkpoint: CalendarCheckpoint = parsed.success
      ? parsed.data
      : initialCheckpoint;
    const notices: string[] = [];
    const now = moment(input.now);
    const args: Record<string, ReadArgument> = checkpoint.syncToken
      ? {
          calendarId: "primary",
          syncToken: checkpoint.syncToken,
          maxResults: PAGE_SIZE,
          fields: EVENT_FIELDS,
        }
      : {
          calendarId: "primary",
          timeMin: new Date(
            backfillSinceMs(input.now.getTime(), input.backfillDays),
          ).toISOString(),
          timeMax: now.clone().add(LOOKAHEAD_DAYS, "days").toISOString(),
          timeZone: input.timezone,
          singleEvents: true,
          showDeleted: true,
          maxResults: PAGE_SIZE,
          fields: EVENT_FIELDS,
        };

    let page: z.infer<typeof listing>;
    try {
      page = await input.reader.execute(
        "GOOGLECALENDAR_EVENTS_LIST",
        {
          ...args,
          ...(checkpoint.pageToken ? { pageToken: checkpoint.pageToken } : {}),
        },
        listing,
      );
    } catch (error) {
      if (error instanceof SourceReadError && isSyncTokenExpired(error)) {
        return {
          items: [],
          deletedExternalIds: [],
          checkpoint: { v: 1, syncToken: null, pageToken: null },
          hasMore: true,
          passCompleted: false,
          notices: [
            "Google's sync token expired; the calendar window is being re-read in full.",
          ],
        };
      }
      throw error;
    }

    const items: SourceItem[] = [];
    const deletedExternalIds: string[] = [];
    let skipped = 0;
    for (const raw of page.items ?? []) {
      if (!raw) {
        skipped += 1;
        continue;
      }
      if (raw.status === "cancelled") {
        deletedExternalIds.push(raw.id);
        continue;
      }
      if (
        raw.attendees?.some(
          (attendee) => attendee.self && attendee.responseStatus === "declined",
        )
      ) {
        deletedExternalIds.push(raw.id);
        continue;
      }
      items.push(normalizeCalendarEvent(raw, input.timezone));
    }
    if (skipped > 0)
      notices.push(
        `${skipped} event(s) had an unsupported shape and were skipped.`,
      );

    if (page.nextPageToken) {
      return {
        items,
        deletedExternalIds,
        checkpoint: { ...checkpoint, pageToken: page.nextPageToken },
        hasMore: true,
        passCompleted: false,
        notices,
      };
    }
    return {
      items,
      deletedExternalIds,
      checkpoint: {
        v: 1,
        syncToken: page.nextSyncToken ?? checkpoint.syncToken,
        pageToken: null,
      },
      hasMore: false,
      passCompleted: true,
      notices,
    };
  },
};
