import "server-only";
import moment from "moment-timezone";
import { z } from "zod";
import { db } from "~/server/clients/db";
import { getComposioForUser } from "~/server/clients/composio";
import type { AssistantBrief } from "./brief.schema";
import { selectBriefMail } from "./mail-candidates";
import {
  calendarListing,
  gmailId,
  gmailListing,
  gmailMetadata,
  gmailProfile,
  providerEnvelope,
} from "./provider.schema";

const readSlugs = z.enum([
  "GMAIL_GET_PROFILE",
  "GMAIL_FETCH_EMAILS",
  "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID",
  "GOOGLECALENDAR_EVENTS_LIST",
]);

function addresses(value: string): string[] | null {
  if (value.length > 16_000) return null;
  const parts: string[] = [];
  let quoted = false;
  let escaped = false;
  let offset = 0;
  for (let index = 0; index < value.length; index++) {
    const character = value[index];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (quoted && character === "\\") {
      escaped = true;
      continue;
    }
    if (character === '"') quoted = !quoted;
    if (character === "," && !quoted) {
      parts.push(value.slice(offset, index));
      offset = index + 1;
      if (parts.length >= 500) return null;
    }
  }
  if (quoted || escaped) return null;
  parts.push(value.slice(offset));
  const result: string[] = [];
  for (const part of parts) {
    const match = /^(?:[^<>]*<([^<>]+)>|([^<>]+))$/.exec(part.trim());
    const parsed = z
      .string()
      .trim()
      .email()
      .safeParse(match?.[1] ?? match?.[2]);
    if (!parsed.success) return null;
    result.push(parsed.data.toLowerCase());
  }
  return result;
}

export async function getAssistantBrief(
  userId: string,
): Promise<AssistantBrief> {
  const now = moment();
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { timezone: true },
  });
  const timezone =
    user?.timezone && moment.tz.zone(user.timezone) ? user.timezone : "UTC";
  const start = now.clone().tz(timezone).startOf("day");
  const end = start.clone().add(1, "day");
  const result: AssistantBrief = {
    generatedAt: now.toISOString(),
    timezone,
    windowStart: start.toISOString(),
    windowEnd: end.toISOString(),
    mail: {
      status: "unavailable",
      notice:
        "Gmail is unavailable. Check your connection in Toolkits, then try again.",
      items: [],
    },
    meetings: {
      status: "unavailable",
      notice:
        "Google Calendar is unavailable. Check your connection in Toolkits, then try again.",
      items: [],
    },
  };
  const deadline = Date.now() + 60_000;
  async function bounded<T>(work: () => Promise<T>): Promise<T> {
    const remaining = Math.min(15_000, deadline - Date.now());
    if (remaining <= 0) throw new Error("brief_deadline");
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        work(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("brief_deadline")),
            remaining,
          );
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  try {
    const context = await bounded(() => getComposioForUser(userId));
    const session = await bounded(() =>
      context.client.create(context.composioUserId, {}),
    );
    const toolkits = await bounded(() =>
      session.toolkits({ toolkits: ["gmail", "googlecalendar"] }),
    );
    function account(slug: string) {
      const connection = toolkits.items.find(
        (toolkit) => toolkit.slug === slug,
      )?.connection;
      return connection?.isActive ? connection.connectedAccount?.id : undefined;
    }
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
      if (!response.successful) throw new Error("brief_source_unavailable");
      return providerEnvelope(schema).parse(response.data);
    }

    async function mail(): Promise<void> {
      const id = account("gmail");
      if (!id) return;
      const [profile, listing] = await Promise.all([
        read("GMAIL_GET_PROFILE", id, { user_id: "me" }, gmailProfile),
        read(
          "GMAIL_FETCH_EMAILS",
          id,
          {
            user_id: "me",
            query:
              "in:inbox newer_than:7d -category:promotions -category:social",
            max_results: 10,
            ids_only: true,
            include_payload: false,
            include_spam_trash: false,
          },
          gmailListing,
        ),
      ]);
      const ids = [
        ...new Set(
          (listing.messages ?? [])
            .map((item) => item.id ?? item.messageId)
            .filter((value): value is string => !!value),
        ),
      ];
      const messages = [];
      let omitted = false;
      for (let offset = 0; offset < ids.length; offset += 4) {
        const batch = await Promise.allSettled(
          ids.slice(offset, offset + 4).map(async (messageId) => {
            const metadata = await read(
              "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID",
              id,
              { user_id: "me", message_id: messageId, format: "metadata" },
              gmailMetadata,
            );
            if ((metadata.id ?? metadata.messageId) !== messageId)
              throw new Error("brief_message_mismatch");
            const headers = metadata.payload.headers;
            const values = (name: string) =>
              headers
                .filter((header) => header.name.trim().toLowerCase() === name)
                .map((header) => header.value);
            const from = addresses(values("from").join(","));
            const to = addresses(values("to").join(","));
            if (from?.length !== 1 || !to)
              throw new Error("brief_invalid_address");
            return {
              id: messageId,
              from: from[0]!,
              to,
              subject: values("subject")[0]?.slice(0, 2000) ?? "",
              snippet: "",
              labelIds: metadata.labelIds,
              headers,
            };
          }),
        );
        for (const entry of batch) {
          if (entry.status === "fulfilled") messages.push(entry.value);
          else omitted = true;
        }
      }
      const selected = selectBriefMail({
        ownAddresses: [profile.emailAddress],
        messages,
        limit: 10,
      });
      result.mail = {
        status: omitted || listing.nextPageToken ? "partial" : "ready",
        notice: omitted
          ? "Some messages could not be read or had unsupported metadata. This is a partial review."
          : listing.nextPageToken
            ? "More mail matches this window. Only this bounded sample was checked."
            : null,
        items: selected.candidates.map(
          ({ id: messageId, from, subject, tainted }) => ({
            id: messageId,
            from,
            subject,
            tainted,
            url: `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(profile.emailAddress)}#all/${gmailId.parse(messageId)}`,
          }),
        ),
      };
    }

    async function meetings(): Promise<void> {
      const id = account("googlecalendar");
      if (!id) return;
      const listing = await read(
        "GOOGLECALENDAR_EVENTS_LIST",
        id,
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
            "items(id,status,summary,start,end,htmlLink,attendees(self,responseStatus)),nextPageToken",
        },
        calendarListing,
      );
      let omitted = false;
      const items: AssistantBrief["meetings"]["items"] = [];
      const seen = new Set<string>();
      for (const event of listing.items ?? []) {
        if (!event) {
          omitted = true;
          continue;
        }
        if (
          event.status === "cancelled" ||
          event.attendees?.some(
            (attendee) =>
              attendee.self && attendee.responseStatus === "declined",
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
        let url: string | null = null;
        if (event.htmlLink) {
          try {
            const parsed = new URL(event.htmlLink);
            if (
              parsed.protocol === "https:" &&
              parsed.hostname === "calendar.google.com" &&
              !parsed.username &&
              !parsed.password
            )
              url = parsed.href;
          } catch {
            url = null;
          }
        }
        seen.add(event.id);
        items.push({
          id: event.id,
          title: event.summary?.slice(0, 300) ?? "",
          start: allDay
            ? eventStart.format("YYYY-MM-DD")
            : eventStart.toISOString(),
          end: allDay ? eventEnd.format("YYYY-MM-DD") : eventEnd.toISOString(),
          allDay,
          url,
          tainted: true,
        });
      }
      result.meetings = {
        status: omitted || listing.nextPageToken ? "partial" : "ready",
        notice: omitted
          ? "Some events had unsupported metadata. This is a partial calendar view."
          : listing.nextPageToken
            ? "More events exist today. Only the first 25 were checked."
            : null,
        items,
      };
    }

    await Promise.allSettled([mail(), meetings()]);
  } catch {
    return result;
  }
  return result;
}
