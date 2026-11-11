import { z } from "zod";
import { gmailId } from "~/server/clients/composio-provider.schema";
import { SourceReadError } from "../composio-reader";
import {
  formatPeople,
  parseAddressList,
  peopleTag,
} from "~/server/knowledge/people";
import { boundText } from "../ids";
import { backfillSinceMs, type SourceExclusions } from "../sources.schema";
import type { SourceAdapter, SourceItem, SourcePage } from "./types";

const PAGE_SIZE = 25;
// A pass re-reads this much before its own start so late-arriving mail with
// an earlier date isn't missed.
const OVERLAP_SECONDS = 60 * 60;

export const gmailReadSlugs = [
  "GMAIL_GET_PROFILE",
  "GMAIL_FETCH_EMAILS",
  "GMAIL_LIST_HISTORY",
] as const;

const numeric = z.union([z.string().max(64), z.number()]);

const message = z.object({
  messageId: gmailId.optional(),
  id: gmailId.optional(),
  threadId: z.string().max(64).nullish(),
  subject: z.string().max(4000).nullish(),
  sender: z.string().max(4000).nullish(),
  to: z.string().max(16_000).nullish(),
  messageText: z.string().max(2_000_000).nullish(),
  messageTimestamp: z.string().max(64).nullish(),
  internalDate: numeric.nullish(),
  labelIds: z.array(z.string().max(100)).max(100).nullish(),
  snippet: z.string().max(100_000).nullish(),
  preview: z
    .object({
      subject: z.string().max(4000).nullish(),
      body: z.string().max(100_000).nullish(),
    })
    .nullish(),
});

const listing = z.object({
  messages: z.array(message.nullable().catch(null)).max(500).nullish(),
  nextPageToken: z.string().max(4000).nullish(),
});

const profile = z.object({
  emailAddress: z.string().trim().email(),
  historyId: numeric.nullish(),
});

const history = z.object({
  history: z
    .array(
      z
        .object({
          id: numeric,
          messagesDeleted: z
            .array(z.object({ message: z.object({ id: gmailId }) }))
            .max(1000)
            .nullish(),
          labelsAdded: z
            .array(
              z.object({
                message: z.object({ id: gmailId }),
                labelIds: z.array(z.string().max(100)).max(100).nullish(),
              }),
            )
            .max(1000)
            .nullish(),
        })
        .nullable()
        .catch(null),
    )
    .max(500)
    .nullish(),
  historyId: numeric.nullish(),
  nextPageToken: z.string().max(4000).nullish(),
});

export const gmailCheckpoint = z.object({
  v: z.literal(1),
  // Epoch seconds the next pass starts from (null = backfill window).
  since: z.number().int().nullable(),
  pass: z
    .object({
      since: z.number().int(),
      startedAt: z.number().int(),
      pageToken: z.string().max(4000).nullable(),
    })
    .nullable(),
  historyId: z.string().max(64).nullable(),
});
export type GmailCheckpoint = z.infer<typeof gmailCheckpoint>;

const initialCheckpoint: GmailCheckpoint = {
  v: 1,
  since: null,
  pass: null,
  historyId: null,
};

function quoteTerm(value: string): string | null {
  const cleaned = value.replace(/["\s]+/g, " ").trim();
  if (!cleaned || cleaned.length > 100) return null;
  return cleaned.includes(" ") ? `"${cleaned}"` : cleaned;
}

export function buildGmailQuery(
  sinceEpochSeconds: number,
  exclusions: SourceExclusions,
): string {
  // All time has no date bound: Gmail matches nothing for `after:0`.
  const since = Math.floor(sinceEpochSeconds);
  const terms = [
    ...(since > 0 ? [`after:${since}`] : []),
    "-in:spam",
    "-in:trash",
    "-in:drafts",
  ];
  for (const label of exclusions.labels) {
    const term = quoteTerm(label);
    if (term) terms.push(`-label:${term}`);
  }
  for (const sender of exclusions.senders) {
    const term = quoteTerm(sender);
    if (term) terms.push(`-from:${term}`);
  }
  return terms.join(" ");
}

function parseTimestamp(value: z.infer<typeof message>): {
  date: Date | null;
  marker: string;
} {
  if (value.messageTimestamp) {
    const date = new Date(value.messageTimestamp);
    if (!Number.isNaN(date.getTime()))
      return { date, marker: date.toISOString() };
  }
  if (value.internalDate !== null && value.internalDate !== undefined) {
    const millis = Number(value.internalDate);
    if (Number.isFinite(millis) && millis > 0) {
      const date = new Date(millis);
      return { date, marker: date.toISOString() };
    }
  }
  return { date: null, marker: "" };
}

export function normalizeGmailMessage(
  value: z.infer<typeof message>,
): SourceItem | null {
  const id = value.messageId ?? value.id;
  if (!id) return null;
  const { date, marker } = parseTimestamp(value);
  const labels = [...new Set(value.labelIds ?? [])].sort();
  const subject = (value.subject ?? value.preview?.subject ?? "").trim();
  const body = (
    value.messageText ??
    value.preview?.body ??
    value.snippet ??
    ""
  ).trim();
  // People anchors (src/server/knowledge/people.ts): the same person reads
  // the same way here as in a calendar invite or a chat turn.
  const fromPeople = parseAddressList(value.sender);
  const toPeople = parseAddressList(value.to);
  const from =
    fromPeople.length > 0
      ? formatPeople(fromPeople)
      : (value.sender ?? "").trim();
  const to =
    toPeople.length > 0 ? formatPeople(toPeople) : (value.to ?? "").trim();
  const header = [
    from ? `From: ${from}` : null,
    to ? `To: ${to}` : null,
    marker ? `Date: ${marker}` : null,
    `Subject: ${subject || "(no subject)"}`,
  ]
    .filter((line): line is string => line !== null)
    .join("\n");
  return {
    externalId: id,
    version: `${marker}|${labels.join(",")}`,
    title: subject || "(no subject)",
    text: boundText(`${header}\n\n${body}`),
    url: `https://mail.google.com/mail/u/0/#all/${id}`,
    occurredAt: date,
    metadata: {
      from: from.slice(0, 200),
      labels: labels.join(",").slice(0, 200),
      ...(value.threadId ? { thread: value.threadId.slice(0, 64) } : {}),
      ...peopleTag([...fromPeople, ...toPeople].map((p) => p.email)),
    },
  };
}

function historyDeletions(value: z.infer<typeof history>): {
  deleted: string[];
  lastId: string | null;
} {
  const deleted = new Set<string>();
  let lastId: string | null = null;
  for (const record of value.history ?? []) {
    if (!record) continue;
    lastId = String(record.id);
    for (const entry of record.messagesDeleted ?? [])
      deleted.add(entry.message.id);
    for (const entry of record.labelsAdded ?? []) {
      const labels = entry.labelIds ?? [];
      if (labels.includes("TRASH") || labels.includes("SPAM"))
        deleted.add(entry.message.id);
    }
  }
  return { deleted: [...deleted], lastId };
}

export const gmailAdapter: SourceAdapter = {
  kind: "gmail_mail",
  toolkitSlug: "gmail",
  readSlugs: gmailReadSlugs,
  async fetchPage(input): Promise<SourcePage> {
    const parsed = gmailCheckpoint.safeParse(input.checkpoint);
    let checkpoint: GmailCheckpoint = parsed.success
      ? parsed.data
      : initialCheckpoint;
    const notices: string[] = [];
    const deletedExternalIds: string[] = [];

    if (!checkpoint.pass) {
      if (checkpoint.historyId) {
        try {
          const feed = await input.reader.execute(
            "GMAIL_LIST_HISTORY",
            {
              user_id: "me",
              start_history_id: checkpoint.historyId,
              history_types: ["messageDeleted", "labelAdded"],
              max_results: 200,
            },
            history,
          );
          const { deleted, lastId } = historyDeletions(feed);
          deletedExternalIds.push(...deleted);
          const nextId = feed.nextPageToken
            ? lastId
            : feed.historyId !== null && feed.historyId !== undefined
              ? String(feed.historyId)
              : lastId;
          checkpoint = {
            ...checkpoint,
            historyId: nextId ?? checkpoint.historyId,
          };
        } catch (error) {
          // Gmail answers 404/400 when the history id is too old; a fresh id
          // is taken from the profile at the end of this pass. Deletions in
          // between are not recoverable and are reported, not hidden.
          if (error instanceof SourceReadError && error.code === "rejected") {
            notices.push(
              "Gmail's deletion history was reset; removals before this sync may still be indexed.",
            );
            checkpoint = { ...checkpoint, historyId: null };
          } else {
            throw error;
          }
        }
      }
      const since =
        checkpoint.since ??
        Math.floor(
          backfillSinceMs(input.now.getTime(), input.backfillDays) / 1000,
        );
      checkpoint = {
        ...checkpoint,
        pass: { since, startedAt: input.now.getTime(), pageToken: null },
      };
    }

    const pass = checkpoint.pass!;
    const page = await input.reader.execute(
      "GMAIL_FETCH_EMAILS",
      {
        user_id: "me",
        query: buildGmailQuery(pass.since, input.exclusions),
        max_results: PAGE_SIZE,
        verbose: true,
        include_spam_trash: false,
        ...(pass.pageToken ? { page_token: pass.pageToken } : {}),
      },
      listing,
    );
    const items: SourceItem[] = [];
    let skipped = 0;
    for (const raw of page.messages ?? []) {
      const item = raw ? normalizeGmailMessage(raw) : null;
      if (item) items.push(item);
      else skipped += 1;
    }
    if (skipped > 0)
      notices.push(
        `${skipped} message(s) had an unsupported shape and were skipped.`,
      );

    if (page.nextPageToken) {
      return {
        items,
        deletedExternalIds,
        checkpoint: {
          ...checkpoint,
          pass: { ...pass, pageToken: page.nextPageToken },
        },
        hasMore: true,
        passCompleted: false,
        notices,
      };
    }

    let historyId = checkpoint.historyId;
    if (!historyId) {
      const me = await input.reader.execute(
        "GMAIL_GET_PROFILE",
        { user_id: "me" },
        profile,
      );
      historyId =
        me.historyId !== null && me.historyId !== undefined
          ? String(me.historyId)
          : null;
    }
    return {
      items,
      deletedExternalIds,
      checkpoint: {
        v: 1,
        since: Math.floor(pass.startedAt / 1000) - OVERLAP_SECONDS,
        pass: null,
        historyId,
      },
      hasMore: false,
      passCompleted: true,
      notices,
    };
  },
};
