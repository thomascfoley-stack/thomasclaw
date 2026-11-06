import moment from "moment-timezone";
import { z } from "zod";
import { SourceReadError, type SourceReader } from "../composio-reader";
import {
  formatPerson,
  normalizeEmail,
  peopleTag,
} from "~/server/knowledge/people";
import { boundText } from "../ids";
import { backfillSinceMs } from "../sources.schema";
import type {
  FetchPageInput,
  SourceAdapter,
  SourceItem,
  SourcePage,
} from "./types";

// One document per thread root (a message without replies is a thread of
// one): the root, then every reply in order. A reply arriving later changes
// the root's version, so the whole thread is re-ingested in place.
const PAGE_SIZE = 50;
const THREAD_LIMIT = 200;
const CHANNEL_LIST_LIMIT = 1000;
const CHANNEL_LIST_PAGES = 3;
// "All conversations" lists every channel, DM and group DM the connection
// can see, up to this many.
const ALL_CONVERSATIONS_PAGES = 5;
const MAX_PASS_CHANNELS = 5000;
const USER_LOOKUPS_PER_PAGE = 40;
// Threads read per page from the queue, so progress is saved often when
// Slack allows only a call or two a minute.
const THREADS_PER_PAGE = 10;
const MAX_QUEUED_THREADS = 1000;
// A pass re-reads this much before its own start so edits and replies on
// recent threads are picked up.
const OVERLAP_SECONDS = 24 * 60 * 60;

export const slackReadSlugs = [
  "SLACK_LIST_ALL_CHANNELS",
  "SLACK_FETCH_CONVERSATION_HISTORY",
  "SLACK_FETCH_MESSAGE_THREAD_FROM_A_CONVERSATION",
  "SLACK_FIND_USERS",
] as const;

// Only the channel listing: used by the enable dialog's picker.
export const slackChannelListSlugs = ["SLACK_LIST_ALL_CHANNELS"] as const;

const SKIPPED_SUBTYPES = new Set([
  "channel_join",
  "channel_leave",
  "channel_topic",
  "channel_purpose",
  "channel_name",
  "channel_archive",
  "channel_unarchive",
  "group_join",
  "group_leave",
  "pinned_item",
  "unpinned_item",
  "bot_add",
  "bot_remove",
  "tombstone",
]);

const slackTs = z.string().regex(/^\d{1,12}(\.\d{1,6})?$/);
const slackUserId = z.string().regex(/^[UW][A-Z0-9]{1,20}$/);

const message = z.object({
  ts: slackTs,
  user: z.string().max(40).nullish(),
  username: z.string().max(200).nullish(),
  bot_id: z.string().max(40).nullish(),
  text: z.string().max(200_000).nullish(),
  subtype: z.string().max(64).nullish(),
  thread_ts: slackTs.nullish(),
  reply_count: z.number().int().nonnegative().nullish(),
  latest_reply: slackTs.nullish(),
  edited: z.object({ ts: slackTs.nullish() }).nullish(),
  files: z
    .array(z.object({ name: z.string().max(500).nullish() }))
    .max(100)
    .nullish(),
});
type SlackMessage = z.infer<typeof message>;

const history = z.object({
  messages: z.array(message.nullable().catch(null)).max(1000).nullish(),
  has_more: z.boolean().nullish(),
  response_metadata: z
    .object({ next_cursor: z.string().max(4000).nullish() })
    .nullish(),
});

export const channelList = z.object({
  channels: z
    .array(
      z
        .object({
          id: z.string().min(1).max(64),
          name: z.string().max(200).nullish(),
          is_private: z.boolean().nullish(),
          is_archived: z.boolean().nullish(),
          is_member: z.boolean().nullish(),
          num_members: z.number().int().nullish(),
          // Direct messages: the other person's user id.
          is_im: z.boolean().nullish(),
          is_mpim: z.boolean().nullish(),
          user: z.string().max(40).nullish(),
        })
        .nullable()
        .catch(null),
    )
    .max(2000)
    .nullish(),
  response_metadata: z
    .object({ next_cursor: z.string().max(4000).nullish() })
    .nullish(),
});

const user = z.object({
  id: z.string().max(40),
  name: z.string().max(200).nullish(),
  real_name: z.string().max(300).nullish(),
  deleted: z.boolean().nullish(),
  is_bot: z.boolean().nullish(),
  profile: z
    .object({
      email: z.string().max(320).nullish(),
      real_name: z.string().max(300).nullish(),
      display_name: z.string().max(300).nullish(),
    })
    .nullish(),
});

// Composio's user search answers with one of several envelopes; take any
// list of user objects it offers, or a single `user`.
const userLookup = z
  .custom<object>((value) => typeof value === "object" && value !== null)
  .transform((value) => {
    const record = value as Record<string, unknown>;
    if (Array.isArray(record.users)) return { users: record.users };
    if (Array.isArray(record.members)) return { users: record.members };
    if (Array.isArray(record.results)) return { users: record.results };
    if (typeof record.user === "object" && record.user !== null)
      return { users: [record.user] };
    return { users: [] };
  })
  .pipe(z.object({ users: z.array(user.nullable().catch(null)).max(50) }));

export const slackCheckpoint = z.object({
  v: z.literal(1),
  // Epoch seconds the next pass starts from (null = backfill window).
  since: z.number().int().nullable(),
  pass: z
    .object({
      since: z.number().int(),
      startedAt: z.number().int(),
      channels: z.array(z.string().max(64)).max(MAX_PASS_CHANNELS),
      names: z.record(z.string().max(64), z.string().max(200)),
      // Direct-message channel id -> the other person's user id, so the
      // document can say who the conversation was with.
      dms: z.record(z.string().max(64), z.string().max(40)).default({}),
      // Thread roots (ids only) whose replies are still to be read, in the
      // channel they came from. Read before the next history page, one call
      // each, so a rate limit loses at most one thread's call, never a page.
      threads: z
        .object({
          channel: z.string().max(64),
          ts: z.array(slackTs).max(MAX_QUEUED_THREADS),
        })
        .nullable()
        .default(null),
      index: z.number().int().nonnegative(),
      cursor: z.string().max(4000).nullable(),
    })
    .nullable(),
});
export type SlackCheckpoint = z.infer<typeof slackCheckpoint>;
type UserLookup = z.infer<typeof userLookup>;
type ChannelList = z.infer<typeof channelList>;

// Slack's cursors are empty strings when there is no next page.
export function nextCursor(value: string | null | undefined): string | null {
  if (value === null || value === undefined || value.length === 0) return null;
  return value;
}

const initialCheckpoint: SlackCheckpoint = { v: 1, since: null, pass: null };

// Slack's per-method limits (about 50 calls a minute for history and
// replies) are shared by everything using the same app in the workspace.
// Calls are spaced out, and a limit is waited out briefly before the run
// gives up; the runner then resumes the same page a minute later, so a
// limited channel is never skipped. Tests turn the waits off.
export const slackPacing = {
  minGapMs: 1_200,
  rateLimitWaitsMs: [20_000, 45_000] as readonly number[],
};

const pacedReaders = new WeakMap<SourceReader, SourceReader>();
const lastCallAt = new WeakMap<SourceReader, number>();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// One paced reader per sync (keyed by the sync's reader), so the author
// cache and the spacing carry across its pages.
export function pacedSlackReader(reader: SourceReader): SourceReader {
  const existing = pacedReaders.get(reader);
  if (existing) return existing;
  const paced: SourceReader = {
    accountId: reader.accountId,
    async execute(slug, args, schema) {
      let limited = false;
      for (let attempt = 0; ; attempt += 1) {
        const wait =
          (lastCallAt.get(reader) ?? 0) + slackPacing.minGapMs - Date.now();
        if (wait > 0) await sleep(wait);
        lastCallAt.set(reader, Date.now());
        try {
          return await reader.execute(slug, args, schema);
        } catch (error) {
          const backoff = slackPacing.rateLimitWaitsMs[attempt];
          if (
            error instanceof SourceReadError &&
            error.code === "rate_limited"
          ) {
            limited = true;
            if (backoff !== undefined) {
              await sleep(backoff);
              continue;
            }
          }
          // Running out of time while waiting out a limit is still the
          // limit: the runner then resumes after a delay instead of
          // leaving the import to the next daily sweep.
          if (
            limited &&
            error instanceof SourceReadError &&
            error.code === "deadline"
          )
            throw new SourceReadError(
              "Slack kept rate-limiting until the run's time ran out",
              "rate_limited",
            );
          throw error;
        }
      }
    },
  };
  pacedReaders.set(reader, paced);
  return paced;
}

export interface SlackAuthor {
  name: string | null;
  email: string | null;
}

// Authors resolved during one sync, shared by every page of it. Keyed by the
// reader so nothing outlives the sync.
const authorCaches = new WeakMap<SourceReader, Map<string, SlackAuthor>>();

function authorCache(reader: SourceReader): Map<string, SlackAuthor> {
  let cache = authorCaches.get(reader);
  if (!cache) {
    cache = new Map();
    authorCaches.set(reader, cache);
  }
  return cache;
}

export function authorFromUser(value: z.infer<typeof user>): SlackAuthor {
  const name =
    (value.profile?.real_name ?? "").trim() ||
    (value.real_name ?? "").trim() ||
    (value.profile?.display_name ?? "").trim() ||
    (value.name ?? "").trim() ||
    null;
  const email = value.profile?.email
    ? normalizeEmail(value.profile.email)
    : null;
  return { name, email };
}

async function resolveAuthors(
  reader: SourceReader,
  userIds: Iterable<string>,
  notices: string[],
): Promise<Map<string, SlackAuthor>> {
  const cache = authorCache(reader);
  let lookups = 0;
  for (const id of userIds) {
    if (cache.has(id)) continue;
    if (!slackUserId.safeParse(id).success) {
      cache.set(id, { name: null, email: null });
      continue;
    }
    if (lookups >= USER_LOOKUPS_PER_PAGE) break;
    lookups += 1;
    try {
      const found = await reader.execute<UserLookup>(
        "SLACK_FIND_USERS",
        { search_query: id, limit: 1, include_bots: true },
        userLookup,
      );
      const match =
        found.users.find((u) => u?.id === id) ?? found.users[0] ?? null;
      cache.set(
        id,
        match ? authorFromUser(match) : { name: null, email: null },
      );
    } catch (error) {
      // An unknown or hidden user is not a failed page; time and transport
      // errors still stop the sync.
      if (error instanceof SourceReadError && error.code === "rejected") {
        cache.set(id, { name: null, email: null });
        continue;
      }
      // A rate limit leaves the rest as ids rather than losing the page.
      if (error instanceof SourceReadError && error.code === "rate_limited") {
        notices.push(
          "Slack rate-limited author lookups; some authors were left as user ids.",
        );
        break;
      }
      throw error;
    }
  }
  if (lookups >= USER_LOOKUPS_PER_PAGE)
    notices.push(
      "Some Slack authors were left as user ids this page; they resolve on a later sync.",
    );
  return cache;
}

export function describeAuthor(
  id: string | null | undefined,
  message: SlackMessage,
  authors: ReadonlyMap<string, SlackAuthor>,
): { label: string; email: string | null } {
  const resolved = id ? authors.get(id) : undefined;
  if (resolved?.email)
    return {
      label: formatPerson({ name: resolved.name, email: resolved.email }),
      email: resolved.email,
    };
  if (resolved?.name) return { label: resolved.name, email: null };
  if (message.username) return { label: message.username.trim(), email: null };
  if (message.bot_id) return { label: `bot ${message.bot_id}`, email: null };
  return { label: id ? `<@${id}>` : "unknown", email: null };
}

const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
};

// Slack's mrkdwn references: <@U1> -> @Name, <#C1|name> -> #name,
// <url|label> -> label (url), <url> -> url.
export function renderSlackText(
  text: string,
  authors: ReadonlyMap<string, SlackAuthor>,
  channelNames: Readonly<Record<string, string>>,
): string {
  return text
    .replace(/<@([UW][A-Z0-9]+)(?:\|[^>]*)?>/g, (_m, id: string) => {
      const label = authors.get(id)?.name ?? authors.get(id)?.email;
      return label ? `@${label}` : `<@${id}>`;
    })
    .replace(
      /<#([CG][A-Z0-9]+)(?:\|([^>]*))?>/g,
      (_m, id: string, name?: string) => {
        const label =
          name !== undefined && name.length > 0 ? name : channelNames[id];
        return label ? `#${label}` : `<#${id}>`;
      },
    )
    .replace(/<!([a-z]+)(?:\|([^>]*))?>/g, (_m, kw: string, label?: string) =>
      label ? `@${label}` : `@${kw}`,
    )
    .replace(/<((?:https?|mailto):[^|>]+)\|([^>]*)>/g, "$2 ($1)")
    .replace(/<((?:https?|mailto):[^>]+)>/g, "$1")
    .replace(/&(amp|lt|gt);/g, (m) => ENTITIES[m] ?? m)
    .trim();
}

function tsToDate(ts: string): Date {
  return new Date(Math.round(Number(ts) * 1000));
}

function formatTs(ts: string, timezone: string): string {
  return moment(tsToDate(ts)).tz(timezone).format("YYYY-MM-DD HH:mm z");
}

function isSystemMessage(value: SlackMessage): boolean {
  return value.subtype ? SKIPPED_SUBTYPES.has(value.subtype) : false;
}

export function normalizeSlackThread(params: {
  channelId: string;
  channelName: string;
  root: SlackMessage;
  replies: readonly SlackMessage[];
  repliesTruncated: boolean;
  authors: ReadonlyMap<string, SlackAuthor>;
  channelNames: Readonly<Record<string, string>>;
  timezone: string;
  // Set for direct and group messages ("DM with Ada <ada@x.com>").
  channelLabel?: string;
}): SourceItem {
  const { root, channelId } = params;
  const rootAuthor = describeAuthor(root.user, root, params.authors);
  const emails: string[] = [];
  if (rootAuthor.email) emails.push(rootAuthor.email);
  const channelLabel =
    params.channelLabel ??
    (params.channelName ? `#${params.channelName}` : `#${channelId}`);
  const rootText = renderSlackText(
    root.text ?? "",
    params.authors,
    params.channelNames,
  );
  const files = (root.files ?? [])
    .map((file) => (file.name ?? "").trim())
    .filter((name) => name.length > 0);
  const lines = [
    `Channel: ${channelLabel}`,
    `Date: ${formatTs(root.ts, params.timezone)}`,
    `Author: ${rootAuthor.label}`,
    files.length > 0 ? `Files: ${files.join(", ")}` : null,
    "",
    rootText || "(no text)",
  ].filter((line): line is string => line !== null);
  const replies = params.replies.filter(
    (reply) => reply.ts !== root.ts && !isSystemMessage(reply),
  );
  if (replies.length > 0) {
    lines.push("", `Replies (${replies.length}):`);
    for (const reply of replies) {
      const author = describeAuthor(reply.user, reply, params.authors);
      if (author.email) emails.push(author.email);
      lines.push(
        `- ${formatTs(reply.ts, params.timezone)} ${author.label}: ${
          renderSlackText(
            reply.text ?? "",
            params.authors,
            params.channelNames,
          ) || "(no text)"
        }`,
      );
    }
    if (params.repliesTruncated) lines.push("- … more replies not shown");
  }
  const firstLine = rootText.split("\n")[0]?.trim() ?? "";
  const title = `${channelLabel}: ${firstLine || "(no text)"}`.slice(0, 200);
  const day = moment(tsToDate(root.ts))
    .tz(params.timezone)
    .format("YYYY-MM-DD");
  const latest = replies.at(-1)?.ts ?? root.latest_reply ?? "";
  return {
    externalId: `${channelId}:${root.ts}`,
    version: `${root.edited?.ts ?? root.ts}|${replies.length}|${latest}`,
    title,
    text: boundText(lines.join("\n")),
    url: `https://slack.com/archives/${channelId}/p${root.ts.replace(".", "")}`,
    occurredAt: tsToDate(root.ts),
    metadata: {
      channel: channelLabel.slice(0, 200),
      day,
      thread: root.ts,
      ...peopleTag(emails),
    },
  };
}

async function loadChannelNames(
  reader: SourceReader,
  wanted: ReadonlySet<string>,
): Promise<Record<string, string>> {
  const names: Record<string, string> = {};
  let cursor: string | null = null;
  for (let page = 0; page < CHANNEL_LIST_PAGES; page += 1) {
    const listing = await reader.execute<ChannelList>(
      "SLACK_LIST_ALL_CHANNELS",
      {
        types: "public_channel,private_channel",
        exclude_archived: false,
        limit: CHANNEL_LIST_LIMIT,
        ...(cursor ? { cursor } : {}),
      },
      channelList,
    );
    for (const channel of listing.channels ?? []) {
      if (channel && wanted.has(channel.id) && channel.name)
        names[channel.id] = channel.name;
    }
    cursor = nextCursor(listing.response_metadata?.next_cursor);
    if (!cursor || Object.keys(names).length === wanted.size) break;
  }
  return names;
}

const GROUP_DM_PREFIX = "Group DM";

// Slack names a group DM "mpdm-ada--grace--linus-1".
export function groupDmLabel(name: string): string {
  const members = name
    .replace(/^mpdm-/, "")
    .replace(/-\d+$/, "")
    .split("--")
    .filter((member) => member.length > 0);
  return members.length > 0
    ? `${GROUP_DM_PREFIX}: ${members.join(", ")}`
    : `${GROUP_DM_PREFIX} ${name}`;
}

// Every conversation the connection can see: public and private channels
// (archived included), group DMs and DMs. Channels the user can't read are
// skipped per page with a notice, never fatal.
export async function listAllConversations(
  reader: SourceReader,
  notices: string[],
): Promise<{
  channels: string[];
  names: Record<string, string>;
  dms: Record<string, string>;
}> {
  const channels: string[] = [];
  const names: Record<string, string> = {};
  const dms: Record<string, string> = {};
  let cursor: string | null = null;
  for (let page = 0; page < ALL_CONVERSATIONS_PAGES; page += 1) {
    const listing = await reader.execute<ChannelList>(
      "SLACK_LIST_ALL_CHANNELS",
      {
        types: "public_channel,private_channel,mpim,im",
        exclude_archived: false,
        limit: CHANNEL_LIST_LIMIT,
        ...(cursor ? { cursor } : {}),
      },
      channelList,
    );
    for (const channel of listing.channels ?? []) {
      if (!channel || names[channel.id] !== undefined) continue;
      if (dms[channel.id] !== undefined) continue;
      if (channels.length >= MAX_PASS_CHANNELS) break;
      channels.push(channel.id);
      if (channel.is_im && channel.user) {
        dms[channel.id] = channel.user;
      } else if (channel.name) {
        names[channel.id] = channel.is_mpim
          ? groupDmLabel(channel.name)
          : channel.name;
      }
    }
    cursor = nextCursor(listing.response_metadata?.next_cursor);
    if (!cursor || channels.length >= MAX_PASS_CHANNELS) break;
  }
  if (cursor)
    notices.push(
      `The workspace lists more than ${channels.length} conversations; the rest are read on a later pass.`,
    );
  return { channels, names, dms };
}

function completedPage(
  checkpoint: SlackCheckpoint,
  items: SourceItem[],
  notices: string[],
): SourcePage {
  const startedAt = checkpoint.pass?.startedAt ?? Date.now();
  return {
    items,
    deletedExternalIds: [],
    checkpoint: {
      v: 1,
      since: Math.floor(startedAt / 1000) - OVERLAP_SECONDS,
      pass: null,
    },
    hasMore: false,
    passCompleted: true,
    notices,
  };
}

type SlackPass = NonNullable<SlackCheckpoint["pass"]>;
type ThreadRead = {
  root: SlackMessage;
  replies: SlackMessage[];
  truncated: boolean;
};

// Authors resolved, then one document per thread, labelled by channel or,
// for a DM, by the other person.
async function threadItems(
  input: FetchPageInput,
  pass: SlackPass,
  channelId: string,
  threads: readonly ThreadRead[],
  notices: string[],
): Promise<SourceItem[]> {
  if (threads.length === 0) return [];
  const channelName = pass.names[channelId] ?? "";
  const dmPartner = pass.dms[channelId];
  const userIds = new Set<string>(dmPartner ? [dmPartner] : []);
  for (const thread of threads) {
    if (thread.root.user) userIds.add(thread.root.user);
    for (const reply of thread.replies) if (reply.user) userIds.add(reply.user);
    for (const text of [
      thread.root.text ?? "",
      ...thread.replies.map((r) => r.text ?? ""),
    ])
      for (const mention of text.matchAll(/<@([UW][A-Z0-9]+)/g))
        userIds.add(mention[1]!);
  }
  const authors = await resolveAuthors(input.reader, userIds, notices);
  const channelLabel = dmPartner
    ? `DM with ${describeAuthor(dmPartner, { ts: "0" }, authors).label}`
    : channelName.startsWith(GROUP_DM_PREFIX)
      ? channelName
      : undefined;
  return threads.map((thread) =>
    normalizeSlackThread({
      channelId,
      channelName,
      root: thread.root,
      replies: thread.replies,
      repliesTruncated: thread.truncated,
      authors,
      channelNames: pass.names,
      timezone: input.timezone,
      ...(channelLabel ? { channelLabel } : {}),
    }),
  );
}

// Replies for queued thread roots, one call each. conversations.replies
// returns the root first, so nothing but its id was kept. A rate limit or
// the deadline after at least one thread returns what was read; before the
// first, it ends the run and the runner resumes later.
async function readQueuedThreads(
  input: FetchPageInput,
  checkpoint: SlackCheckpoint,
  pass: SlackPass,
  notices: string[],
): Promise<SourcePage> {
  const queue = pass.threads!;
  const remaining = [...queue.ts];
  const done: ThreadRead[] = [];
  while (remaining.length > 0 && done.length < THREADS_PER_PAGE) {
    const rootTs = remaining[0]!;
    let thread: z.infer<typeof history>;
    try {
      thread = await input.reader.execute(
        "SLACK_FETCH_MESSAGE_THREAD_FROM_A_CONVERSATION",
        { channel: queue.channel, ts: rootTs, limit: THREAD_LIMIT },
        history,
      );
    } catch (error) {
      if (
        error instanceof SourceReadError &&
        (error.code === "rate_limited" || error.code === "deadline") &&
        done.length > 0
      )
        break;
      if (error instanceof SourceReadError && error.code === "rejected") {
        const name = pass.names[queue.channel];
        notices.push(
          `A thread in ${name ? `#${name}` : queue.channel} could not be read (${error.message}); skipped.`,
        );
        remaining.shift();
        continue;
      }
      throw error;
    }
    remaining.shift();
    const messages = (thread.messages ?? []).filter(
      (message): message is SlackMessage => message !== null,
    );
    const root = messages.find((m) => m.ts === rootTs) ?? messages[0];
    if (!root) continue;
    done.push({
      root,
      replies: messages,
      truncated: Boolean(thread.response_metadata?.next_cursor),
    });
  }

  const items = await threadItems(input, pass, queue.channel, done, notices);
  const nextPass: SlackPass = {
    ...pass,
    threads:
      remaining.length > 0 ? { channel: queue.channel, ts: remaining } : null,
  };
  if (
    nextPass.threads === null &&
    nextPass.cursor === null &&
    nextPass.index >= pass.channels.length
  )
    return completedPage(checkpoint, items, notices);
  return {
    items,
    deletedExternalIds: [],
    checkpoint: { ...checkpoint, pass: nextPass },
    hasMore: true,
    passCompleted: false,
    notices,
  };
}

export const slackAdapter: SourceAdapter = {
  kind: "slack_channel_history",
  toolkitSlug: "slack",
  readSlugs: slackReadSlugs,
  async fetchPage(rawInput): Promise<SourcePage> {
    const input = { ...rawInput, reader: pacedSlackReader(rawInput.reader) };
    const parsed = slackCheckpoint.safeParse(input.checkpoint);
    let checkpoint: SlackCheckpoint = parsed.success
      ? parsed.data
      : initialCheckpoint;
    const notices: string[] = [];

    if (!checkpoint.pass && input.exclusions.allConversations) {
      const listed = await listAllConversations(input.reader, notices);
      const since =
        checkpoint.since ??
        Math.floor(
          backfillSinceMs(input.now.getTime(), input.backfillDays) / 1000,
        );
      checkpoint = {
        ...checkpoint,
        pass: {
          since,
          startedAt: input.now.getTime(),
          channels: listed.channels,
          names: listed.names,
          dms: listed.dms,
          threads: null,
          index: 0,
          cursor: null,
        },
      };
    }

    if (!checkpoint.pass) {
      const channels = [...new Set(input.exclusions.channels)];
      if (channels.length === 0) {
        return {
          ...completedPage(
            { ...checkpoint, pass: null },
            [],
            [
              "No Slack channels are selected for this source; nothing was read.",
            ],
          ),
          checkpoint: { v: 1, since: checkpoint.since, pass: null },
        };
      }
      const names = await loadChannelNames(input.reader, new Set(channels));
      const since =
        checkpoint.since ??
        Math.floor(
          backfillSinceMs(input.now.getTime(), input.backfillDays) / 1000,
        );
      checkpoint = {
        ...checkpoint,
        pass: {
          since,
          startedAt: input.now.getTime(),
          channels,
          names,
          dms: {},
          threads: null,
          index: 0,
          cursor: null,
        },
      };
    }

    const pass = checkpoint.pass!;
    if (pass.threads && pass.threads.ts.length > 0)
      return readQueuedThreads(input, checkpoint, pass, notices);
    if (pass.index >= pass.channels.length)
      return completedPage(checkpoint, [], notices);
    const channelId = pass.channels[pass.index]!;
    const channelName = pass.names[channelId] ?? "";

    let page: z.infer<typeof history>;
    try {
      page = await input.reader.execute(
        "SLACK_FETCH_CONVERSATION_HISTORY",
        {
          channel: channelId,
          // All time has no lower bound: Slack rejects `oldest=0`
          // (invalid_ts_oldest).
          ...(pass.since > 0 ? { oldest: `${pass.since}.000000` } : {}),
          latest: `${Math.floor(pass.startedAt / 1000)}.999999`,
          inclusive: true,
          limit: PAGE_SIZE,
          ...(pass.cursor ? { cursor: pass.cursor } : {}),
        },
        history,
      );
    } catch (error) {
      // A channel the user left or that was archived is skipped, not fatal.
      if (error instanceof SourceReadError && error.code === "rejected") {
        notices.push(
          `Channel ${channelName ? `#${channelName}` : channelId} could not be read (${error.message}); skipped.`,
        );
        return {
          items: [],
          deletedExternalIds: [],
          checkpoint: {
            ...checkpoint,
            pass: { ...pass, index: pass.index + 1, cursor: null },
          },
          hasMore: true,
          passCompleted: false,
          notices,
        };
      }
      throw error;
    }

    const singles: SlackMessage[] = [];
    const threaded: string[] = [];
    let skipped = 0;
    for (const raw of page.messages ?? []) {
      if (!raw) {
        skipped += 1;
        continue;
      }
      if (isSystemMessage(raw)) continue;
      // Replies broadcast to the channel belong to their thread's document.
      if (raw.thread_ts && raw.thread_ts !== raw.ts) continue;
      if (raw.reply_count && raw.reply_count > 0) threaded.push(raw.ts);
      else singles.push(raw);
    }
    if (skipped > 0)
      notices.push(
        `${skipped} Slack message(s) had an unsupported shape and were skipped.`,
      );

    const items = await threadItems(
      input,
      pass,
      channelId,
      singles.map((root) => ({ root, replies: [], truncated: false })),
      notices,
    );

    const cursor = nextCursor(page.response_metadata?.next_cursor);
    const nextPass: SlackPass = {
      ...(cursor
        ? { ...pass, cursor }
        : { ...pass, index: pass.index + 1, cursor: null }),
      threads:
        threaded.length > 0
          ? { channel: channelId, ts: threaded.slice(0, MAX_QUEUED_THREADS) }
          : null,
    };
    if (
      !cursor &&
      nextPass.index >= pass.channels.length &&
      nextPass.threads === null
    )
      return completedPage(checkpoint, items, notices);
    return {
      items,
      deletedExternalIds: [],
      checkpoint: { ...checkpoint, pass: nextPass },
      hasMore: true,
      passCompleted: false,
      notices,
    };
  },
};
