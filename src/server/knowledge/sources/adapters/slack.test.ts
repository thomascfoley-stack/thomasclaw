import { beforeEach, describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  SourceReadError,
  type ReadArgument,
  type SourceReader,
} from "../composio-reader";
import {
  groupDmLabel,
  normalizeSlackThread,
  slackPacing,
  renderSlackText,
  slackAdapter,
  slackCheckpoint,
  type SlackAuthor,
} from "./slack";

type Call = { slug: string; args: Record<string, ReadArgument> };

beforeEach(() => {
  slackPacing.minGapMs = 0;
  slackPacing.rateLimitWaitsMs = [];
});

function text(value: ReadArgument | undefined): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}
type Responder = (args: Record<string, ReadArgument>) => object;

function fakeReader(responses: Record<string, object | Responder>) {
  const calls: Call[] = [];
  const reader: SourceReader = {
    accountId: "ca_slack",
    async execute<T>(
      slug: string,
      args: Record<string, ReadArgument>,
      schema: z.ZodType<T, z.ZodTypeDef, object>,
    ): Promise<T> {
      calls.push({ slug, args });
      const response = responses[slug];
      if (!response)
        throw new SourceReadError(`no response for ${slug}`, "rejected");
      const value =
        typeof response === "function"
          ? (response as Responder)(args)
          : response;
      return schema.parse(value);
    },
  };
  return { reader, calls };
}

const now = new Date("2026-10-21T20:00:00Z");
const base = {
  backfillDays: 7,
  exclusions: { labels: [], senders: [], channels: ["C1"] },
  now,
  timezone: "America/Los_Angeles",
};

const channels = {
  channels: [
    { id: "C1", name: "sales", is_private: false },
    { id: "C2", name: "eng", is_private: true },
  ],
};

const users: Record<string, object> = {
  U1: {
    users: [
      {
        id: "U1",
        name: "sam",
        real_name: "Sam Author",
        profile: { email: "Sam@Acme.Example", real_name: "Sam Author" },
      },
    ],
  },
  U2: {
    members: [{ id: "U2", name: "jane", profile: { email: "jane@x.io" } }],
  },
  U3: { user: { id: "U3", name: "ghost", profile: {} } },
};

const authors = new Map<string, SlackAuthor>([
  ["U1", { name: "Sam Author", email: "sam@acme.example" }],
  ["U2", { name: null, email: "jane@x.io" }],
  ["U3", { name: "ghost", email: null }],
]);

describe("renderSlackText", () => {
  it("expands mentions, channels, links and entities", () => {
    expect(
      renderSlackText(
        "hey <@U1> see <#C2|eng> and <#C1> at <https://a.example/x|the doc> or <https://b.example> &amp; <!here>",
        authors,
        { C1: "sales" },
      ),
    ).toBe(
      "hey @Sam Author see #eng and #sales at the doc (https://a.example/x) or https://b.example & @here",
    );
  });
});

describe("normalizeSlackThread", () => {
  it("renders the root with its replies, email-first authors and a people tag", () => {
    const item = normalizeSlackThread({
      channelId: "C1",
      channelName: "sales",
      root: {
        ts: "1792536000.000100",
        user: "U1",
        text: "Acme wants a pilot <@U2>",
        reply_count: 2,
        latest_reply: "1792536600.000200",
      },
      replies: [
        { ts: "1792536000.000100", user: "U1", text: "Acme wants a pilot" },
        { ts: "1792536300.000100", user: "U2", text: "On it" },
        { ts: "1792536600.000200", user: "U3", text: "ok" },
      ],
      repliesTruncated: false,
      authors,
      channelNames: { C1: "sales" },
      timezone: "UTC",
    });
    expect(item.externalId).toBe("C1:1792536000.000100");
    expect(item.title).toBe("#sales: Acme wants a pilot @jane@x.io");
    expect(item.url).toBe("https://slack.com/archives/C1/p1792536000000100");
    expect(item.version).toBe("1792536000.000100|2|1792536600.000200");
    expect(item.text).toContain("Channel: #sales");
    expect(item.text).toContain("Author: Sam Author <sam@acme.example>");
    expect(item.text).toContain("Replies (2):");
    expect(item.text).toContain("jane@x.io: On it");
    expect(item.text).toContain("ghost: ok");
    expect(item.occurredAt?.toISOString()).toBe("2026-10-20T22:40:00.000Z");
    expect(item.metadata).toEqual({
      channel: "#sales",
      day: "2026-10-20",
      thread: "1792536000.000100",
      people: "sam@acme.example,jane@x.io",
    });
  });

  it("names unresolved authors by id or bot and leaves no people tag", () => {
    const item = normalizeSlackThread({
      channelId: "C1",
      channelName: "",
      root: { ts: "1792536000.000100", bot_id: "B9", text: "" },
      replies: [],
      repliesTruncated: false,
      authors: new Map(),
      channelNames: {},
      timezone: "UTC",
    });
    expect(item.text).toContain("Author: bot B9");
    expect(item.text).toContain("Channel: #C1");
    expect(item.metadata.people).toBeUndefined();
  });
});

describe("slackAdapter.fetchPage", () => {
  it("does nothing without a channel allow-list", async () => {
    const { reader, calls } = fakeReader({});
    const page = await slackAdapter.fetchPage({
      ...base,
      exclusions: { labels: [], senders: [], channels: [] },
      reader,
      checkpoint: null,
    });
    expect(calls).toHaveLength(0);
    expect(page.passCompleted).toBe(true);
    expect(page.notices.join(" ")).toMatch(/No Slack channels/);
  });

  it("starts a pass: names channels, reads history from the backfill window, queues threads and reads them on the next page", async () => {
    const { reader, calls } = fakeReader({
      SLACK_LIST_ALL_CHANNELS: channels,
      SLACK_FETCH_CONVERSATION_HISTORY: {
        messages: [
          {
            ts: "1792536000.000100",
            user: "U1",
            text: "Acme wants a pilot",
            reply_count: 1,
          },
          { ts: "1792536001.000100", user: "U2", text: "standalone" },
          { ts: "1792536002.000100", subtype: "channel_join", user: "U9" },
          {
            ts: "1792536003.000100",
            thread_ts: "1792536000.000100",
            subtype: "thread_broadcast",
            user: "U2",
            text: "broadcast reply",
          },
        ],
        response_metadata: { next_cursor: "cur2" },
      },
      SLACK_FETCH_MESSAGE_THREAD_FROM_A_CONVERSATION: {
        messages: [
          { ts: "1792536000.000100", user: "U1", text: "Acme wants a pilot" },
          { ts: "1792536300.000100", user: "U2", text: "On it" },
        ],
      },
      SLACK_FIND_USERS: (args) => users[text(args.search_query)] ?? {},
    });
    const page = await slackAdapter.fetchPage({
      ...base,
      reader,
      checkpoint: null,
    });
    expect(calls[0]!.slug).toBe("SLACK_LIST_ALL_CHANNELS");
    const historyCall = calls.find(
      (c) => c.slug === "SLACK_FETCH_CONVERSATION_HISTORY",
    )!;
    const expectedSince = Math.floor(now.getTime() / 1000) - 7 * 24 * 60 * 60;
    expect(historyCall.args.channel).toBe("C1");
    expect(historyCall.args.oldest).toBe(`${expectedSince}.000000`);
    expect(historyCall.args.cursor).toBeUndefined();
    expect(
      calls.filter(
        (c) => c.slug === "SLACK_FETCH_MESSAGE_THREAD_FROM_A_CONVERSATION",
      ),
    ).toHaveLength(0);
    expect(page.items.map((item) => item.externalId)).toEqual([
      "C1:1792536001.000100",
    ]);
    expect(page.hasMore).toBe(true);
    expect(page.passCompleted).toBe(false);
    const checkpoint = slackCheckpoint.parse(page.checkpoint);
    expect(checkpoint.pass).toEqual({
      since: expectedSince,
      startedAt: now.getTime(),
      channels: ["C1"],
      names: { C1: "sales" },
      dms: {},
      threads: { channel: "C1", ts: ["1792536000.000100"] },
      index: 0,
      cursor: "cur2",
    });

    const next = await slackAdapter.fetchPage({
      ...base,
      reader,
      checkpoint: page.checkpoint,
    });
    expect(
      calls.filter(
        (c) => c.slug === "SLACK_FETCH_MESSAGE_THREAD_FROM_A_CONVERSATION",
      ),
    ).toHaveLength(1);
    expect(
      calls
        .filter((c) => c.slug === "SLACK_FIND_USERS")
        .map((c) => c.args.search_query)
        .sort(),
    ).toEqual(["U1", "U2"]);
    expect(next.items.map((item) => item.externalId)).toEqual([
      "C1:1792536000.000100",
    ]);
    expect(next.items[0]!.text).toContain("jane <jane@x.io>: On it");
    expect(next.items[0]!.metadata.people).toBe("sam@acme.example,jane@x.io");
    const after = slackCheckpoint.parse(next.checkpoint);
    expect(after.pass?.threads).toBeNull();
    expect(after.pass?.cursor).toBe("cur2");
  });

  it("keeps the threads it read when Slack rate-limits the rest", async () => {
    let threadCalls = 0;
    const { reader } = fakeReader({
      SLACK_FETCH_MESSAGE_THREAD_FROM_A_CONVERSATION: (args) => {
        threadCalls += 1;
        if (threadCalls > 1)
          throw new SourceReadError("ratelimited", "rate_limited");
        return {
          messages: [{ ts: text(args.ts), user: "U1", text: "root" }],
        };
      },
      SLACK_FIND_USERS: (args) => users[text(args.search_query)] ?? {},
    });
    const page = await slackAdapter.fetchPage({
      ...base,
      reader,
      checkpoint: {
        v: 1,
        since: 100,
        pass: {
          since: 100,
          startedAt: now.getTime(),
          channels: ["C1"],
          names: { C1: "sales" },
          threads: { channel: "C1", ts: ["1.000100", "2.000100", "3.000100"] },
          index: 1,
          cursor: null,
        },
      },
    });
    expect(page.items.map((item) => item.externalId)).toEqual(["C1:1.000100"]);
    expect(slackCheckpoint.parse(page.checkpoint).pass?.threads).toEqual({
      channel: "C1",
      ts: ["2.000100", "3.000100"],
    });
    expect(page.passCompleted).toBe(false);
  });

  it("caches author lookups across pages of one sync and tolerates unknown users", async () => {
    const { reader, calls } = fakeReader({
      SLACK_FETCH_CONVERSATION_HISTORY: {
        messages: [
          { ts: "1792536000.000100", user: "U1", text: "one" },
          { ts: "1792536001.000100", user: "U7", text: "two" },
        ],
      },
      SLACK_FIND_USERS: (args) => {
        const found = users[text(args.search_query)];
        if (!found) throw new SourceReadError("users_not_found", "rejected");
        return found;
      },
    });
    const pass = {
      since: 100,
      startedAt: now.getTime(),
      channels: ["C1", "C2"],
      names: { C1: "sales", C2: "eng" },
      dms: {},
      threads: null,
      index: 0,
      cursor: null,
    };
    const first = await slackAdapter.fetchPage({
      ...base,
      reader,
      checkpoint: { v: 1, since: 100, pass },
    });
    expect(first.items[1]!.text).toContain("Author: <@U7>");
    expect(slackCheckpoint.parse(first.checkpoint).pass).toEqual({
      ...pass,
      index: 1,
    });
    const second = await slackAdapter.fetchPage({
      ...base,
      reader,
      checkpoint: first.checkpoint,
    });
    expect(calls.filter((c) => c.slug === "SLACK_FIND_USERS")).toHaveLength(2);
    expect(second.items[0]!.text).toContain("Channel: #eng");
    expect(second.hasMore).toBe(false);
    expect(second.passCompleted).toBe(true);
    expect(slackCheckpoint.parse(second.checkpoint)).toEqual({
      v: 1,
      since: Math.floor(now.getTime() / 1000) - 24 * 60 * 60,
      pass: null,
    });
  });

  it("skips a channel the token cannot read instead of failing the sync", async () => {
    const { reader } = fakeReader({
      SLACK_FETCH_CONVERSATION_HISTORY: () => {
        throw new SourceReadError("not_in_channel", "rejected");
      },
    });
    const page = await slackAdapter.fetchPage({
      ...base,
      reader,
      checkpoint: {
        v: 1,
        since: 100,
        pass: {
          since: 100,
          startedAt: now.getTime(),
          channels: ["C1", "C2"],
          names: {},
          index: 0,
          cursor: null,
        },
      },
    });
    expect(page.items).toHaveLength(0);
    expect(page.hasMore).toBe(true);
    expect(page.notices.join(" ")).toMatch(/C1 could not be read/);
    expect(slackCheckpoint.parse(page.checkpoint).pass?.index).toBe(1);
  });

  it("rethrows transport and deadline errors from author lookups", async () => {
    const { reader } = fakeReader({
      SLACK_FETCH_CONVERSATION_HISTORY: {
        messages: [{ ts: "1792536000.000100", user: "U1", text: "one" }],
      },
      SLACK_FIND_USERS: () => {
        throw new SourceReadError("Out of time", "deadline");
      },
    });
    await expect(
      slackAdapter.fetchPage({
        ...base,
        reader,
        checkpoint: {
          v: 1,
          since: 100,
          pass: {
            since: 100,
            startedAt: now.getTime(),
            channels: ["C1"],
            names: {},
            index: 0,
            cursor: null,
          },
        },
      }),
    ).rejects.toMatchObject({ code: "deadline" });
  });
});

describe("all conversations", () => {
  it("names group DMs from Slack's mpdm names", () => {
    expect(groupDmLabel("mpdm-ada--grace--linus-1")).toBe(
      "Group DM: ada, grace, linus",
    );
  });

  it("lists channels, group DMs and DMs from the epoch and labels a DM by the other person", async () => {
    const { reader, calls } = fakeReader({
      SLACK_LIST_ALL_CHANNELS: {
        channels: [
          { id: "C1", name: "sales" },
          { id: "G9", name: "mpdm-ada--sam-1", is_mpim: true },
          { id: "D7", is_im: true, user: "U1" },
        ],
      },
      SLACK_FETCH_CONVERSATION_HISTORY: (args) =>
        args.channel === "D7"
          ? { messages: [{ ts: "1700000000.000100", user: "U1", text: "hi" }] }
          : { messages: [] },
      SLACK_FIND_USERS: (args) => users[text(args.search_query)] ?? {},
    });
    const input = {
      ...base,
      backfillDays: 0,
      exclusions: {
        labels: [],
        senders: [],
        channels: [],
        allConversations: true,
      },
      reader,
    };
    let page = await slackAdapter.fetchPage({ ...input, checkpoint: null });
    const listing = calls.find((c) => c.slug === "SLACK_LIST_ALL_CHANNELS");
    expect(text(listing?.args.types)).toBe(
      "public_channel,private_channel,mpim,im",
    );
    const first = calls.find(
      (c) => c.slug === "SLACK_FETCH_CONVERSATION_HISTORY",
    );
    expect(first?.args.oldest).toBeUndefined();
    const parsed = slackCheckpoint.parse(page.checkpoint);
    expect(parsed.pass?.channels).toEqual(["C1", "G9", "D7"]);
    expect(parsed.pass?.dms).toEqual({ D7: "U1" });
    expect(parsed.pass?.names.G9).toBe("Group DM: ada, sam");

    page = await slackAdapter.fetchPage({
      ...input,
      checkpoint: page.checkpoint,
    });
    page = await slackAdapter.fetchPage({
      ...input,
      checkpoint: page.checkpoint,
    });
    expect(page.passCompleted).toBe(true);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.title).toBe(
      "DM with Sam Author <sam@acme.example>: hi",
    );
    expect(page.items[0]?.metadata.channel).toBe(
      "DM with Sam Author <sam@acme.example>",
    );
  });
});

describe("rate limits", () => {
  const input = (reader: SourceReader) => ({
    ...base,
    reader,
    checkpoint: {
      v: 1,
      since: 100,
      pass: {
        since: 100,
        startedAt: now.getTime(),
        channels: ["C1", "C2"],
        names: { C1: "sales", C2: "eng" },
        index: 0,
        cursor: null,
      },
    },
  });

  it("never skips a rate-limited channel: the error ends the run so the page is read again", async () => {
    const { reader } = fakeReader({});
    const limited: SourceReader = {
      accountId: reader.accountId,
      execute: () =>
        Promise.reject(
          new SourceReadError(
            '{"ok":false,"error":"ratelimited"}',
            "rate_limited",
          ),
        ),
    };
    await expect(slackAdapter.fetchPage(input(limited))).rejects.toMatchObject({
      code: "rate_limited",
    });
  });

  it("waits out a short limit and retries the same call", async () => {
    slackPacing.rateLimitWaitsMs = [0];
    let historyCalls = 0;
    const { reader } = fakeReader({
      SLACK_FETCH_CONVERSATION_HISTORY: () => {
        historyCalls += 1;
        if (historyCalls === 1)
          throw new SourceReadError("ratelimited", "rate_limited");
        return { messages: [{ ts: "1700000000.000100", text: "hello" }] };
      },
    });
    const page = await slackAdapter.fetchPage(input(reader));
    expect(historyCalls).toBe(2);
    expect(page.items).toHaveLength(1);
    expect(slackCheckpoint.parse(page.checkpoint).pass?.index).toBe(1);
  });

  it("reports a deadline hit while waiting out a limit as the limit", async () => {
    slackPacing.rateLimitWaitsMs = [0];
    let calls = 0;
    const { reader } = fakeReader({
      SLACK_FETCH_CONVERSATION_HISTORY: () => {
        calls += 1;
        if (calls === 1)
          throw new SourceReadError("ratelimited", "rate_limited");
        throw new SourceReadError("Out of time", "deadline");
      },
    });
    await expect(slackAdapter.fetchPage(input(reader))).rejects.toMatchObject({
      code: "rate_limited",
    });
  });
});
