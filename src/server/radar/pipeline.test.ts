import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as ApifyModule from "~/server/clients/apify";
import type * as RadarSlackModule from "~/server/clients/radar-slack";
import type * as ConfigModule from "./config";

vi.mock("~/server/clients/db", async () => ({
  db: (await import("./testing/fake-db")).fakeDb,
}));
vi.mock("~/env", async () => (await import("./testing/harness")).envModule);
vi.mock(
  "./quality-model",
  async () => (await import("./testing/harness")).qualityModelMock,
);
vi.mock("~/server/clients/apify", async (orig) => ({
  ...(await orig<typeof ApifyModule>()),
  ...(await import("./testing/harness")).apifyMock,
}));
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

import { RadarSlackError } from "~/server/clients/radar-slack";
import { publishPendingSignals } from "./publish";
import { handleApifyWebhook, processApifyRun } from "./runs";
import { fakeDb } from "./testing/fake-db";
import {
  commentItem,
  personAuthor,
  reactionItem,
  repUrl,
  seedCompetitors,
  seedRep,
  seedSender,
  str,
} from "./testing/fixtures";
import {
  apifyMock,
  apifySim,
  deadline,
  fakeJudgeModel,
  judgeState,
  qstashMock,
  resetEnv,
  resetJudge,
  slackMock,
} from "./testing/harness";
import { runRadarTick } from "./tick";
import {
  ApifyWorld,
  ageScans,
  runScan as runWorldScan,
  scanRow,
  startScan,
} from "./testing/scan-driver";

// End-to-end orchestration over the in-memory db and a simulated Apify:
// start scan -> start runs -> webhook -> process -> advance (author
// enrichment) -> finalize -> tiers -> publish (inline: NEXT_PUBLIC_APP_URL is
// unset, so the tick self-dispatch is refused and finalize publishes
// in-process). Only posts written by a PERSON count, so the rep engages with
// a technical person at Example AI Labs.

const AUTHOR = personAuthor(1, "Staff ML Engineer at Example AI Labs");

let world: ApifyWorld;

const runScan = () => runWorldScan(world);

function digestSends() {
  return slackMock.sendRadarSlackMessage.mock.calls.filter(([, m]) =>
    m.fallbackText.startsWith("Competitor Radar:"),
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  fakeDb.reset();
  apifySim.reset();
  apifySim.install();
  resetEnv();
  qstashMock.isQstashEnabled.mockReturnValue(false);
  slackMock.sendRadarSlackMessage.mockResolvedValue({
    ts: "1700000000.000100",
  });
  resetJudge();
  world = new ApifyWorld();
  seedCompetitors();
  seedSender();
  seedRep({ n: 1, competitorSlug: "pinecone", baselineDone: true });
  world.setPerson(1, {
    title: "Staff ML Engineer",
    companyName: "Example AI Labs",
    companySlug: "example-ai-labs",
  });
  world.setActivity(repUrl(1), "reactions", [
    reactionItem({
      id: "7100000000000000001",
      profile: repUrl(1),
      author: AUTHOR,
    }),
  ]);
  world.setActivity(repUrl(1), "comments", [
    commentItem({
      id: "7200000000000000001",
      profile: repUrl(1),
      author: AUTHOR,
    }),
  ]);
});

describe("activity scan pipeline: signal quality (4.9)", () => {
  const JOB_POST =
    "I'm happy to share that I'm starting a new position as Solutions Architect at Example AI Labs!";

  it("a job-change post is noise: stored with the reason, never tiered, judged or posted", async () => {
    world.setActivity(repUrl(1), "reactions", [
      reactionItem({
        id: "7100000000000000001",
        profile: repUrl(1),
        author: AUTHOR,
        postText: JOB_POST,
      }),
    ]);
    world.setActivity(repUrl(1), "comments", [
      commentItem({
        id: "7200000000000000001",
        profile: repUrl(1),
        author: AUTHOR,
        postText: JOB_POST,
        text: "Congrats! 🎉",
      }),
    ]);
    const judge = fakeJudgeModel();
    judgeState.model = judge;
    const scanId = await runScan();

    expect(scanRow(scanId).status).toBe("completed");
    const signals = fakeDb.tables.radarSignal;
    expect(signals).toHaveLength(2);
    for (const s of signals) {
      expect(s).toMatchObject({
        status: "excluded",
        excludedReason: "noise_job_change",
        qualityVerdict: "noise",
        qualitySource: "rule",
        publishedAt: null,
      });
    }
    expect(judge.prompts).toHaveLength(0);
    expect(digestSends()).toHaveLength(0);
    const company = fakeDb.tables.radarCompany.find(
      (c) => c.universalName === "example-ai-labs",
    );
    expect(company?.tier).toBeNull();
    expect(scanRow(scanId).signalsReady).toBe(0);
  });

  it("the judge sees a post once for every action on it; its noise verdict is never posted", async () => {
    world.setActivity(repUrl(1), "reactions", [
      reactionItem({
        id: "7100000000000000001",
        profile: repUrl(1),
        author: AUTHOR,
        postId: "8300000000000000001",
      }),
    ]);
    world.setActivity(repUrl(1), "comments", [
      commentItem({
        id: "7200000000000000001",
        profile: repUrl(1),
        author: AUTHOR,
        postId: "8300000000000000001",
        text: "Would love to compare notes on your retrieval stack.",
      }),
    ]);
    const judge = fakeJudgeModel(() => ({
      verdict: "noise",
      reason: "Peer chatter, no buying intent",
      strength: 1,
    }));
    judgeState.model = judge;
    await runScan();

    expect(judge.prompts).toHaveLength(1);
    expect(judge.prompts[0]).toContain("Would love to compare notes");
    expect(fakeDb.tables.radarPostVerdict).toHaveLength(1);
    for (const s of fakeDb.tables.radarSignal) {
      expect(s).toMatchObject({
        status: "excluded",
        excludedReason: "noise_llm",
        qualityReason: "Peer chatter, no buying intent",
        qualitySource: "llm",
      });
    }
    expect(digestSends()).toHaveLength(0);
  });

  it("without a judge model, undecided rows stay unjudged and unposted; the next tick judges and posts them", async () => {
    judgeState.model = null;
    const scanId = await runScan();
    expect(scanRow(scanId).status).toBe("completed");
    for (const s of fakeDb.tables.radarSignal) {
      expect(s).toMatchObject({
        status: "ready",
        qualityVerdict: "unjudged",
        qualityReason: "No judge model configured",
        publishedAt: null,
      });
    }
    expect(digestSends()).toHaveLength(0);
    const company = () =>
      fakeDb.tables.radarCompany.find(
        (c) => c.universalName === "example-ai-labs",
      );
    expect(company()?.tier).toBeNull();

    judgeState.model = fakeJudgeModel();
    await runRadarTick({ source: "cron", ...deadline() });
    for (const s of fakeDb.tables.radarSignal) {
      expect(s).toMatchObject({
        status: "ready",
        qualityVerdict: "signal",
        qualityStrength: 2,
        qualitySource: "llm",
      });
      expect(s.publishedAt).toBeInstanceOf(Date);
    }
    expect(digestSends()).toHaveLength(1);
    expect(JSON.stringify(digestSends()[0]?.[1].blocks)).toContain(
      "Strength ●●○ Solid",
    );
    expect(company()?.tier).toBe("warm");

    // Nothing left to do: a later tick neither judges nor posts again.
    await runRadarTick({ source: "cron", ...deadline() });
    expect(digestSends()).toHaveLength(1);
  });
});

describe("activity scan pipeline", () => {
  it("ingests, tiers and publishes new signals once", async () => {
    const scanId = await runScan();

    const scan = scanRow(scanId);
    expect(scan.status).toBe("completed");
    expect(scan.signalsInserted).toBe(2);
    expect(scan.tiersAsOf).toBeInstanceOf(Date);
    const signals = fakeDb.tables.radarSignal;
    expect(signals).toHaveLength(2);
    expect(signals.every((s) => s.status === "ready")).toBe(true);
    expect(signals.every((s) => s.publishedAt instanceof Date)).toBe(true);
    expect(digestSends()).toHaveLength(1);
    const company = fakeDb.tables.radarCompany.find(
      (c) => c.universalName === "example-ai-labs",
    );
    expect(company?.tier).toBe("warm");
    expect(scan.signalsPublished).toBe(2);
  });

  it("a second identical scan inserts 0 and publishes 0", async () => {
    await runScan();
    const sendsAfterFirst = slackMock.sendRadarSlackMessage.mock.calls.length;
    ageScans(60);

    const second = await runScan();

    expect(scanRow(second).signalsInserted).toBe(0);
    expect(scanRow(second).signalsPublished).toBe(0);
    expect(fakeDb.tables.radarSignal).toHaveLength(2);
    // No digest, no escalation, and a clean scan has no notice.
    expect(slackMock.sendRadarSlackMessage.mock.calls.length).toBe(
      sendsAfterFirst,
    );
  });

  it("a webhook delivered twice is processed once", async () => {
    const scanId = await startScan();
    apifySim.completeAll((run) => world.itemsFor(run));
    const row = fakeDb.tables.radarApifyRun.find(
      (r) => r.scanId === scanId && r.purpose === "reactions",
    );
    if (!row) throw new Error("no reactions run");
    const payload = {
      radarRunId: str(row.id),
      apifyRunId: str(row.apifyRunId),
      status: "SUCCEEDED",
      datasetId: null,
      eventType: "ACTOR.RUN.SUCCEEDED",
    };

    // Two deliveries at the same moment, then a late duplicate.
    const [a, b] = await Promise.all([
      handleApifyWebhook(payload).then(() =>
        processApifyRun(str(row.id), { source: "webhook", ...deadline() }),
      ),
      handleApifyWebhook(payload).then(() =>
        processApifyRun(str(row.id), { source: "webhook", ...deadline() }),
      ),
    ]);
    const late = await processApifyRun(str(row.id), {
      source: "webhook",
      ...deadline(),
    });

    expect([a, b].sort()).toEqual(["not_claimable", "processed"]);
    expect(late).toBe("not_claimable");
    const datasetReads = apifyMock.getDatasetItems.mock.calls.filter(
      ([dataset]) =>
        dataset ===
        fakeDb.tables.radarApifyRun.find((r) => r.id === row.id)?.datasetId,
    );
    expect(datasetReads).toHaveLength(1);
    expect(
      fakeDb.tables.radarSignal.filter((s) => s.kind === "reaction"),
    ).toHaveLength(1);
    expect(scanRow(scanId).signalsInserted).toBe(1);
  });

  it("a Slack failure leaves signals unpublished and the next run publishes them", async () => {
    slackMock.sendRadarSlackMessage.mockRejectedValueOnce(
      new RadarSlackError("not delivered", "not_in_channel", "not_delivered"),
    );

    await runScan();

    expect(slackMock.sendRadarSlackMessage).toHaveBeenCalledTimes(1); // no retry in the same run
    for (const s of fakeDb.tables.radarSignal) {
      expect(s.publishedAt).toBeNull();
      expect(s.publishClaimToken).toBeNull();
      expect(s.publishSendingAt).toBeNull();
      expect(s.publishableAt).toBeInstanceOf(Date);
    }
    const settings = fakeDb.tables.radarSettings[0];
    expect(settings?.lastSlackError).toBe("not_in_channel");

    // The next tick's publish step.
    const next = await publishPendingSignals({
      now: new Date(),
      ...deadline(),
    });

    expect(next.published).toBe(2);
    expect(
      fakeDb.tables.radarSignal.every((s) => s.publishedAt instanceof Date),
    ).toBe(true);
    expect(digestSends()).toHaveLength(2);
    expect(fakeDb.tables.radarSettings[0]?.lastSlackOkAt).toBeInstanceOf(Date);
  });

  it("a new signal on an already-known account is still published", async () => {
    await runScan();
    expect(digestSends()).toHaveLength(1);
    ageScans(60);
    world.setActivity(repUrl(1), "reactions", [
      reactionItem({
        id: "7100000000000000001",
        profile: repUrl(1),
        author: AUTHOR,
      }),
      reactionItem({
        id: "7100000000000000002",
        profile: repUrl(1),
        author: AUTHOR,
      }),
    ]);

    const second = await runScan();

    expect(scanRow(second).signalsInserted).toBe(1);
    expect(digestSends()).toHaveLength(2);
    const lastDigest = digestSends()[1]?.[1];
    expect(lastDigest?.fallbackText).toContain("1 new signal");
    const fresh = fakeDb.tables.radarSignal.find(
      (s) => s.externalId === "7100000000000000002",
    );
    expect(fresh?.publishedAt).toBeInstanceOf(Date);
    expect(scanRow(second).signalsPublished).toBe(1);
  });

  it("a company-page post counts nowhere: excluded, no tier, nothing posted", async () => {
    world.setActivity(repUrl(1), "reactions", [
      reactionItem({
        id: "7100000000000000009",
        profile: repUrl(1),
        author: {
          type: "company",
          slug: "example-news-co",
          name: "Example News Co",
        },
      }),
    ]);
    world.setActivity(repUrl(1), "comments", []);

    const scanId = await runScan();

    const [signal] = fakeDb.tables.radarSignal;
    expect(signal).toMatchObject({
      status: "excluded",
      excludedReason: "company_page_post",
      authorType: "company",
    });
    const page = fakeDb.tables.radarCompany.find(
      (c) => c.universalName === "example-news-co",
    );
    expect(page?.tier).toBeNull();
    expect(digestSends()).toHaveLength(0);
    expect(scanRow(scanId).signalsExcluded).toBe(1);
  });

  it("baseline signals are stored and tiered but never posted one by one", async () => {
    fakeDb.tables.radarRepMonitor.length = 0; // rep 1's first scan
    const scanId = await runScan();

    const signals = fakeDb.tables.radarSignal;
    expect(signals.every((s) => s.isBaseline === true)).toBe(true);
    expect(signals.every((s) => s.publishableAt === null)).toBe(true);
    expect(digestSends()).toHaveLength(0);
    expect(scanRow(scanId).baselineSignals).toBe(2);
    // The baseline notice goes out instead, and the monitors are now set.
    const notices = slackMock.sendRadarSlackMessage.mock.calls.filter(([, m]) =>
      m.fallbackText.includes("baseline"),
    );
    expect(notices).toHaveLength(1);
    expect(fakeDb.tables.radarRepMonitor).toHaveLength(2);
  });
});
