import { describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  SourceReadError,
  type ReadArgument,
  type SourceReader,
} from "../composio-reader";
import {
  firefliesAdapter,
  firefliesCheckpoint,
  normalizeFirefliesMeeting,
} from "./fireflies";

type Call = { slug: string; args: Record<string, ReadArgument> };

function text(value: ReadArgument | undefined): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}
type Responder = (args: Record<string, ReadArgument>) => object;

function fakeReader(responses: Record<string, object | Responder>) {
  const calls: Call[] = [];
  const reader: SourceReader = {
    accountId: "ca_ff",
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
  backfillDays: 14,
  exclusions: { labels: [], senders: [], channels: [] },
  now,
  timezone: "America/Los_Angeles",
};

const meeting = {
  id: "tr_1",
  title: "Acme intro",
  date: 1792490400000,
  duration: 45.4,
  organizer_email: "Lead@Acme.Example",
  participants: ["lead@acme.example", "me@example.com", null],
  meeting_attendees: [
    { displayName: "Lead Person", email: "lead@acme.example" },
    { displayName: null, email: "pm@acme.example" },
  ],
  summary: {
    overview: "Acme wants to migrate vector search by Q1.",
    action_items: "- Send pricing\n- Book a technical call",
    keywords: ["vector search", "migration"],
  },
  sentences: [
    { speaker_name: "Lead Person", text: "We need this by Q1.", start_time: 0 },
    { speaker_name: "Me", text: "Understood.", start_time: 3 },
    null,
  ],
  transcript_url: "https://app.fireflies.ai/view/tr_1",
};

describe("normalizeFirefliesMeeting", () => {
  it("renders header, participants email-first, summary, actions and transcript", () => {
    const item = normalizeFirefliesMeeting(
      meeting,
      [{ name: "Me", email: "ME@example.com" }, "ignored-not-an-email"],
      "America/Los_Angeles",
    );
    expect(item.externalId).toBe("tr_1");
    expect(item.title).toBe("Acme intro");
    expect(item.url).toBe("https://app.fireflies.ai/view/tr_1");
    expect(item.occurredAt?.toISOString()).toBe("2026-10-20T10:00:00.000Z");
    expect(item.text).toContain("Date: 2026-10-20 03:00 PDT");
    expect(item.text).toContain("Duration: 45 min");
    expect(item.text).toContain("Organizer: Lead Person <lead@acme.example>");
    expect(item.text).toContain(
      "Participants: Lead Person <lead@acme.example>, pm@acme.example, Me <me@example.com>",
    );
    expect(item.text).toContain("Summary:\nAcme wants to migrate");
    expect(item.text).toContain(
      "Action items:\n- Send pricing\n- Book a technical call",
    );
    expect(item.text).toContain("Keywords: vector search, migration");
    expect(item.text).toContain(
      "Transcript:\nLead Person: We need this by Q1.\nMe: Understood.",
    );
    expect(item.version).toBe("2026-10-20T10:00:00.000Z|45.4|2");
    expect(item.metadata).toEqual({
      meeting: "tr_1",
      day: "2026-10-20",
      organizer: "lead@acme.example",
      people: "lead@acme.example,pm@acme.example,me@example.com",
    });
  });

  it("accepts ISO dates, string dates and empty summaries", () => {
    const item = normalizeFirefliesMeeting(
      { id: "tr_2", date: "2026-10-19T09:00:00.000Z", summary: null },
      [],
      "UTC",
    );
    expect(item.title).toBe("(untitled meeting)");
    expect(item.occurredAt?.toISOString()).toBe("2026-10-19T09:00:00.000Z");
    expect(item.text).toBe(
      "Meeting: (untitled meeting)\nDate: 2026-10-19 09:00 UTC",
    );
    expect(item.metadata.people).toBeUndefined();
  });
});

describe("firefliesAdapter.fetchPage", () => {
  it("lists since the backfill window, fetches detail and participants per meeting, and pages by skip", async () => {
    const { reader, calls } = fakeReader({
      FIREFLIES_GET_TRANSCRIPTS: {
        transcripts: Array.from({ length: 10 }, (_, i) => ({
          id: `tr_${i}`,
          title: `Meeting ${i}`,
          date: 1792490400000 + i,
        })),
      },
      FIREFLIES_GET_TRANSCRIPT_BY_ID: (args) => ({
        outputs: {
          data: {
            transcript: {
              id: text(args.id),
              title: `Meeting ${text(args.id).slice(3)}`,
              date: 1792490400000,
              sentences: [{ speaker_name: "A", text: "hello" }],
            },
          },
        },
      }),
      FIREFLIES_GET_MEETING_PARTICIPANTS: {
        data: { participants: ["a@example.com"] },
      },
    });
    const page = await firefliesAdapter.fetchPage({
      ...base,
      reader,
      checkpoint: null,
    });
    const expectedSince = now.getTime() - 14 * 24 * 60 * 60 * 1000;
    expect(calls[0]!.slug).toBe("FIREFLIES_GET_TRANSCRIPTS");
    expect(calls[0]!.args).toMatchObject({
      from_date: new Date(expectedSince).toISOString(),
      to_date: now.toISOString(),
      limit: 10,
      skip: 0,
      include_summary: true,
    });
    expect(
      calls.filter((c) => c.slug === "FIREFLIES_GET_TRANSCRIPT_BY_ID"),
    ).toHaveLength(10);
    expect(
      calls.filter((c) => c.slug === "FIREFLIES_GET_MEETING_PARTICIPANTS"),
    ).toHaveLength(10);
    expect(page.items).toHaveLength(10);
    expect(page.items[0]!.text).toContain("Participants: a@example.com");
    expect(page.items[0]!.text).toContain("Transcript:\nA: hello");
    expect(page.hasMore).toBe(true);
    expect(firefliesCheckpoint.parse(page.checkpoint).pass).toEqual({
      since: expectedSince,
      startedAt: now.getTime(),
      skip: 10,
    });
  });

  it("resumes from the pass skip, keeps the summary when detail is refused, and completes with an overlap", async () => {
    const { reader, calls } = fakeReader({
      FIREFLIES_GET_TRANSCRIPTS: [
        {
          id: "tr_9",
          title: "Only summary",
          date: 1792490400000,
          summary: { overview: "short" },
        },
      ],
      FIREFLIES_GET_TRANSCRIPT_BY_ID: () => {
        throw new SourceReadError("not found", "rejected");
      },
      FIREFLIES_GET_MEETING_PARTICIPANTS: () => {
        throw new SourceReadError("not ready", "rejected");
      },
    });
    const startedAt = now.getTime() - 60_000;
    const page = await firefliesAdapter.fetchPage({
      ...base,
      reader,
      checkpoint: {
        v: 1,
        since: null,
        pass: { since: 1000, startedAt, skip: 20 },
      },
    });
    expect(calls[0]!.args.skip).toBe(20);
    expect(page.items[0]!.text).toContain("Summary:\nshort");
    expect(page.notices.join(" ")).toMatch(/tr_9 could not be read in full/);
    expect(page.hasMore).toBe(false);
    expect(page.passCompleted).toBe(true);
    expect(firefliesCheckpoint.parse(page.checkpoint)).toEqual({
      v: 1,
      since: startedAt - 24 * 60 * 60 * 1000,
      pass: null,
    });
  });

  it("propagates deadline errors from detail reads", async () => {
    const { reader } = fakeReader({
      FIREFLIES_GET_TRANSCRIPTS: { transcripts: [{ id: "tr_1" }] },
      FIREFLIES_GET_TRANSCRIPT_BY_ID: () => {
        throw new SourceReadError("Out of time", "deadline");
      },
    });
    await expect(
      firefliesAdapter.fetchPage({ ...base, reader, checkpoint: null }),
    ).rejects.toMatchObject({ code: "deadline" });
  });
});
