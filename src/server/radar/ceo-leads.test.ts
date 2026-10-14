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

import { corroborationReason, countsForCeoLead } from "./ceo-leads";
import { RADAR_CEO_LEADS } from "./config";
import { publishCeoLeadUpdates, publishEscalations } from "./publish";
import { handleApifyWebhook, processApifyRun } from "./runs";
import { fakeDb, type FakeRow } from "./testing/fake-db";
import {
  commentItem,
  competitorId,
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
  qstashMock,
  resetEnv,
  slackMock,
} from "./testing/harness";
import {
  ApifyWorld,
  ageScans,
  driveScan,
  runScan,
  runsOf,
  scanRow,
  startScan,
} from "./testing/scan-driver";
import type { JsonValue } from "./types";

// CEO lead + dig (docs/competitor-radar.md 4.8), end to end over the
// in-memory db and the simulated Apify. Pinecone's CEO (rep 1) and an AE
// (rep 2) are monitored; author 1 is a Staff ML Engineer at Acme Example.

const DAY = 86_400_000;
const ACME = { companyName: "Acme Example", companySlug: "acme-example" };
const AUTHOR_1 = personAuthor(1, "Staff ML Engineer at Acme Example");
const AUTHOR_2 = personAuthor(2, "Senior Data Engineer at Acme Example");
const AUTHOR_3 = personAuthor(3, "Platform Engineer at Other Example");

let world: ApifyWorld;
let ceo: FakeRow;
let ae: FakeRow;

function sends(prefix: string) {
  return slackMock.sendRadarSlackMessage.mock.calls.filter(([, m]) =>
    m.fallbackText.startsWith(prefix),
  );
}

function isDig(r: FakeRow): boolean {
  return typeof r.purpose === "string" && r.purpose.startsWith("dig_");
}

function leads() {
  return fakeDb.tables.radarCeoLead;
}

function company(slug: string) {
  return fakeDb.tables.radarCompany.find((c) => c.universalName === slug);
}

function ceoLikes(author = AUTHOR_1, id = "7100000000000000001") {
  world.setActivity(repUrl(1), "reactions", [
    reactionItem({ id, profile: repUrl(1), author }),
  ]);
}

function seedAcme(): FakeRow {
  return fakeDb.seed("radarCompany", {
    name: "Acme Example",
    universalName: "acme-example",
  });
}

// A stored AE engagement, judged signal, with a technical person at the
// company.
function seedAeEngagement(company: FakeRow, actedAt: Date): FakeRow {
  const person = fakeDb.seed("radarPerson", {
    personKey: "id:ACoAAExampleEngineer0002",
    name: "Morgan Example",
    title: "Staff Data Engineer",
    companyId: company.id,
    enrichStatus: "enriched",
    isTechnical: true,
  });
  return fakeDb.seed("radarSignal", {
    repId: ae.id,
    competitorId: competitorId("pinecone"),
    kind: "comment",
    externalId: "7200000000000000902",
    postUrl: "https://www.linkedin.com/posts/example-post-902",
    actionUrl: "https://www.linkedin.com/posts/example-post-902",
    actedAt,
    authorType: "person",
    authorPersonId: person.id,
    companyId: company.id,
    status: "ready",
    qualityVerdict: "signal",
    isBaseline: true,
    firstSeenScanId: "scan_earlier",
    firstSeenAt: actedAt,
  });
}

// driveScan with a chosen Apify outcome per run: (status, items) for each
// RUNNING simulated run, from its input.
async function driveScanWith(
  scanId: string,
  outcome: (run: { actorName: string; input: Record<string, JsonValue> }) => {
    status: "SUCCEEDED" | "FAILED" | "TIMED-OUT";
    items: JsonValue[];
  },
): Promise<void> {
  for (let round = 0; round < 12; round++) {
    for (const run of apifySim.runs.values()) {
      if (run.status !== "RUNNING") continue;
      const o = outcome(run);
      apifySim.complete(run.id, o.items, o.status);
    }
    const live = runsOf(scanId).filter(
      (r) =>
        r.apifyRunId && (r.status === "running" || r.status === "starting"),
    );
    if (live.length === 0) return;
    for (const row of live) {
      await handleApifyWebhook({
        radarRunId: str(row.id),
        apifyRunId: str(row.apifyRunId),
        status: "SUCCEEDED",
        datasetId: null,
        eventType: "ACTOR.RUN.SUCCEEDED",
      });
      await processApifyRun(str(row.id), { source: "webhook", ...deadline() });
    }
  }
  throw new Error(`scan ${scanId} did not settle`);
}

function isDigInput(input: Record<string, JsonValue>): boolean {
  return input.postedLimit === RADAR_CEO_LEADS.digPostedLimit;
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
  world = new ApifyWorld();
  seedCompetitors();
  seedSender();
  ceo = seedRep({
    n: 1,
    competitorSlug: "pinecone",
    role: "ceo_founder",
    isCeo: true,
    baselineDone: true,
  });
  ae = seedRep({ n: 2, competitorSlug: "pinecone", baselineDone: true });
  world.setPerson(1, { title: "Staff ML Engineer", ...ACME });
  world.setPerson(2, { title: "Senior Data Engineer", ...ACME });
  world.setPerson(3, {
    title: "Platform Engineer",
    companyName: "Other Example",
    companySlug: "other-example",
  });
});

describe("CEO lead rules (pure)", () => {
  it("only person posts that count (ready AND judged signal) count", () => {
    const base = {
      repIsCeo: true,
      authorType: "person",
      authorPersonId: "p1",
      companyId: "c1",
      status: "ready",
      qualityVerdict: "signal",
    };
    expect(countsForCeoLead(base)).toBe(true);
    // Excluded rows never count, non-technical authors and noise included.
    expect(
      countsForCeoLead({ ...base, status: "excluded", qualityVerdict: null }),
    ).toBe(false);
    expect(
      countsForCeoLead({
        ...base,
        status: "excluded",
        qualityVerdict: "noise",
      }),
    ).toBe(false);
    // Ready but not judged signal (yet).
    for (const qualityVerdict of [null, "unjudged", "noise"]) {
      expect(countsForCeoLead({ ...base, qualityVerdict })).toBe(false);
    }
    expect(
      countsForCeoLead({
        ...base,
        authorType: "company",
        authorPersonId: null,
      }),
    ).toBe(false);
    expect(countsForCeoLead({ ...base, status: "pending_enrichment" })).toBe(
      false,
    );
  });

  it("names the corroborating rep in the Super reason", () => {
    expect(
      corroborationReason("Pinecone", [{ name: "Jane Doe", roleLabel: "AE" }]),
    ).toBe("Pinecone CEO + AE Jane D. engaged here");
    expect(
      corroborationReason("Pinecone", [
        { name: "Jane Doe", roleLabel: "AE" },
        { name: "Sam Roe", roleLabel: null },
      ]),
    ).toBe("Pinecone CEO + AE Jane D. and 1 more rep engaged here");
  });
});

describe("CEO lead + dig", () => {
  it("a CEO like on a person's post opens a lead, digs, finds nothing: none_found, not Super, dig rows never posted", async () => {
    ceoLikes();
    // The dig finds the AE engaging elsewhere only.
    world.setActivity(
      repUrl(2),
      "reactions",
      [
        reactionItem({
          id: "7100000000000000301",
          profile: repUrl(2),
          author: AUTHOR_3,
        }),
      ],
      { dig: true },
    );

    const scanId = await runScan(world);

    const scan = scanRow(scanId);
    expect(scan.status).toBe("completed");
    expect(scan).toMatchObject({ digsStarted: 1, digSignals: 1 });
    expect(scan.signalsInserted).toBe(1); // the CEO's like only

    const digRuns = runsOf(scanId).filter((r) => isDig(r));
    expect(digRuns.map((r) => r.purpose).sort()).toEqual([
      "dig_comments",
      "dig_reactions",
    ]);
    for (const r of digRuns) {
      expect(r).toMatchObject({
        isBaseline: true,
        competitorId: competitorId("pinecone"),
        repIds: [ae.id],
        status: "processed",
      });
      expect(r.input).toMatchObject({
        profiles: [repUrl(2)],
        maxItems: 50,
        postedLimit: "3months",
      });
    }

    const [lead] = leads();
    expect(leads()).toHaveLength(1);
    expect(lead).toMatchObject({
      status: "none_found",
      competitorId: competitorId("pinecone"),
      companyId: company("acme-example")?.id,
      ceoRepId: ceo.id,
      repsChecked: 1,
      digScanId: scanId,
      digAttempts: 1,
      announcedStatus: "none_found",
    });
    expect(lead?.lastDigAt).toBeInstanceOf(Date);
    expect(lead?.digRunIds).toHaveLength(2);

    // The CEO's own like is tiered like any signal: Warm, never Super.
    expect(company("acme-example")?.tier).toBe("warm");
    expect(sends("Escalation")).toHaveLength(0);

    // The dig's row is stored (and its author enriched) but never posted.
    const digRow = fakeDb.tables.radarSignal.find(
      (s) => s.externalId === "7100000000000000301",
    );
    expect(digRow).toMatchObject({
      isBaseline: true,
      status: "ready",
      publishableAt: null,
      publishedAt: null,
    });
    expect(company("other-example")?.tier).toBe("warm");
    const digest = sends("Competitor Radar:");
    expect(digest).toHaveLength(1);
    expect(digest[0]?.[1].fallbackText).toContain("1 new signal");
    expect(sends("CEO leads")).toHaveLength(1);

    // A later scan brings a regular AE engagement at Acme: Super, one
    // alert, and no new dig spend.
    ageScans(60);
    world.setActivity(repUrl(2), "reactions", [
      reactionItem({
        id: "7100000000000000201",
        profile: repUrl(2),
        author: AUTHOR_2,
      }),
    ]);
    const second = await runScan(world);

    expect(runsOf(second).filter((r) => isDig(r))).toHaveLength(0);
    expect(leads()[0]).toMatchObject({
      status: "corroborated",
      tierReason: "Pinecone CEO + AE Rep E. engaged here",
      announcedStatus: "corroborated",
    });
    expect(company("acme-example")).toMatchObject({
      tier: "super",
      tierReason: "Pinecone CEO + AE Rep E. engaged here",
      alertedTier: "super",
    });
    expect(sends("Escalation: Acme Example is now Super")).toHaveLength(1);
    expect(sends("CEO leads")).toHaveLength(2);

    // The next publish pass sends nothing again.
    await publishEscalations({ now: new Date(), ...deadline() });
    await publishCeoLeadUpdates({ now: new Date(), ...deadline() });
    expect(sends("Escalation")).toHaveLength(1);
    expect(sends("CEO leads")).toHaveLength(2);
  });

  it("a CEO like on a company-page post opens no lead and counts nowhere", async () => {
    world.setActivity(repUrl(1), "reactions", [
      reactionItem({
        id: "7100000000000000002",
        profile: repUrl(1),
        author: {
          type: "company",
          slug: "chain-example",
          name: "Chain Example",
        },
      }),
    ]);

    const scanId = await runScan(world);

    expect(fakeDb.tables.radarSignal[0]).toMatchObject({
      repIsCeo: true,
      status: "excluded",
      excludedReason: "company_page_post",
    });
    expect(leads()).toHaveLength(0);
    expect(scanRow(scanId).digsStarted).toBe(0);
    expect(company("chain-example")?.tier).toBeNull();
    expect(slackMock.sendRadarSlackMessage).not.toHaveBeenCalled();
  });

  it("an already-stored rep engagement judged signal corroborates without a dig: Super and exactly one alert", async () => {
    const acme = fakeDb.seed("radarCompany", {
      name: "Acme Example",
      universalName: "acme-example",
    });
    const marketer = fakeDb.seed("radarPerson", {
      personKey: "id:ACoAAExampleEngineer0001",
      name: "Morgan Example",
      title: "Principal Data Engineer",
      companyId: acme.id,
      enrichStatus: "enriched",
      isTechnical: true,
    });
    const fortyDaysAgo = new Date(Date.now() - 40 * DAY);
    fakeDb.seed("radarSignal", {
      repId: ae.id,
      competitorId: competitorId("pinecone"),
      kind: "comment",
      externalId: "7200000000000000901",
      postUrl: "https://www.linkedin.com/posts/example-post-901",
      actionUrl: "https://www.linkedin.com/posts/example-post-901",
      actedAt: fortyDaysAgo,
      authorType: "person",
      authorPersonId: marketer.id,
      companyId: acme.id,
      status: "ready",
      qualityVerdict: "signal",
      isBaseline: true,
      firstSeenScanId: "scan_earlier",
      firstSeenAt: fortyDaysAgo,
    });
    ceoLikes();

    const scanId = await runScan(world);

    expect(scanRow(scanId).digsStarted).toBe(0);
    expect(runsOf(scanId).filter((r) => isDig(r))).toHaveLength(0);
    expect(leads()[0]).toMatchObject({
      status: "corroborated",
      digAttempts: 0,
      tierReason: "Pinecone CEO + AE Rep E. engaged here",
    });
    expect(leads()[0]?.corroboratingSignalIds).toHaveLength(1);
    expect(acme).toMatchObject({ tier: "super", alertedTier: "super" });
    expect(sends("Escalation: Acme Example is now Super")).toHaveLength(1);

    await publishEscalations({ now: new Date(), ...deadline() });
    expect(sends("Escalation")).toHaveLength(1);
  });

  it("the dig cooldown blocks a second dig for the same competitor and account", async () => {
    const acme = fakeDb.seed("radarCompany", {
      name: "Acme Example",
      universalName: "acme-example",
    });
    fakeDb.seed("radarCeoLead", {
      competitorId: competitorId("pinecone"),
      companyId: acme.id,
      ceoRepId: ceo.id,
      ceoActedAt: new Date(Date.now() - 45 * DAY),
      status: "expired",
      expiresAt: new Date(Date.now() - DAY),
      lastDigAt: new Date(Date.now() - 10 * DAY),
      digAttempts: 1,
    });
    ceoLikes();

    const scanId = await runScan(world);

    expect(scanRow(scanId).digsStarted).toBe(0);
    expect(runsOf(scanId).filter((r) => isDig(r))).toHaveLength(0);
    expect(leads()).toHaveLength(1);
    expect(leads()[0]).toMatchObject({
      status: "none_found",
      digSkipReason: "cooldown",
      repsChecked: 1,
    });
    expect(acme.tier).toBe("warm");
  });

  it("respects maxDigsPerScan: the second competitor's lead waits for the next scan", async () => {
    fakeDb.tables.radarSettings[0] = {
      ...(fakeDb.tables.radarSettings[0] ?? {}),
      maxDigsPerScan: 1,
    };
    seedRep({
      n: 11,
      competitorSlug: "qdrant",
      role: "ceo_founder",
      isCeo: true,
      baselineDone: true,
    });
    seedRep({ n: 12, competitorSlug: "qdrant", baselineDone: true });
    ceoLikes();
    world.setActivity(repUrl(11), "reactions", [
      reactionItem({
        id: "7100000000000001101",
        profile: repUrl(11),
        author: AUTHOR_1,
      }),
    ]);

    const scanId = await runScan(world);

    expect(scanRow(scanId).digsStarted).toBe(1);
    const statuses = leads().map((l) => [
      l.competitorId,
      l.status,
      l.digSkipReason,
    ]);
    expect(statuses).toEqual(
      expect.arrayContaining([
        [competitorId("pinecone"), "none_found", null],
        [competitorId("qdrant"), "queued", "max_digs"],
      ]),
    );
    // Two competitors engaged with Acme: Super through the unchanged rule.
    expect(company("acme-example")?.tier).toBe("super");

    ageScans(60);
    const next = await runScan(world);
    expect(scanRow(next).digsStarted).toBe(1);
    expect(
      leads().find((l) => l.competitorId === competitorId("qdrant"))?.status,
    ).toBe("none_found");
  });

  it("respects the per-scan dig budget: reps beyond it are not pulled", async () => {
    fakeDb.tables.radarSettings[0] = {
      ...(fakeDb.tables.radarSettings[0] ?? {}),
      digBudgetUsd: 0.25, // one rep at 50 items x 2 kinds x $0.002
    };
    seedRep({ n: 3, competitorSlug: "pinecone", baselineDone: true });
    seedRep({ n: 4, competitorSlug: "pinecone", baselineDone: true });
    ceoLikes();

    const scanId = await runScan(world);

    const digRuns = runsOf(scanId).filter((r) => isDig(r));
    expect(digRuns).toHaveLength(2);
    for (const r of digRuns) {
      expect(r.repIds).toHaveLength(1);
      expect(Number(r.maxChargeUsd)).toBeLessThanOrEqual(0.25);
    }
    expect(leads()[0]).toMatchObject({ status: "none_found", repsChecked: 1 });
  });

  it("a dig run's duplicate webhook is processed once; the lead is posted only at its result, never while digging", async () => {
    ceoLikes();
    world.setActivity(
      repUrl(2),
      "reactions",
      [
        reactionItem({
          id: "7100000000000000401",
          profile: repUrl(2),
          author: AUTHOR_3,
        }),
      ],
      { dig: true },
    );
    const scanId = await startScan();

    // Process everything except the dig runs.
    let digRow: FakeRow | undefined;
    for (let round = 0; round < 6 && !digRow; round++) {
      apifySim.completeAll((run) => world.itemsFor(run));
      for (const row of runsOf(scanId)) {
        if (isDig(row)) continue;
        if (row.status !== "running" || !row.apifyRunId) continue;
        await handleApifyWebhook({
          radarRunId: str(row.id),
          apifyRunId: str(row.apifyRunId),
          status: "SUCCEEDED",
          datasetId: null,
          eventType: "ACTOR.RUN.SUCCEEDED",
        });
        await processApifyRun(str(row.id), {
          source: "webhook",
          ...deadline(),
        });
      }
      digRow = runsOf(scanId).find(
        (r) => r.purpose === "dig_reactions" && r.apifyRunId,
      );
    }
    if (!digRow) throw new Error("no dig run started");
    expect(leads()[0]?.status).toBe("digging");

    // A tick's publish step while the dig is in flight posts nothing: a
    // lead is posted only once it reaches a result.
    await publishCeoLeadUpdates({ now: new Date(), ...deadline() });
    expect(sends("CEO leads")).toHaveLength(0);
    expect(leads()[0]?.announcedStatus).toBeNull();

    apifySim.completeAll((run) => world.itemsFor(run));
    const payload = {
      radarRunId: str(digRow.id),
      apifyRunId: str(digRow.apifyRunId),
      status: "SUCCEEDED",
      datasetId: null,
      eventType: "ACTOR.RUN.SUCCEEDED",
    };
    const [a, b] = await Promise.all([
      handleApifyWebhook(payload).then(() =>
        processApifyRun(str(digRow.id), { source: "webhook", ...deadline() }),
      ),
      handleApifyWebhook(payload).then(() =>
        processApifyRun(str(digRow.id), { source: "webhook", ...deadline() }),
      ),
    ]);
    const late = await processApifyRun(str(digRow.id), {
      source: "webhook",
      ...deadline(),
    });

    expect([a, b].sort()).toEqual(["not_claimable", "processed"]);
    expect(late).toBe("not_claimable");
    const datasetId = fakeDb.tables.radarApifyRun.find(
      (r) => r.id === digRow.id,
    )?.datasetId;
    expect(
      apifyMock.getDatasetItems.mock.calls.filter(([d]) => d === datasetId),
    ).toHaveLength(1);
    expect(
      fakeDb.tables.radarSignal.filter(
        (s) => s.externalId === "7100000000000000401",
      ),
    ).toHaveLength(1);

    await driveScan(scanId, world);
    expect(scanRow(scanId)).toMatchObject({
      status: "completed",
      digSignals: 1,
    });
    expect(leads()[0]).toMatchObject({
      status: "none_found",
      announcedStatus: "none_found",
    });
    expect(sends("CEO leads")).toHaveLength(1);
  });
});

describe("CEO lead review fixes", () => {
  it("a corroborated lead lapses once its rep engagements leave the window, even while the CEO keeps engaging", async () => {
    const acme = seedAcme();
    // The only AE engagement is 155 days old (corroborated the lead at
    // T0 when it was 85 days old).
    const old = seedAeEngagement(acme, new Date(Date.now() - 155 * DAY));
    acme.tier = "super";
    acme.tierReason = "Pinecone CEO + AE Rep E. engaged here";
    fakeDb.seed("radarCeoLead", {
      competitorId: competitorId("pinecone"),
      companyId: acme.id,
      ceoRepId: ceo.id,
      ceoActedAt: new Date(Date.now() - 25 * DAY),
      status: "corroborated",
      expiresAt: new Date(Date.now() + 5 * DAY),
      lastDigAt: new Date(Date.now() - 70 * DAY),
      digAttempts: 1,
      corroboratingSignalIds: [old.id],
      corroboratedAt: new Date(Date.now() - 70 * DAY),
      tierReason: "Pinecone CEO + AE Rep E. engaged here",
      announcedStatus: "corroborated",
    });
    // T+70: the CEO likes another Acme post.
    ceoLikes();

    const scanId = await runScan(world);

    expect(runsOf(scanId).filter((r) => isDig(r))).toHaveLength(0);
    expect(leads()[0]).toMatchObject({
      status: "none_found",
      tierReason: null,
      corroboratingSignalIds: [],
      corroboratedAt: null,
    });
    expect(acme.tier).toBe("warm");
    expect(acme.tierReason).not.toContain("CEO");
    expect(sends("Escalation")).toHaveLength(0);
  });

  it("a lead is watched only while its CEO engagement can make the account Super (new lead: expiresAt capped)", async () => {
    const actedAt = new Date(Date.now() - 29 * DAY);
    world.setActivity(repUrl(1), "reactions", [
      reactionItem({
        id: "7100000000000000011",
        profile: repUrl(1),
        author: AUTHOR_1,
        actedAt,
      }),
    ]);

    await runScan(world);

    const [lead] = leads();
    expect(lead?.ceoActedAt).toEqual(actedAt);
    expect(lead?.status).toBe("none_found");
    const expiresAt = lead?.expiresAt;
    if (!(expiresAt instanceof Date)) throw new Error("no expiresAt");
    expect(expiresAt.getTime()).toBe(actedAt.getTime() + 30 * DAY);
  });

  it("a legacy lead watched past its CEO window is expired, never announced as Super", async () => {
    const acme = seedAcme();
    fakeDb.seed("radarCeoLead", {
      competitorId: competitorId("pinecone"),
      companyId: acme.id,
      ceoRepId: ceo.id,
      ceoActedAt: new Date(Date.now() - 31 * DAY),
      status: "none_found",
      expiresAt: new Date(Date.now() + 2 * DAY),
      lastDigAt: new Date(Date.now() - 28 * DAY),
      digAttempts: 1,
      announcedStatus: "none_found",
    });
    // Day 31: an AE engagement with an Acme engineer.
    world.setActivity(repUrl(2), "reactions", [
      reactionItem({
        id: "7100000000000000211",
        profile: repUrl(2),
        author: AUTHOR_2,
      }),
    ]);

    await runScan(world);

    expect(leads()[0]?.status).toBe("expired");
    expect(acme.tier).toBe("warm");
    expect(sends("CEO leads")).toHaveLength(0);
    expect(sends("Escalation")).toHaveLength(0);
  });

  it("a second lead of the same competitor soon after a dig does not re-dig the same reps", async () => {
    ceoLikes();
    const first = await runScan(world);
    expect(runsOf(first).filter((r) => isDig(r))).toHaveLength(2);

    ageScans(60);
    ceoLikes(AUTHOR_3, "7100000000000000003");
    const second = await runScan(world);

    expect(runsOf(second).filter((r) => isDig(r))).toHaveLength(0);
    expect(scanRow(second).digsStarted).toBe(0);
    const other = leads().find(
      (l) => l.companyId === company("other-example")?.id,
    );
    expect(other).toMatchObject({
      status: "none_found",
      digSkipReason: "competitor_recently_dug",
      repsChecked: 1,
      digAttempts: 0,
    });
  });

  it("dig runs that fail after storing their items complete the dig: none_found, no retry dig", async () => {
    ceoLikes();
    world.setActivity(
      repUrl(2),
      "reactions",
      [
        reactionItem({
          id: "7100000000000000501",
          profile: repUrl(2),
          author: AUTHOR_3,
        }),
      ],
      { dig: true },
    );
    const scanId = await startScan();
    await driveScanWith(scanId, (run) => ({
      status: isDigInput(run.input) ? "TIMED-OUT" : "SUCCEEDED",
      items: world.itemsFor(run),
    }));

    const digRuns = runsOf(scanId).filter((r) => isDig(r));
    expect(digRuns.map((r) => r.status)).toEqual(["failed", "failed"]);
    expect(
      fakeDb.tables.radarSignal.some(
        (s) => s.externalId === "7100000000000000501",
      ),
    ).toBe(true);
    expect(leads()[0]).toMatchObject({
      status: "none_found",
      digSkipReason: null,
      digAttempts: 1,
      repsChecked: 1,
    });
    expect(leads()[0]?.lastDigAt).toBeInstanceOf(Date);

    ageScans(60);
    const next = await runScan(world);
    expect(runsOf(next).filter((r) => isDig(r))).toHaveLength(0);
    expect(leads()[0]?.status).toBe("none_found");
  });

  it("a dig never stores an engagement newer than the rep's last regular run: the next regular run posts it", async () => {
    ceoLikes();
    const comment = commentItem({
      id: "7300000000000000001",
      profile: repUrl(2),
      author: AUTHOR_2,
    });
    world.setActivity(repUrl(2), "comments", [comment], { dig: true });
    world.setActivity(repUrl(2), "comments", [comment]);

    // Scan N: the regular comments run fails (no items); the dig runs.
    const scanId = await startScan();
    await driveScanWith(scanId, (run) =>
      !isDigInput(run.input) && run.actorName.includes("comments")
        ? { status: "FAILED", items: [] }
        : { status: "SUCCEEDED", items: world.itemsFor(run) },
    );
    expect(runsOf(scanId).filter((r) => isDig(r))).toHaveLength(2);
    expect(
      fakeDb.tables.radarSignal.filter(
        (s) => s.externalId === "7300000000000000001",
      ),
    ).toHaveLength(0);
    expect(leads()[0]?.status).toBe("none_found");

    // Scan N+1: the regular run brings it as new activity: posted, and the
    // lead is corroborated.
    ageScans(60);
    await runScan(world);

    const row = fakeDb.tables.radarSignal.find(
      (s) => s.externalId === "7300000000000000001",
    );
    expect(row).toMatchObject({ isBaseline: false, status: "ready" });
    expect(row?.publishedAt).toBeInstanceOf(Date);
    expect(leads()[0]?.status).toBe("corroborated");
    expect(company("acme-example")?.tier).toBe("super");
    expect(sends("Escalation: Acme Example is now Super")).toHaveLength(1);
  });
});
