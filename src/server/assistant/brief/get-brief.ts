import "server-only";
import { generateText } from "ai";
import moment from "moment-timezone";
import { z } from "zod";
import { resolveAgentModel } from "~/server/api/routers/trustclaw/agent/resolve-model";
import { getComposioForUser } from "~/server/clients/composio";
import { clean } from "../prep/mail-text";
import { createProviderBudget } from "../provider-budget";
import { addresses } from "./addresses";
import type { AssistantBrief } from "./brief.schema";
import { localDayWindow } from "./day-window";
import { selectBriefMail } from "./mail-candidates";
import { sortBriefMail, type MailSorter } from "./sort-mail";
import { getSortingConsent } from "./sorting-consent";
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

const MAIL_SAMPLE = 25;
const SORT_MAX_OUTPUT_TOKENS = 1000;
const verdictOrder = { needs_you: 0, not_sorted: 1, can_wait: 2 };

// Sorting is on only while the user's consent names the selected model. A
// model that cannot be resolved (a Claude preset without a key) leaves the
// brief on rules only and says so.
async function mailSorter(userId: string): Promise<{
  sorter: MailSorter | null;
  name: string | null;
  notice: string | null;
}> {
  let consent: Awaited<ReturnType<typeof getSortingConsent>>;
  try {
    consent = await getSortingConsent(userId);
  } catch {
    return { sorter: null, name: null, notice: null };
  }
  const name = consent.userName.trim() || null;
  if (!consent.active) return { sorter: null, name, notice: null };
  try {
    const model = await resolveAgentModel(
      consent.instanceId,
      consent.currentModel,
    );
    return {
      name,
      notice: null,
      sorter: {
        model: consent.currentModel,
        complete: async (prompt, signal) =>
          (
            await generateText({
              model,
              prompt,
              maxOutputTokens: SORT_MAX_OUTPUT_TOKENS,
              maxRetries: 0,
              abortSignal: signal,
            })
          ).text,
      },
    };
  } catch {
    return {
      sorter: null,
      name,
      notice: `${consent.currentModel} could not be used to sort mail, so only the rules were applied. Check its key in Settings.`,
    };
  }
}

export async function getAssistantBrief(
  userId: string,
): Promise<AssistantBrief> {
  const { now, timezone, start, end } = await localDayWindow(userId);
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
      sorting: {
        model: null,
        notice: null,
        byRules: 0,
        byModel: 0,
        failed: 0,
      },
    },
    meetings: {
      status: "unavailable",
      notice:
        "Google Calendar is unavailable. Check your connection in Toolkits, then try again.",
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
            max_results: MAIL_SAMPLE,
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
            const cc = values("cc").length
              ? addresses(values("cc").join(","))
              : [];
            if (from?.length !== 1 || !to || !cc)
              throw new Error("brief_invalid_address");
            return {
              id: messageId,
              from: from[0]!,
              sender: values("from")[0]?.trim().slice(0, 1000) ?? "",
              to,
              cc,
              subject: values("subject")[0]?.slice(0, 2000) ?? "",
              date: values("date")[0]?.trim().slice(0, 200) ?? "",
              snippet: clean(metadata.snippet ?? "", 2000),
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
        limit: MAIL_SAMPLE,
      });
      const { sorter, name, notice } = await mailSorter(userId);
      const sorted = await sortBriefMail(
        selected.candidates.map((candidate) => ({
          id: candidate.id,
          from: candidate.sender,
          to: candidate.to,
          cc: candidate.cc,
          subject: candidate.subject,
          date: candidate.date,
          headers: candidate.headers,
          labels: candidate.labelIds,
          body: candidate.snippet,
        })),
        {
          name: name ?? profile.emailAddress,
          addresses: [profile.emailAddress],
        },
        sorter,
        { now: now.toDate(), perCallMs: 20_000, totalMs: 40_000 },
      );
      result.mail = {
        status: omitted || listing.nextPageToken ? "partial" : "ready",
        notice: omitted
          ? "Some messages could not be read or had unsupported metadata. This is a partial review."
          : listing.nextPageToken
            ? "More mail matches this window. Only this bounded sample was checked."
            : null,
        items: selected.candidates
          .map(({ id: messageId, from, subject, tainted }, index) => ({
            id: messageId,
            from,
            subject,
            ...sorted.results[index]!,
            tainted,
            url: `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(profile.emailAddress)}#all/${gmailId.parse(messageId)}`,
          }))
          .sort(
            (left, right) =>
              verdictOrder[left.verdict] - verdictOrder[right.verdict],
          ),
        sorting: {
          model: sorter?.model ?? null,
          notice:
            notice ??
            (sorted.failed
              ? `${sorted.failed} of ${selected.candidates.length} messages could not be sorted. They are listed under needs you.`
              : null),
          byRules: sorted.byRules,
          byModel: sorted.byModel,
          failed: sorted.failed,
        },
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
