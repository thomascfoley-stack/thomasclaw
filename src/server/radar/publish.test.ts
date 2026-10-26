import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as RadarSlackModule from "~/server/clients/radar-slack";
import type * as ConfigModule from "./config";
import type * as RosterModule from "./roster";

vi.mock("~/server/clients/db", async () => ({
  db: (await import("./testing/fake-db")).fakeDb,
}));
vi.mock("~/env", async () => (await import("./testing/harness")).envModule);
vi.mock(
  "./quality-model",
  async () => (await import("./testing/harness")).qualityModelMock,
);
vi.mock("~/server/clients/radar-slack", async (orig) => ({
  ...(await orig<typeof RadarSlackModule>()),
  ...(await import("./testing/harness")).slackMock,
}));
vi.mock(
  "~/server/clients/qstash",
  async () => (await import("./testing/harness")).qstashMock,
);
vi.mock("./config", async (orig) => {
  const actual = await orig<typeof ConfigModule>();
  return {
    ...actual,
    RADAR_PUBLISH: {
      ...actual.RADAR_PUBLISH,
      minIntervalMs: 0,
      confirmRetryDelaysMs: [0, 0, 0],
    },
  };
});
const roster = vi.hoisted(() => ({ buildRosterDigestParts: vi.fn() }));
vi.mock("./roster", async (orig) => ({
  ...(await orig<typeof RosterModule>()),
  buildRosterDigestParts: roster.buildRosterDigestParts,
}));

import {
  RadarSlackError,
  type SlackMessage,
} from "~/server/clients/radar-slack";
import {
  countUnconfirmedSlack,
  countWaitingSignals,
  publishCeoLeadUpdates,
  publishEscalations,
  publishPendingSignals,
  publishScanNotice,
  sendSlackTestMessage,
} from "./publish";
import { fakeDb, type FakeRow } from "./testing/fake-db";
import {
  competitorId,
  seedCompetitors,
  seedRep,
  seedSender,
  str,
} from "./testing/fixtures";
import { deadline, resetEnv, slackMock } from "./testing/harness";
import { recoverExpiredLeases } from "./tick";

const now = () => new Date();
let rep: FakeRow;
let scan: FakeRow;
let counter = 0;

function company(name: string, data: FakeRow = {}): FakeRow {
  return fakeDb.seed("radarCompany", {
    name,
    universalName: name.toLowerCase().replace(/\s+/g, "-"),
    tier: "warm",
    tierReason: "Pinecone reached 1 person",
    ...data,
  });
}

function readySignal(c: FakeRow, data: FakeRow = {}): FakeRow {
  counter += 1;
  return fakeDb.seed("radarSignal", {
    repId: rep.id,
    competitorId: competitorId("pinecone"),
    kind: "reaction",
    reactionType: "like",
    reactionTarget: "post",
    externalId: `ext${counter}`,
    postUrl: `https://www.linkedin.com/posts/example-${counter}`,
    actionUrl: `https://www.linkedin.com/feed/update/urn:li:activity:${counter}`,
    actedAt: new Date(Date.now() - 3_600_000),
    authorType: "company",
    authorName: str(c.name),
    companyId: c.id,
    status: "ready",
    qualityVerdict: "signal",
    qualityReason: "Test: technical buyer on a work topic",
    qualityStrength: 2,
    readyAt: new Date(Date.now() - 60_000),
    publishableAt: new Date(Date.now() - 30_000),
    firstSeenScanId: scan.id,
    ...data,
  });
}

function settingsRow() {
  return fakeDb.tables.radarSettings[0];
}

const sent = () => slackMock.sendRadarSlackMessage.mock.calls.map(([, m]) => m);

beforeEach(() => {
  vi.resetAllMocks();
  fakeDb.reset();
  resetEnv();
  counter = 0;
  slackMock.sendRadarSlackMessage.mockResolvedValue({
    ts: "1700000000.000200",
  });
  seedCompetitors();
  seedSender();
  rep = seedRep({ n: 1, competitorSlug: "pinecone" });
  scan = fakeDb.seed("radarScan", {
    kind: "activity",
    trigger: "cron",
    slotKey: "activity:2026-10-13:am",
    status: "completed",
    tiersAsOf: new Date(),
    completedAt: new Date(),
  });
});

describe("publishPendingSignals", () => {
  it("does nothing without a sender: no claims, signals stay candidates", async () => {
    settingsRow()!.slackSenderUserId = null;
    readySignal(company("Example One"));
    const res = await publishPendingSignals({ now: now(), ...deadline() });
    expect(res.paused).toBe(true);
    expect(slackMock.sendRadarSlackMessage).not.toHaveBeenCalled();
    expect(fakeDb.tables.radarSignal[0]?.publishClaimToken).toBeNull();
    expect(await countWaitingSignals()).toBe(1);
  });

  it("claims, marks sending before the call, sends once and confirms", async () => {
    const c = company("Example One");
    readySignal(c);
    readySignal(c);
    slackMock.sendRadarSlackMessage.mockImplementationOnce(async (sender) => {
      expect(sender).toEqual({
        appUserId: "user_example_sender",
        channelId: "C0C8Y2MECM8",
      });
      for (const s of fakeDb.tables.radarSignal) {
        expect(str(s.publishClaimToken)).toMatch(/^pub_/);
        expect(s.publishSendingAt).toBeInstanceOf(Date);
        expect(s.publishedAt).toBeNull();
      }
      return { ts: "1700000000.000300" };
    });
    const res = await publishPendingSignals({ now: now(), ...deadline() });
    expect(res).toMatchObject({
      claimed: 2,
      published: 2,
      released: 0,
      unknown: 0,
    });
    expect(sent()).toHaveLength(1);
    for (const s of fakeDb.tables.radarSignal) {
      expect(s.publishedAt).toBeInstanceOf(Date);
      expect(s.publishSlackTs).toBe("1700000000.000300");
    }
    expect(scan.signalsPublished).toBe(2);
    expect(settingsRow()?.lastSlackOkAt).toBeInstanceOf(Date);
  });

  it("posts only rows judged signal, with the strength and reason line", async () => {
    const c = company("Example One");
    readySignal(c, {
      qualityReason: "Head of AI on agent memory",
      qualityStrength: 3,
    });
    readySignal(c, { qualityVerdict: "unjudged", qualityReason: null });
    readySignal(c, { qualityVerdict: null, qualityReason: null });
    readySignal(c, {
      status: "excluded",
      excludedReason: "noise_congrats",
      qualityVerdict: "noise",
      qualityReason: "Congratulations comment",
    });
    expect(await countWaitingSignals()).toBe(1);
    const res = await publishPendingSignals({ now: now(), ...deadline() });
    expect(res).toMatchObject({ claimed: 1, published: 1 });
    const text = JSON.stringify(sent()[0]?.blocks);
    expect(text).toContain("Strength ●●● Strong · Head of AI on agent memory");
    expect(
      fakeDb.tables.radarSignal.filter((r) => r.publishedAt instanceof Date),
    ).toHaveLength(1);
  });

  it("holds baseline signals until they are released (Post held signals)", async () => {
    const c = company("Example One");
    const held = readySignal(c, { isBaseline: true });
    expect(await countWaitingSignals()).toBe(0);
    await publishPendingSignals({ now: now(), ...deadline() });
    expect(slackMock.sendRadarSlackMessage).not.toHaveBeenCalled();
    held.heldReleasedAt = new Date();
    held.publishableAt = new Date();
    const res = await publishPendingSignals({ now: now(), ...deadline() });
    expect(res.published).toBe(1);
    // Posted once: a second run sends nothing.
    await publishPendingSignals({ now: now(), ...deadline() });
    expect(sent()).toHaveLength(1);
  });

  it("never claims baseline rows or rows without publishableAt", async () => {
    const c = company("Example One");
    readySignal(c, { isBaseline: true });
    readySignal(c, { publishableAt: null }); // its scan is still active
    readySignal(c, { status: "excluded" });
    const res = await publishPendingSignals({ now: now(), ...deadline() });
    expect(res.claimed).toBe(0);
    expect(slackMock.sendRadarSlackMessage).not.toHaveBeenCalled();
  });

  it("ages out stale candidates as skipped:stale", async () => {
    const c = company("Example One");
    const old = readySignal(c, {
      publishableAt: new Date(Date.now() - 73 * 3_600_000),
    });
    const res = await publishPendingSignals({ now: now(), ...deadline() });
    expect(res.skippedStale).toBe(1);
    expect(old.publishClaimToken).toBe("skipped:stale");
    expect(slackMock.sendRadarSlackMessage).not.toHaveBeenCalled();
  });

  it("two concurrent publishers claim disjoint sets", async () => {
    for (let i = 0; i < 6; i++) readySignal(company(`Example ${i}`));
    const [a, b] = await Promise.all([
      publishPendingSignals({ now: now(), ...deadline() }),
      publishPendingSignals({ now: now(), ...deadline() }),
    ]);
    expect(a.published + b.published).toBe(6);
    expect(sent()).toHaveLength(1);
    expect(
      fakeDb.tables.radarSignal.every((s) => s.publishedAt instanceof Date),
    ).toBe(true);
  });

  it("not_delivered: released, the loop stops, the next run sends it", async () => {
    const c = company("Example One");
    readySignal(c);
    slackMock.sendRadarSlackMessage.mockRejectedValueOnce(
      new RadarSlackError("refused", "not_in_channel", "not_delivered"),
    );
    const first = await publishPendingSignals({ now: now(), ...deadline() });
    expect(first).toMatchObject({ claimed: 1, released: 1, published: 0 });
    expect(fakeDb.tables.radarSignal[0]).toMatchObject({
      publishClaimToken: null,
      publishSendingAt: null,
      publishedAt: null,
    });
    expect(settingsRow()?.lastSlackError).toBe("not_in_channel");
    expect(sent()).toHaveLength(1);

    const second = await publishPendingSignals({ now: now(), ...deadline() });
    expect(second.published).toBe(1);
    expect(sent()).toHaveLength(2);
  });

  it("unknown (timeout): not released, never re-sent, the loop stops", async () => {
    // 60 companies → more than one message.
    for (let i = 0; i < 60; i++)
      readySignal(company(`Example ${String(i).padStart(2, "0")}`));
    slackMock.sendRadarSlackMessage.mockRejectedValueOnce(
      new RadarSlackError("timeout", "timeout", "unknown"),
    );
    const first = await publishPendingSignals({ now: now(), ...deadline() });
    expect(sent()).toHaveLength(1);
    expect(first.unknown).toBeGreaterThan(0);
    const inFlight = fakeDb.tables.radarSignal.filter(
      (s) => s.publishSendingAt instanceof Date,
    );
    expect(inFlight).toHaveLength(first.unknown);
    expect(
      inFlight.every(
        (s) => s.publishedAt === null && s.publishClaimToken !== null,
      ),
    ).toBe(true);
    expect(settingsRow()?.lastSlackError).toBe("unknown: timeout");

    // Later runs publish the rest but never the unknown ones.
    for (const s of inFlight)
      s.publishClaimedAt = new Date(Date.now() - 10 * 60_000);
    await recoverExpiredLeases(new Date());
    await publishPendingSignals({ now: now(), ...deadline() });
    const resentIds = new Set(
      fakeDb.tables.radarSignal
        .filter((s) => s.publishedAt instanceof Date)
        .map((s) => s.id),
    );
    expect(inFlight.some((s) => resentIds.has(s.id))).toBe(false);
    expect(resentIds.size).toBe(60 - inFlight.length);
    expect(await countUnconfirmedSlack(new Date(Date.now() + 6 * 60_000))).toBe(
      inFlight.length,
    );
  });

  it("confirms each message separately", async () => {
    for (let i = 0; i < 60; i++)
      readySignal(company(`Example ${String(i).padStart(2, "0")}`));
    let ts = 0;
    slackMock.sendRadarSlackMessage.mockImplementation(async () => ({
      ts: `1700000000.00${++ts}`,
    }));
    const res = await publishPendingSignals({ now: now(), ...deadline() });
    expect(res.published).toBe(60);
    expect(sent().length).toBeGreaterThan(1);
    const tokens = new Set(
      fakeDb.tables.radarSignal.map((s) => s.publishClaimToken),
    );
    const stamps = new Set(
      fakeDb.tables.radarSignal.map((s) => s.publishSlackTs),
    );
    expect(tokens.size).toBe(sent().length);
    expect(stamps.size).toBe(sent().length);
  });

  it("a confirm DB error is retried and the rows are never released", async () => {
    readySignal(company("Example One"));
    const real = fakeDb.radarSignal.updateMany;
    let failed = 0;
    const spy = vi
      .spyOn(fakeDb.radarSignal, "updateMany")
      .mockImplementation(async (args) => {
        const data = args?.data;
        if (
          failed < 2 &&
          data &&
          typeof data === "object" &&
          !Array.isArray(data) &&
          "publishedAt" in data &&
          data.publishedAt instanceof Date
        ) {
          failed += 1;
          throw new Error("connection reset");
        }
        return real(args);
      });
    const res = await publishPendingSignals({ now: now(), ...deadline() });
    spy.mockRestore();
    expect(failed).toBe(2);
    expect(res.published).toBe(1);
    expect(fakeDb.tables.radarSignal[0]?.publishedAt).toBeInstanceOf(Date);
    expect(sent()).toHaveLength(1);
  });

  it("a publisher whose lease was reset before its sending marker does not send", async () => {
    readySignal(company("Example One"));
    readySignal(company("Example Two"));
    const real = fakeDb.radarSignal.updateManyAndReturn;
    const spy = vi
      .spyOn(fakeDb.radarSignal, "updateManyAndReturn")
      .mockImplementation(async (args) => {
        const rows = await real(args);
        // The tick's lease recovery resets one of the claimed rows meanwhile.
        const victim = fakeDb.tables.radarSignal[0];
        if (victim) {
          victim.publishClaimToken = null;
          victim.publishClaimedAt = null;
        }
        return rows;
      });
    const res = await publishPendingSignals({ now: now(), ...deadline() });
    spy.mockRestore();
    expect(res.published).toBe(0);
    expect(slackMock.sendRadarSlackMessage).not.toHaveBeenCalled();
    expect(
      fakeDb.tables.radarSignal.every((s) => s.publishSendingAt === null),
    ).toBe(true);
    expect(
      fakeDb.tables.radarSignal.every((s) => s.publishClaimToken === null),
    ).toBe(true);
  });
});

describe("lease recovery", () => {
  it("resets an expired claim without a marker; never one with a marker", async () => {
    const c = company("Example One");
    const old = new Date(Date.now() - 6 * 60_000);
    const neverSent = readySignal(c, {
      publishClaimToken: "pub_a",
      publishClaimedAt: old,
    });
    const maybeSent = readySignal(c, {
      publishClaimToken: "pub_b",
      publishClaimedAt: old,
      publishSendingAt: old,
    });
    const fresh = readySignal(c, {
      publishClaimToken: "pub_c",
      publishClaimedAt: new Date(),
    });
    const res = await recoverExpiredLeases(new Date());
    expect(res).toMatchObject({ signals: 1, unknown: 1 });
    expect(neverSent.publishClaimToken).toBeNull();
    expect(maybeSent.publishClaimToken).toBe("pub_b");
    expect(fresh.publishClaimToken).toBe("pub_c");

    await publishPendingSignals({ now: now(), ...deadline() });
    expect(neverSent.publishedAt).toBeInstanceOf(Date);
    expect(maybeSent.publishedAt).toBeNull();
  });
});

describe("publishEscalations", () => {
  it("alerts none → Hot and changes alertedTier only on success", async () => {
    const c = company("Hot Co", {
      tier: "hot",
      previousTier: "warm",
      people30d: 2,
      signals30d: 3,
    });
    slackMock.sendRadarSlackMessage.mockImplementationOnce(async () => {
      expect(c.alertedTier).toBeNull();
      expect(c.alertPendingTier).toBe("hot");
      expect(c.alertSendingAt).toBeInstanceOf(Date);
      return { ts: null };
    });
    const res = await publishEscalations({ now: now(), ...deadline() });
    expect(res.published).toBe(1);
    expect(c).toMatchObject({
      alertedTier: "hot",
      alertPendingTier: null,
      alertClaimToken: null,
      alertSendingAt: null,
    });
    expect(sent()[0]?.fallbackText).toBe("Escalation: Hot Co is now Hot");

    // No second alert for the same tier.
    await publishEscalations({ now: now(), ...deadline() });
    expect(sent()).toHaveLength(1);
    // Hot → Super alerts again.
    c.tier = "super";
    await publishEscalations({ now: now(), ...deadline() });
    expect(c.alertedTier).toBe("super");
  });

  it("not_delivered clears the claim; unknown keeps it", async () => {
    const a = company("A Co", { tier: "super" });
    slackMock.sendRadarSlackMessage.mockRejectedValueOnce(
      new RadarSlackError("revoked", "token_revoked", "not_delivered"),
    );
    await publishEscalations({ now: now(), ...deadline() });
    expect(a).toMatchObject({
      alertedTier: null,
      alertClaimToken: null,
      alertPendingTier: null,
    });

    slackMock.sendRadarSlackMessage.mockRejectedValueOnce(
      new RadarSlackError("timeout", "timeout", "unknown"),
    );
    await publishEscalations({ now: now(), ...deadline() });
    expect(a.alertedTier).toBeNull();
    expect(str(a.alertClaimToken)).toMatch(/^esc_/);
    expect(a.alertSendingAt).toBeInstanceOf(Date);
  });

  it("an expired escalation lease with a marker counts as delivered (at most once)", async () => {
    const old = new Date(Date.now() - 6 * 60_000);
    const a = company("A Co", {
      tier: "hot",
      alertClaimToken: "esc_x",
      alertPendingTier: "hot",
      alertClaimedAt: old,
      alertSendingAt: old,
    });
    const b = company("B Co", {
      tier: "hot",
      alertClaimToken: "esc_y",
      alertPendingTier: "hot",
      alertClaimedAt: old,
    });
    await recoverExpiredLeases(new Date());
    expect(a).toMatchObject({
      alertedTier: "hot",
      alertedAt: old,
      alertClaimToken: null,
    });
    expect(b).toMatchObject({ alertedTier: null, alertClaimToken: null });
  });

  it("skips excluded companies and pauses without a sender", async () => {
    company("Competitor Co", { tier: "super", excludedAs: "competitor" });
    await publishEscalations({ now: now(), ...deadline() });
    expect(slackMock.sendRadarSlackMessage).not.toHaveBeenCalled();
    settingsRow()!.slackSenderUserId = null;
    company("Hot Co", { tier: "hot" });
    expect(
      (await publishEscalations({ now: now(), ...deadline() })).paused,
    ).toBe(true);
  });
});

describe("publishScanNotice", () => {
  const part = (n: number): SlackMessage => ({
    fallbackText: `Roster refresh part ${n}`,
    blocks: [{ type: "section", text: { type: "mrkdwn", text: `part ${n}` } }],
  });

  it("a multi-part roster digest failing on part 2 resumes at part 2", async () => {
    const roster = fakeDb.seed("radarScan", {
      kind: "roster",
      trigger: "cron",
      slotKey: "roster:2026-W42",
      status: "completed",
      completedAt: new Date(),
    });
    rosterParts([part(1), part(2), part(3)]);
    slackMock.sendRadarSlackMessage
      .mockResolvedValueOnce({ ts: "1" })
      .mockRejectedValueOnce(
        new RadarSlackError("refused", "not_in_channel", "not_delivered"),
      );

    expect(await publishScanNotice(str(roster.id), deadline())).toBe("partial");
    expect(roster).toMatchObject({
      noticeParts: 1,
      noticeClaimToken: null,
      noticeSentAt: null,
    });

    expect(await publishScanNotice(str(roster.id), deadline())).toBe("sent");
    expect(sent().map((m) => m.fallbackText)).toEqual([
      "Roster refresh part 1",
      "Roster refresh part 2",
      "Roster refresh part 2",
      "Roster refresh part 3",
    ]);
    expect(roster.noticeSentAt).toBeInstanceOf(Date);
    expect(await publishScanNotice(str(roster.id), deadline())).toBe(
      "not_claimable",
    );
  });

  it("an in-flight notice part with an expired lease counts as sent", async () => {
    const roster = fakeDb.seed("radarScan", {
      kind: "roster",
      trigger: "cron",
      slotKey: "roster:2026-W43",
      status: "completed",
      completedAt: new Date(),
      noticeClaimToken: "ntc_x",
      noticeClaimedAt: new Date(Date.now() - 6 * 60_000),
      noticeSendingAt: new Date(Date.now() - 6 * 60_000),
      noticeParts: 1,
    });
    await recoverExpiredLeases(new Date());
    expect(roster).toMatchObject({
      noticeParts: 2,
      noticeClaimToken: null,
      noticeSendingAt: null,
    });
    rosterParts([part(1), part(2), part(3)]);
    expect(await publishScanNotice(str(roster.id), deadline())).toBe("sent");
    expect(sent().map((m) => m.fallbackText)).toEqual([
      "Roster refresh part 3",
    ]);
  });

  it("a clean activity scan has nothing to say; a partial one does", async () => {
    expect(await publishScanNotice(str(scan.id), deadline())).toBe("nothing");
    expect(scan.noticeSentAt).toBeInstanceOf(Date);

    const partial = fakeDb.seed("radarScan", {
      kind: "activity",
      trigger: "cron",
      slotKey: "activity:2026-10-13:pm",
      status: "partial",
      completedAt: new Date(),
      runsTotal: 2,
    });
    for (const [purpose, status, apifyStatus] of [
      ["reactions", "processed", "SUCCEEDED"],
      ["comments", "failed", "TIMED-OUT"],
    ] as const) {
      fakeDb.seed("radarApifyRun", {
        scanId: partial.id,
        purpose,
        batchNo: 1,
        actorName: "harvestapi~linkedin-profile-reactions",
        input: {},
        status,
        apifyStatus,
      });
    }
    expect(await publishScanNotice(str(partial.id), deadline())).toBe("sent");
    expect(sent()[0]?.fallbackText).toContain("partial");
    expect(JSON.stringify(sent()[0]?.blocks)).toContain(
      "comments #1 TIMED-OUT",
    );
  });

  it("a reaped roster scan: a truncated run is not a plan refusal, and is reported", async () => {
    const reaped = fakeDb.seed("radarScan", {
      kind: "roster",
      trigger: "cron",
      slotKey: "roster:2026-W45",
      status: "partial",
      completedAt: new Date(),
      runsTotal: 2,
      error: "reaped",
    });
    for (const [purpose, status, apifyStatus, error, itemCount] of [
      ["roster_sales", "processed", "SUCCEEDED", "apify_plan_limit", 25],
      ["roster_leaders", "failed", "TIMED-OUT", "apify TIMED-OUT", 0],
    ] as const) {
      fakeDb.seed("radarApifyRun", {
        scanId: reaped.id,
        purpose,
        batchNo: 1,
        actorName: "harvestapi~linkedin-company-employees",
        input: {},
        status,
        apifyStatus,
        error,
        itemCount,
        maxItems: 600,
        totalAvailable: purpose === "roster_sales" ? 365 : null,
      });
    }
    expect(await publishScanNotice(str(reaped.id), deadline())).toBe("sent");
    expect(roster.buildRosterDigestParts).not.toHaveBeenCalled();
    const text = JSON.stringify(sent()[0]?.blocks);
    expect(text).not.toContain("refused by the Apify plan");
    expect(text).toContain(
      "Roster incomplete: Apify returned 25 of 365 people (free plan caps this search at 25 per run). Upgrade Apify to load the full roster.",
    );
  });

  it("a roster scan Apify refused still gets the roster digest", async () => {
    const refused = fakeDb.seed("radarScan", {
      kind: "roster",
      trigger: "cron",
      slotKey: "roster:2026-W46",
      status: "failed",
      completedAt: new Date(),
      runsTotal: 4,
      error:
        "apify_plan_limit: Apify refused to start 4 runs (monthly usage limit)",
    });
    rosterParts([part(1)]);
    expect(await publishScanNotice(str(refused.id), deadline())).toBe("sent");
    expect(roster.buildRosterDigestParts).toHaveBeenCalledWith(str(refused.id));
    expect(sent().map((m) => m.fallbackText)).toEqual([
      "Roster refresh part 1",
    ]);
  });

  it("does not claim an active scan's notice", async () => {
    const active = fakeDb.seed("radarScan", {
      kind: "roster",
      trigger: "cron",
      slotKey: "roster:2026-W44",
      status: "running",
    });
    expect(await publishScanNotice(str(active.id), deadline())).toBe(
      "not_claimable",
    );
  });
});

function rosterParts(parts: SlackMessage[]) {
  roster.buildRosterDigestParts.mockResolvedValue(parts);
}

describe("sendSlackTestMessage", () => {
  it("needs a sender, and records the outcome", async () => {
    settingsRow()!.slackSenderUserId = null;
    expect(await sendSlackTestMessage({ email: "ops@example.com" })).toEqual({
      ok: false,
      code: "no_sender",
      delivery: "not_delivered",
    });
    settingsRow()!.slackSenderUserId = "user_example_sender";
    expect(await sendSlackTestMessage({ email: "ops@example.com" })).toEqual({
      ok: true,
    });
    expect(sent()[0]?.fallbackText).toContain("test");
    expect(settingsRow()?.lastSlackOkAt).toBeInstanceOf(Date);

    slackMock.sendRadarSlackMessage.mockRejectedValueOnce(
      new RadarSlackError("x", "not_in_channel", "not_delivered"),
    );
    expect(await sendSlackTestMessage({ email: "ops@example.com" })).toEqual({
      ok: false,
      code: "not_in_channel",
      delivery: "not_delivered",
    });
    expect(settingsRow()?.lastSlackError).toBe("not_in_channel");
  });
});

describe("publishCeoLeadUpdates", () => {
  function lead(data: FakeRow = {}): FakeRow {
    const c = company("Lead Co");
    const ceo = seedRep({ n: 9, competitorSlug: "pinecone", isCeo: true });
    const trigger = readySignal(c, {
      repId: ceo.id,
      repIsCeo: true,
      authorType: "person",
      authorName: "Priya Sample",
    });
    return fakeDb.seed("radarCeoLead", {
      competitorId: competitorId("pinecone"),
      companyId: c.id,
      ceoRepId: ceo.id,
      triggeringSignalId: trigger.id,
      ceoActedAt: new Date(Date.now() - 3_600_000),
      status: "none_found",
      repsChecked: 4,
      expiresAt: new Date(Date.now() + 29 * 86_400_000),
      ...data,
    });
  }

  it("announces each status once; a not-delivered send is released for a later run", async () => {
    const l = lead();
    slackMock.sendRadarSlackMessage.mockRejectedValueOnce(
      new RadarSlackError("not delivered", "not_in_channel", "not_delivered"),
    );
    const failed = await publishCeoLeadUpdates({ now: now(), ...deadline() });
    expect(failed).toMatchObject({ claimed: 1, released: 1, published: 0 });
    expect(l).toMatchObject({
      announcedStatus: null,
      announceClaimToken: null,
    });

    const ok = await publishCeoLeadUpdates({ now: now(), ...deadline() });
    expect(ok.published).toBe(1);
    expect(l).toMatchObject({
      announcedStatus: "none_found",
      announceClaimToken: null,
      announceSendingAt: null,
    });
    const text = JSON.stringify(sent()[1]?.blocks);
    expect(text).toContain("Lead Co");
    expect(text).toContain("4 reps checked");

    await publishCeoLeadUpdates({ now: now(), ...deadline() });
    expect(sent()).toHaveLength(2);

    // A later outcome is announced again.
    l.status = "corroborated";
    l.tierReason = "Pinecone CEO + AE Rep E. engaged here";
    await publishCeoLeadUpdates({ now: now(), ...deadline() });
    expect(sent()).toHaveLength(3);
    expect(l.announcedStatus).toBe("corroborated");
  });

  it("posts a lead only at a result, and only while its trigger is a signal", async () => {
    const l = lead({ status: "digging" });
    expect(
      (await publishCeoLeadUpdates({ now: now(), ...deadline() })).claimed,
    ).toBe(0);
    l.status = "none_found";
    const trigger = fakeDb.tables.radarSignal.find(
      (r) => r.id === l.triggeringSignalId,
    );
    if (!trigger) throw new Error("no trigger");
    Object.assign(trigger, {
      status: "excluded",
      excludedReason: "noise_congrats",
      qualityVerdict: "noise",
    });
    expect(
      (await publishCeoLeadUpdates({ now: now(), ...deadline() })).claimed,
    ).toBe(0);
    Object.assign(trigger, {
      status: "ready",
      excludedReason: null,
      qualityVerdict: "unjudged",
    });
    expect(
      (await publishCeoLeadUpdates({ now: now(), ...deadline() })).claimed,
    ).toBe(0);
    trigger.qualityVerdict = "signal";
    expect(
      (await publishCeoLeadUpdates({ now: now(), ...deadline() })).published,
    ).toBe(1);
    expect(l.announcedStatus).toBe("none_found");
  });

  it("never announces queued or expired leads, nor without a sender", async () => {
    lead({ status: "queued" });
    expect(
      (await publishCeoLeadUpdates({ now: now(), ...deadline() })).claimed,
    ).toBe(0);
    settingsRow()!.slackSenderUserId = null;
    fakeDb.tables.radarCeoLead[0]!.status = "digging";
    expect(
      (await publishCeoLeadUpdates({ now: now(), ...deadline() })).paused,
    ).toBe(true);
    expect(slackMock.sendRadarSlackMessage).not.toHaveBeenCalled();
  });

  it("lease recovery: a claim without a marker is cleared; with one it counts as sent", async () => {
    const old = new Date(Date.now() - 6 * 60_000);
    const neverSent = lead({
      announceClaimToken: "led_a",
      announcePendingStatus: "none_found",
      announceClaimedAt: old,
    });
    const res1 = await recoverExpiredLeases(new Date());
    expect(res1.ceoLeads).toBe(1);
    expect(neverSent).toMatchObject({
      announceClaimToken: null,
      announcedStatus: null,
    });

    neverSent.announceClaimToken = "led_b";
    neverSent.announcePendingStatus = "none_found";
    neverSent.announceClaimedAt = old;
    neverSent.announceSendingAt = old;
    const res2 = await recoverExpiredLeases(new Date());
    expect(res2.ceoLeads).toBe(1);
    expect(neverSent).toMatchObject({
      announceClaimToken: null,
      announcedStatus: "none_found",
    });
    await publishCeoLeadUpdates({ now: now(), ...deadline() });
    expect(slackMock.sendRadarSlackMessage).not.toHaveBeenCalled();
  });
});
