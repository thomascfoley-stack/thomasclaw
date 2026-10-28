import { describe, expect, it } from "vitest";
import {
  MAX_FEED_BOTS,
  normalizeFeedPayload,
  normalizeFeedStatus,
  officeFeedPayload,
} from "./feed-payload";

const sample = {
  generatedAt: "2026-10-27T16:10:00-07:00",
  usage: {
    plan: "Pro",
    usedPercent: 62,
    resetsAt: "2026-11-01T00:00:00-07:00",
    topConsumers: [{ name: "Mira", share: "18%" }, null, { share: "3%" }],
  },
  bots: [
    {
      id: "mira",
      name: "Mira",
      team: "GTM",
      role: "AE Copilot",
      status: "working",
      currentTask: "Drafting   the renewal\nfollow-up",
      lastActiveAt: "2026-10-27T16:08:00-07:00",
      waitingOnThomas: [],
      recentActivity: [
        { at: "2026-10-27T14:05:00-07:00", text: "Older" },
        { at: "2026-10-27T16:08:00-07:00", text: "Newest" },
        { at: null, text: "Undated" },
        { at: "2026-10-27T15:00:00-07:00", text: "" },
      ],
    },
    {
      id: "sam",
      name: "Sam",
      team: "GTM",
      status: "waiting_on_thomas",
      lastActiveAt: "not a date",
      waitingOnThomas: [
        { item: "Approve the demo script", since: "2026-10-27T14:50:00-07:00" },
        { item: "", since: null },
        "garbage",
      ],
    },
    "not a bot",
    { id: "mira", name: 42, status: "on fire", team: "" },
  ],
};

describe("officeFeedPayload", () => {
  it("accepts Grok Bot's status.json shape and keeps odd entries from failing it", () => {
    expect(officeFeedPayload.safeParse(sample).success).toBe(true);
  });

  it("refuses a body without a bots array", () => {
    expect(officeFeedPayload.safeParse({ generatedAt: "x" }).success).toBe(
      false,
    );
  });

  it("refuses more than the bot cap", () => {
    const bots = Array.from({ length: MAX_FEED_BOTS + 1 }, (_, i) => ({
      id: String(i),
    }));
    expect(officeFeedPayload.safeParse({ bots }).success).toBe(false);
  });
});

describe("normalizeFeedPayload", () => {
  const snapshot = normalizeFeedPayload(officeFeedPayload.parse(sample));

  it("prefixes ids, dedupes them and drops non-objects", () => {
    expect(snapshot.bots.map((b) => b.id)).toEqual([
      "feed:mira",
      "feed:sam",
      "feed:mira-3",
    ]);
    expect(snapshot.bots.every((b) => b.source === "feed" && !b.action)).toBe(
      true,
    );
  });

  it("maps statuses, including the waiting_on_thomas alias", () => {
    expect(snapshot.bots.map((b) => b.status)).toEqual([
      "working",
      "waiting",
      "unknown",
    ]);
  });

  it("collapses whitespace and fills missing names and teams", () => {
    expect(snapshot.bots[0]?.currentTask).toBe(
      "Drafting the renewal follow-up",
    );
    expect(snapshot.bots[2]?.name).toBe("42");
    expect(snapshot.bots[2]?.team).toBe("Unassigned");
  });

  it("normalizes times to UTC ISO and nulls unparseable ones", () => {
    expect(snapshot.generatedAt).toBe("2026-10-27T23:10:00.000Z");
    expect(snapshot.bots[1]?.lastActiveAt).toBeNull();
  });

  it("sorts activity newest first, undated last, and drops empty lines", () => {
    expect(snapshot.bots[0]?.recentActivity.map((a) => a.text)).toEqual([
      "Newest",
      "Older",
      "Undated",
    ]);
  });

  it("keeps only real waiting items", () => {
    expect(snapshot.bots[1]?.waitingOn).toEqual([
      {
        item: "Approve the demo script",
        since: "2026-10-27T21:50:00.000Z",
      },
    ]);
  });

  it("keeps usage and drops nameless consumers", () => {
    expect(snapshot.usage).toEqual({
      plan: "Pro",
      usedPercent: 62,
      resetsAt: "2026-11-01T07:00:00.000Z",
      topConsumers: [{ name: "Mira", share: "18%" }],
    });
  });

  it("returns null usage when every usage field is empty", () => {
    const empty = normalizeFeedPayload(
      officeFeedPayload.parse({
        usage: {
          plan: null,
          usedPercent: null,
          resetsAt: null,
          topConsumers: [],
        },
        bots: [],
      }),
    );
    expect(empty.usage).toBeNull();
  });
});

describe("normalizeFeedStatus", () => {
  it("reads common spellings", () => {
    expect(normalizeFeedStatus("Waiting on you")).toBe("waiting");
    expect(normalizeFeedStatus("BLOCKED")).toBe("blocked");
    expect(normalizeFeedStatus(null)).toBe("unknown");
  });
});
