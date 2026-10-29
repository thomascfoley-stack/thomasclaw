import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Prisma } from "~/generated/prisma/client";

const { findUnique, update, passFindUnique, passUpdate, feedCreate } =
  vi.hoisted(() => ({
    findUnique: vi.fn(),
    update:
      vi.fn<
        (args: {
          where: { id: string };
          data: Prisma.OfficeFeedUpdateInput;
        }) => Promise<void>
      >(),
    passFindUnique: vi.fn(),
    passUpdate: vi.fn(),
    feedCreate: vi.fn(),
  }));
vi.mock("~/server/clients/db", () => ({
  db: {
    officeFeed: { findUnique, update, create: feedCreate },
    officeAgentPass: { findUnique: passFindUnique, update: passUpdate },
    composioClawInstance: { findUnique: vi.fn().mockResolvedValue(null) },
  },
}));

const passRow = {
  id: "pass1",
  userId: "user1",
  name: "Grok Bot",
  scopes: ["report"],
  revokedAt: null,
  expiresAt: new Date("2027-01-01T00:00:00Z"),
  lastUsedAt: null,
};

import { hashOfficeToken } from "./feed-token";
import { ingestFeedPush } from "./ingest-feed";
import { MAX_FEED_BYTES } from "./feed-payload";

const token = "office_test-token";
const feedRow = {
  id: "feed1",
  name: "Grok Bot",
  userId: "user1",
  snapshot: {
    generatedAt: null,
    usage: null,
    bots: [
      {
        id: "feed:gus",
        source: "feed",
        kind: "agent",
        name: "Gus",
        team: "GTM",
        role: null,
        status: "idle",
        currentTask: "Waiting for the next batch",
        lastActiveAt: null,
        waitingOn: [],
        recentActivity: [],
        action: null,
      },
    ],
  },
};

const body = JSON.stringify({
  generatedAt: "2026-10-27T20:38:30-07:00",
  bots: [
    {
      id: "gus",
      name: "Gus",
      team: "GTM",
      status: "idle",
      currentTask: "Waiting for the next batch",
    },
    {
      id: "sally",
      name: "Sally",
      team: "GTM",
      status: "working",
      currentTask: "Writing copy",
    },
  ],
});

describe("ingestFeedPush", () => {
  beforeEach(() => {
    findUnique.mockReset();
    update.mockReset();
    passFindUnique.mockReset();
    passUpdate.mockReset();
    feedCreate.mockReset();
    passFindUnique.mockResolvedValue(passRow);
  });

  it("rejects a missing, unknown, revoked or expired pass without writing", async () => {
    expect(await ingestFeedPush({ token: null, body })).toMatchObject({
      ok: false,
      status: 401,
    });
    passFindUnique.mockResolvedValue(null);
    expect(await ingestFeedPush({ token, body })).toMatchObject({
      ok: false,
      status: 401,
    });
    expect(passFindUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tokenHash: hashOfficeToken(token) } }),
    );
    passFindUnique.mockResolvedValue({ ...passRow, revokedAt: new Date() });
    expect(await ingestFeedPush({ token, body })).toMatchObject({
      ok: false,
      status: 401,
      error: "This pass was revoked",
    });
    passFindUnique.mockResolvedValue({
      ...passRow,
      expiresAt: new Date("2020-01-01T00:00:00Z"),
    });
    expect(await ingestFeedPush({ token, body })).toMatchObject({
      ok: false,
      status: 401,
    });
    expect(update).not.toHaveBeenCalled();
    expect(feedCreate).not.toHaveBeenCalled();
  });

  it("rate-limits a pass that pushed a moment ago", async () => {
    const now = new Date("2026-10-28T03:40:00Z");
    passFindUnique.mockResolvedValue({
      ...passRow,
      lastUsedAt: new Date(now.getTime() - 1_000),
    });
    expect(await ingestFeedPush({ token, body, now })).toMatchObject({
      ok: false,
      status: 429,
    });
    expect(update).not.toHaveBeenCalled();
  });

  it("creates the owner's feed on the first push", async () => {
    findUnique.mockResolvedValue(null);
    feedCreate.mockResolvedValue({ ...feedRow, snapshot: null });
    const result = await ingestFeedPush({ token, body });
    expect(result).toMatchObject({ ok: true, bots: 2, userId: "user1" });
    expect(feedCreate).toHaveBeenCalledWith(
      expect.objectContaining({ data: { userId: "user1", name: "Grok Bot" } }),
    );
    expect(passUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "pass1" } }),
    );
  });

  it("records why a bad body was refused", async () => {
    findUnique.mockResolvedValue(feedRow);
    expect(await ingestFeedPush({ token, body: "{nope" })).toMatchObject({
      ok: false,
      status: 400,
    });
    expect(
      await ingestFeedPush({ token, body: JSON.stringify({ bots: "x" }) }),
    ).toMatchObject({ ok: false, status: 422 });
    expect(
      await ingestFeedPush({ token, body: "x".repeat(MAX_FEED_BYTES + 1) }),
    ).toMatchObject({ ok: false, status: 413 });
    expect(update).toHaveBeenCalledTimes(3);
    expect(update.mock.calls[0]?.[0]).toMatchObject({
      where: { id: "feed1" },
      data: { lastError: "Body is not valid JSON" },
    });
  });

  it("stores the normalized snapshot and reports only changed bots", async () => {
    findUnique.mockResolvedValue(feedRow);
    const now = new Date("2026-10-28T03:40:00Z");
    const result = await ingestFeedPush({ token, body, now });
    expect(result).toMatchObject({ ok: true, bots: 2, feedName: "Grok Bot" });
    if (!result.ok) throw new Error("expected ok");
    expect(result.changed.map((b) => b.id)).toEqual(["feed:sally"]);
    const data = update.mock.calls[0]?.[0].data;
    expect(data).toMatchObject({
      receivedAt: now,
      generatedAt: new Date("2026-10-28T03:38:30Z"),
      pushCount: { increment: 1 },
      lastError: null,
    });
    expect(JSON.stringify(data?.snapshot)).toContain('"id":"feed:sally"');
  });
});
