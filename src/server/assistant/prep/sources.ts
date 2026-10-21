import "server-only";
import moment from "moment-timezone";
import { z } from "zod";
import { getComposioForUser } from "~/server/clients/composio";
import { createProviderBudget } from "../provider-budget";
import { addresses } from "../brief/addresses";
import { localDayWindow } from "../brief/day-window";
import {
  gmailId,
  gmailListing,
  gmailProfile,
  providerEnvelope,
} from "../brief/provider.schema";
import { clean, messageExcerpt } from "./mail-text";
import { gmailFullMessage, prepCalendarListing } from "./prep.schema";

// Bounded, read-only source gathering for meeting prep. Same tenant binding
// as the brief (per-user Composio id + the connected account id), four fixed
// read slugs, and the same 15s/60s wait budget. Nothing here calls a model.

const readSlugs = z.enum([
  "GMAIL_GET_PROFILE",
  "GMAIL_FETCH_EMAILS",
  "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID",
  "GOOGLECALENDAR_EVENTS_LIST",
]);

export const PREP_LIMITS = {
  events: 10,
  eventsWithMail: 8,
  addressesPerEvent: 6,
  messagesPerEvent: 3,
  attendees: 12,
  descriptionChars: 2000,
  mailDays: 14,
} as const;

type Status = "ready" | "partial" | "unavailable";

export interface PrepEventSource {
  id: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  url: string | null;
  description: string;
  location: string;
  organizer: { name: string; email: string } | null;
  attendees: { name: string; email: string }[];
}

export interface PrepMessageSource {
  id: string;
  subject: string;
  from: string;
  date: string | null;
  excerpt: string;
  url: string;
  eventIds: string[];
}

export interface PrepSources {
  generatedAt: string;
  timezone: string;
  windowStart: string;
  windowEnd: string;
  events: { status: Status; notice: string | null; items: PrepEventSource[] };
  mail: { status: Status; notice: string | null; items: PrepMessageSource[] };
}

function safeCalendarUrl(link: string | null | undefined): string | null {
  if (!link) return null;
  try {
    const parsed = new URL(link);
    return parsed.protocol === "https:" &&
      parsed.hostname === "calendar.google.com" &&
      !parsed.username &&
      !parsed.password
      ? parsed.href
      : null;
  } catch {
    return null;
  }
}

const email = z.string().trim().email();

export async function gatherPrepSources(userId: string): Promise<PrepSources> {
  const { now, timezone, start, end } = await localDayWindow(userId);
  const result: PrepSources = {
    generatedAt: now.toISOString(),
    timezone,
    windowStart: start.toISOString(),
    windowEnd: end.toISOString(),
    events: {
      status: "unavailable",
      notice:
        "Google Calendar is unavailable. Check your connection in Toolkits, then try again.",
      items: [],
    },
    mail: {
      status: "unavailable",
      notice:
        "Gmail is unavailable, so no related mail was included. Check your connection in Toolkits.",
      items: [],
    },
  };
  const bounded = createProviderBudget(60_000, 15_000);

  try {
    const context = await bounded(() => getComposioForUser(userId));
    const session = await bounded(() =>
      context.client.create(context.composioUserId, {}),
    );
    const toolkits = await bounded(() =>
      session.toolkits({ toolkits: ["gmail", "googlecalendar"] }),
    );
    const account = (slug: string) => {
      const connection = toolkits.items.find(
        (toolkit) => toolkit.slug === slug,
      )?.connection;
      return connection?.isActive ? connection.connectedAccount?.id : undefined;
    };
    async function read<T>(
      slug: z.infer<typeof readSlugs>,
      accountId: string,
      args: Record<string, string | number | boolean>,
      schema: z.ZodType<T, z.ZodTypeDef, object>,
    ): Promise<T> {
      const response = await bounded(() =>
        context.client.tools.execute(readSlugs.parse(slug), {
          userId: context.composioUserId,
          connectedAccountId: accountId,
          arguments: args,
          dangerouslySkipVersionCheck: true,
        }),
      );
      if (!response.successful) throw new Error("prep_source_unavailable");
      return providerEnvelope(schema).parse(response.data);
    }

    const calendarId = account("googlecalendar");
    if (!calendarId) return result;
    const listing = await read(
      "GOOGLECALENDAR_EVENTS_LIST",
      calendarId,
      {
        calendarId: "primary",
        timeMin: start.toISOString(),
        timeMax: end.toISOString(),
        timeZone: timezone,
        singleEvents: true,
        orderBy: "startTime",
        showDeleted: false,
        maxResults: 25,
        fields:
          "items(id,status,summary,description,location,start,end,htmlLink,organizer(email,displayName,self),attendees(email,displayName,self,responseStatus,organizer,optional)),nextPageToken",
      },
      prepCalendarListing,
    );

    let omitted = false;
    const seen = new Set<string>();
    const events: PrepEventSource[] = [];
    for (const event of listing.items ?? []) {
      if (!event) {
        omitted = true;
        continue;
      }
      if (
        event.status === "cancelled" ||
        event.attendees?.some(
          (attendee) => attendee.self && attendee.responseStatus === "declined",
        ) ||
        seen.has(event.id)
      )
        continue;
      const allDay = "date" in event.start;
      if (allDay !== "date" in event.end) {
        omitted = true;
        continue;
      }
      const eventStart =
        "date" in event.start
          ? moment.tz(event.start.date, "YYYY-MM-DD", true, timezone)
          : moment.parseZone(event.start.dateTime);
      const eventEnd =
        "date" in event.end
          ? moment.tz(event.end.date, "YYYY-MM-DD", true, timezone)
          : moment.parseZone(event.end.dateTime);
      if (
        !eventStart.isValid() ||
        !eventEnd.isValid() ||
        !eventEnd.isAfter(eventStart)
      ) {
        omitted = true;
        continue;
      }
      if (!eventStart.isBefore(end) || !eventEnd.isAfter(start)) continue;
      seen.add(event.id);
      const attendees: PrepEventSource["attendees"] = [];
      for (const attendee of event.attendees ?? []) {
        if (attendee.self) continue;
        const parsed = email.safeParse(attendee.email);
        if (!parsed.success) continue;
        attendees.push({
          name: clean(attendee.displayName ?? "", 120),
          email: parsed.data.toLowerCase(),
        });
        if (attendees.length >= PREP_LIMITS.attendees) break;
      }
      const organizerEmail = email.safeParse(event.organizer?.email);
      events.push({
        id: event.id,
        title: clean(event.summary ?? "", 300),
        start: allDay
          ? eventStart.format("YYYY-MM-DD")
          : eventStart.toISOString(),
        end: allDay ? eventEnd.format("YYYY-MM-DD") : eventEnd.toISOString(),
        allDay,
        url: safeCalendarUrl(event.htmlLink),
        description: clean(
          event.description ?? "",
          PREP_LIMITS.descriptionChars,
        ),
        location: clean(event.location ?? "", 300),
        organizer:
          organizerEmail.success && !event.organizer?.self
            ? {
                name: clean(event.organizer?.displayName ?? "", 120),
                email: organizerEmail.data.toLowerCase(),
              }
            : null,
        attendees,
      });
    }
    const truncated = events.length > PREP_LIMITS.events;
    result.events = {
      status:
        omitted || listing.nextPageToken || truncated ? "partial" : "ready",
      notice: omitted
        ? "Some events had unsupported metadata and were left out."
        : listing.nextPageToken
          ? "More events exist today. Only the first 25 were checked."
          : truncated
            ? `Only the first ${PREP_LIMITS.events} meetings today are prepared.`
            : null,
      items: events.slice(0, PREP_LIMITS.events),
    };

    const mailId = account("gmail");
    if (!mailId) return result;
    const profile = await read(
      "GMAIL_GET_PROFILE",
      mailId,
      { user_id: "me" },
      gmailProfile,
    );
    const own = profile.emailAddress;
    const messages = new Map<string, PrepMessageSource>();
    let mailOmitted = false;
    let lookups = 0;
    for (const event of result.events.items) {
      if (lookups >= PREP_LIMITS.eventsWithMail) break;
      const people = [
        ...new Set(
          [event.organizer?.email, ...event.attendees.map((a) => a.email)]
            .filter((value): value is string => !!value && value !== own)
            .slice(0, PREP_LIMITS.addressesPerEvent),
        ),
      ];
      if (people.length === 0) continue;
      lookups += 1;
      try {
        const query = `newer_than:${PREP_LIMITS.mailDays}d (${people
          .map((address) => `from:${address} OR to:${address}`)
          .join(" OR ")})`;
        const found = await read(
          "GMAIL_FETCH_EMAILS",
          mailId,
          {
            user_id: "me",
            query,
            max_results: PREP_LIMITS.messagesPerEvent,
            ids_only: true,
            include_payload: false,
            include_spam_trash: false,
          },
          gmailListing,
        );
        const ids = [
          ...new Set(
            (found.messages ?? [])
              .map((item) => item.id ?? item.messageId)
              .filter((value): value is string => !!value),
          ),
        ].slice(0, PREP_LIMITS.messagesPerEvent);
        for (const messageId of ids) {
          const existing = messages.get(messageId);
          if (existing) {
            existing.eventIds.push(event.id);
            continue;
          }
          try {
            const message = await read(
              "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID",
              mailId,
              { user_id: "me", message_id: messageId, format: "full" },
              gmailFullMessage,
            );
            if ((message.id ?? message.messageId) !== messageId)
              throw new Error("prep_message_mismatch");
            const headers = message.payload?.headers ?? [];
            const header = (name: string) =>
              headers.find((h) => h.name.trim().toLowerCase() === name)?.value;
            const from = addresses(header("from") ?? "");
            if (from?.length !== 1) throw new Error("prep_invalid_address");
            const dateHeader = header("date");
            const date = dateHeader ? moment(new Date(dateHeader)) : null;
            messages.set(messageId, {
              id: messageId,
              subject: clean(header("subject") ?? "", 300),
              from: from[0]!,
              date: date?.isValid() ? date.toISOString() : null,
              excerpt: messageExcerpt(message),
              url: `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(own)}#all/${gmailId.parse(messageId)}`,
              eventIds: [event.id],
            });
          } catch {
            mailOmitted = true;
          }
        }
      } catch {
        mailOmitted = true;
      }
    }
    result.mail = {
      status: mailOmitted ? "partial" : "ready",
      notice: mailOmitted
        ? "Some related mail could not be read. This is a partial view."
        : null,
      items: [...messages.values()],
    };
  } catch {
    return result;
  }
  return result;
}
