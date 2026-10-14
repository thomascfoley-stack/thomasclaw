import { beforeEach, describe, expect, it, vi } from "vitest";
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

import { evaluateCeoLeads, finalizeCeoLeads } from "./ceo-leads";
import { RADAR_QUALITY } from "./config";
import { publishEscalations, publishPendingSignals } from "./publish";
import { judgeSpendUsd, runQualityStage } from "./quality";
import {
  getQualityStatus,
  qualityRearmDelaySec,
  releaseHeldSignals,
  requestQualityRecheck,
  runQualityMaintenance,
} from "./quality-maintenance";
import { getRadarSettings } from "./settings";
import { fakeDb, type FakeRow } from "./testing/fake-db";
import {
  competitorId,
  seedCompetitors,
  seedRep,
  seedSender,
} from "./testing/fixtures";
import {
  deadline,
  fakeJudgeModel,
  judgeState,
  resetEnv,
  resetJudge,
  slackMock,
} from "./testing/harness";
import { recomputeTiers } from "./tiering";
import { RADAR_TIMING } from "./config";

const RADAR_TIMING_REARM_SEC = RADAR_TIMING.tickRearmSec;

// Signal quality over stored data (docs/competitor-radar.md 4.9): the
// production situation the owner flagged (ready rows from before the
// quality stage, tiers built on them), re-checked. Synthetic names only.

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const now = () => new Date();
let counter = 0;
let scan: FakeRow;

function digestSends() {
  return slackMock.sendRadarSlackMessage.mock.calls.filter(([, m]) =>
    m.fallbackText.startsWith("Competitor Radar:"),
  );
}

function company(name: string, slug: string, data: FakeRow = {}): FakeRow {
  return fakeDb.seed("radarCompany", { name, universalName: slug, ...data });
}

function person(c: FakeRow, title: string, data: FakeRow = {}): FakeRow {
  counter += 1;
  return fakeDb.seed("radarPerson", {
    personKey: `id:ACoAAQualityExample${counter}`,
    name: `Author Example${counter}`,
    title,
    headline: title,
    companyId: c.id,
    companyName: c.name,
    enrichStatus: "enriched",
    isTechnical: true,
    ...data,
  });
}

// A row as production has it before the quality stage: ready, no verdict.
function engagement(a: {
  rep: FakeRow;
  author: FakeRow;
  c: FakeRow;
  postId: string;
  post: string;
  comment?: string;
  repIsCeo?: boolean;
  actedAt?: Date;
  data?: FakeRow;
}): FakeRow {
  counter += 1;
  const actedAt = a.actedAt ?? new Date(Date.now() - 2 * DAY);
  return fakeDb.seed("radarSignal", {
    repId: a.rep.id,
    competitorId: a.rep.competitorId,
    kind: a.comment ? "comment" : "reaction",
    reactionType: a.comment ? null : "like",
    reactionTarget: a.comment ? null : "post",
    externalId: `ext${counter}`,
    repIsCeo: a.repIsCeo ?? false,
    postId: a.postId,
    postUrl: `https://www.linkedin.com/posts/example-${a.postId}`,
    actionUrl: `https://www.linkedin.com/feed/update/urn:li:activity:${counter}`,
    postText: a.post,
    commentText: a.comment ?? null,
    actedAt,
    authorType: "person",
    authorPersonId: a.author.id,
    authorName: a.author.name,
    companyId: a.c.id,
    status: "ready",
    readyAt: actedAt,
    firstSeenScanId: scan.id,
    firstSeenAt: actedAt,
    ...a.data,
  });
}

async function recheck(): Promise<void> {
  await requestQualityRecheck({ now: now(), email: "owner@example.com" });
  const res = await runQualityMaintenance({ now: now(), deadline: deadline() });
  expect(res).toMatchObject({ ran: "recheck", recheckCompleted: true });
}

beforeEach(() => {
  vi.resetAllMocks();
  fakeDb.reset();
  resetEnv();
  resetJudge();
  counter = 0;
  slackMock.sendRadarSlackMessage.mockResolvedValue({ ts: "1700000000.0001" });
  seedCompetitors();
  seedSender();
  scan = fakeDb.seed("radarScan", {
    kind: "activity",
    trigger: "cron",
    slotKey: "activity:2026-10-12",
    status: "completed",
    tiersAsOf: new Date(Date.now() - HOUR),
    completedAt: new Date(Date.now() - HOUR),
    noticeSentAt: new Date(),
  });
});

describe("tier recompute ignores noise", () => {
  it("the AWS case: Neo4j account managers on a new Solutions Architect's post is not Super", async () => {
    const aws = company("Amazon Web Services (AWS)", "amazon-web-services", {
      tier: "super",
      tierReason: "Neo4j CEO + Account Manager Rep E. engaged here",
    });
    const sa = person(aws, "Solutions Architect");
    const post =
      "I'm happy to share that I'm starting a new position as Solutions Architect at Amazon Web Services (AWS)!";
    const ceo = seedRep({
      n: 1,
      competitorSlug: "neo4j",
      isCeo: true,
      role: "ceo_founder",
    });
    const trigger = engagement({
      rep: ceo,
      author: sa,
      c: aws,
      postId: "9001",
      post,
      repIsCeo: true,
    });
    for (let n = 2; n <= 7; n++) {
      const am = seedRep({
        n,
        competitorSlug: "neo4j",
        role: "account_manager",
      });
      engagement({
        rep: am,
        author: sa,
        c: aws,
        postId: "9001",
        post,
        ...(n % 2 === 0 ? { comment: "Congrats! 🎉" } : {}),
      });
    }
    const lead = fakeDb.seed("radarCeoLead", {
      competitorId: competitorId("neo4j"),
      companyId: aws.id,
      ceoRepId: ceo.id,
      triggeringSignalId: trigger.id,
      ceoActedAt: trigger.actedAt,
      status: "corroborated",
      corroboratingSignalIds: [],
      tierReason: "Neo4j CEO + Account Manager Rep E. engaged here",
      expiresAt: new Date(Date.now() + 20 * DAY),
    });
    const judge = fakeJudgeModel();
    judgeState.model = judge;

    await recheck();

    expect(judge.prompts).toHaveLength(0); // the rules decided all 7
    for (const s of fakeDb.tables.radarSignal) {
      expect(s).toMatchObject({ status: "excluded", qualityVerdict: "noise" });
      expect(s.excludedReason).toEqual(expect.stringMatching(/^noise_/));
    }
    expect(lead.status).toBe("expired");
    expect(aws.tier).not.toBe("super");
    expect(aws.tier).toBe("cooled");
    await publishEscalations({ now: now(), ...deadline() });
    expect(slackMock.sendRadarSlackMessage).not.toHaveBeenCalled();
  });

  it("the NetBird case: a Weaviate CEO's 🚀🚀🚀 on a former Weaviate employee's farewell is not Super", async () => {
    const netbird = company("NetBird", "netbird", { tier: "super" });
    const alum = person(netbird, "Head of Developer Experience", {
      pastCompanies: ["un:weaviate-io"],
    });
    const post =
      "Today is my last day. On to the next chapter at NetBird, building secure networking.";
    const ceo = seedRep({
      n: 1,
      competitorSlug: "weaviate",
      isCeo: true,
      role: "ceo_founder",
    });
    const ae = seedRep({ n: 2, competitorSlug: "weaviate" });
    const trigger = engagement({
      rep: ceo,
      author: alum,
      c: netbird,
      postId: "9101",
      post,
      comment: "🚀🚀🚀",
      repIsCeo: true,
    });
    const like = engagement({
      rep: ae,
      author: alum,
      c: netbird,
      postId: "9101",
      post,
    });
    const lead = fakeDb.seed("radarCeoLead", {
      competitorId: competitorId("weaviate"),
      companyId: netbird.id,
      ceoRepId: ceo.id,
      triggeringSignalId: trigger.id,
      ceoActedAt: trigger.actedAt,
      status: "corroborated",
      corroboratingSignalIds: [like.id],
      tierReason: "Weaviate CEO + AE Rep E. engaged here",
      expiresAt: new Date(Date.now() + 20 * DAY),
    });

    await recheck();

    expect(trigger).toMatchObject({ excludedReason: "noise_ex_colleague" });
    expect(like).toMatchObject({ excludedReason: "noise_ex_colleague" });
    expect(lead.status).toBe("expired");
    expect(netbird.tier).toBe("cooled");
  });

  it("real signals still make Super: two competitors on a Head of AI's post, judged once", async () => {
    const acme = company("Example Motors", "example-motors");
    const head = person(acme, "Head of Agentic AI");
    const post =
      "How we route requests across LLMs to keep agent costs predictable.";
    const pine = seedRep({
      n: 1,
      competitorSlug: "pinecone",
      role: "sales_leader",
    });
    const tiger = seedRep({
      n: 2,
      competitorSlug: "tigergraph",
      isCeo: true,
      role: "ceo_founder",
    });
    engagement({ rep: pine, author: head, c: acme, postId: "9201", post });
    engagement({
      rep: tiger,
      author: head,
      c: acme,
      postId: "9201",
      post,
      repIsCeo: true,
    });
    // A noise row at the same company changes nothing.
    engagement({
      rep: pine,
      author: person(acme, "Writer"),
      c: acme,
      postId: "9202",
      post: "My essay on AI agents.",
    });
    const judge = fakeJudgeModel(() => ({
      verdict: "signal",
      reason: "Head of AI on LLM routing",
      strength: 3,
    }));
    judgeState.model = judge;

    await recheck();

    expect(judge.prompts).toHaveLength(1);
    expect(fakeDb.tables.radarPostVerdict).toHaveLength(1);
    expect(acme.tier).toBe("super");
    expect(acme.signals30d).toBe(2);
  });
});

describe("Re-check signals", () => {
  it("is idempotent: same verdicts, no second judge call, nothing posted twice", async () => {
    const acme = company("Example Bank", "example-bank");
    const cio = person(acme, "Chief Information Officer");
    const rep = seedRep({ n: 1, competitorSlug: "pinecone" });
    const posted = engagement({
      rep,
      author: cio,
      c: acme,
      postId: "9301",
      post: "Our AI platform now serves every line of business.",
      data: {
        publishableAt: new Date(Date.now() - 2 * DAY),
        publishedAt: new Date(Date.now() - 2 * DAY),
        publishClaimToken: "pub_old",
      },
    });
    // Ready before the quality stage existed, inside the publisher's
    // age-out window, never made publishable (it never counted).
    const neverPosted = engagement({
      rep,
      author: cio,
      c: acme,
      postId: "9302",
      post: "Lessons from running RAG in production at a bank.",
    });
    const noise = engagement({
      rep,
      author: cio,
      c: acme,
      postId: "9303",
      post: "Happy Thanksgiving from my family to yours!",
    });
    const judge = fakeJudgeModel();
    judgeState.model = judge;

    await recheck();
    const snapshot = fakeDb.tables.radarSignal.map((s) => ({
      id: s.id,
      status: s.status,
      excludedReason: s.excludedReason,
      qualityVerdict: s.qualityVerdict,
      qualityReason: s.qualityReason,
    }));
    expect(judge.prompts).toHaveLength(2);
    expect(noise).toMatchObject({ excludedReason: "noise_personal" });
    expect(neverPosted.publishableAt).toBeInstanceOf(Date);

    await publishPendingSignals({ now: now(), ...deadline() });
    expect(digestSends()).toHaveLength(1);
    expect(JSON.stringify(digestSends()[0]?.[1].blocks)).toContain(
      "Lessons from running RAG",
    );
    expect(posted.publishClaimToken).toBe("pub_old"); // never re-posted

    await recheck();
    expect(judge.prompts).toHaveLength(2); // cached
    expect(
      fakeDb.tables.radarSignal.map((s) => ({
        id: s.id,
        status: s.status,
        excludedReason: s.excludedReason,
        qualityVerdict: s.qualityVerdict,
        qualityReason: s.qualityReason,
      })),
    ).toEqual(snapshot);
    await publishPendingSignals({ now: now(), ...deadline() });
    expect(digestSends()).toHaveLength(1);
    expect(acme.tier).toBe("warm");
  });

  it("re-admits a noise row when the rules no longer flag it, and resumes across invocations", async () => {
    const acme = company("Example Robotics", "example-robotics");
    const cto = person(acme, "CTO");
    const rep = seedRep({ n: 1, competitorSlug: "qdrant" });
    const row = engagement({
      rep,
      author: cto,
      c: acme,
      postId: "9401",
      post: "Context is all you need: why retrieval beats bigger models.",
      data: {
        status: "excluded",
        excludedReason: "noise_award",
        qualityVerdict: "noise",
        qualityCheckedAt: new Date(Date.now() - DAY),
      },
    });
    // Out of time before any chunk: the re-check stays open.
    await requestQualityRecheck({ now: now(), email: "owner@example.com" });
    const first = await runQualityMaintenance({
      now: now(),
      deadline: { deadlineAt: Date.now() },
    });
    expect(first).toMatchObject({
      ran: "recheck",
      recheckCompleted: false,
      remaining: true,
    });
    expect(row.status).toBe("excluded");
    expect((await getQualityStatus(now())).recheck).toMatchObject({
      active: true,
      remaining: 1,
    });

    const second = await runQualityMaintenance({
      now: now(),
      deadline: deadline(),
    });
    expect(second).toMatchObject({ recheckCompleted: true, remaining: false });
    expect(row).toMatchObject({
      status: "ready",
      excludedReason: null,
      qualityVerdict: "signal",
    });
    expect((await getQualityStatus(now())).recheck.active).toBe(false);
  });

  it("never touches final exclusions (non-technical author, colleague)", async () => {
    const acme = company("Example Co", "example-co");
    const rep = seedRep({ n: 1, competitorSlug: "pinecone" });
    const row = engagement({
      rep,
      author: person(acme, "VP Marketing", { isTechnical: false }),
      c: acme,
      postId: "9501",
      post: "Congrats team!",
      data: { status: "excluded", excludedReason: "non_technical_author" },
    });
    await recheck();
    expect(row).toMatchObject({
      status: "excluded",
      excludedReason: "non_technical_author",
      qualityVerdict: null,
    });
  });
});

describe("judge limits and fallbacks", () => {
  it("over the per-scan cost cap: no call, rows stay unjudged and unposted", async () => {
    fakeDb.seed("radarJudgeCall", {
      postKey: "post:old",
      authorKey: "someone",
      passToken: "jdg_old",
      outcome: "ok",
      costUsd: RADAR_QUALITY.maxCostUsdPerScan,
      createdAt: new Date(Date.now() - HOUR),
    });
    const acme = company("Example Bank", "example-bank");
    const row = engagement({
      rep: seedRep({ n: 1, competitorSlug: "pinecone" }),
      author: person(acme, "Head of AI"),
      c: acme,
      postId: "9601",
      post: "Agent memory in production: what we learned.",
    });
    const judge = fakeJudgeModel();
    judgeState.model = judge;
    const res = await runQualityStage({
      now: now(),
      deadline: deadline(),
      scope: { kind: "pending" },
    });
    expect(judge.prompts).toHaveLength(0);
    expect(res.judgeStopped).toBe("budget");
    expect(row).toMatchObject({
      status: "ready",
      qualityVerdict: "unjudged",
      qualityReason: "Judge budget reached",
    });
    await recomputeTiers(new Date());
    expect(acme.tier).toBeNull();
  });

  it("a failing provider leaves rows unjudged (no cached verdict), retried after the backoff", async () => {
    const acme = company("Example Bank", "example-bank");
    const row = engagement({
      rep: seedRep({ n: 1, competitorSlug: "pinecone" }),
      author: person(acme, "Head of AI"),
      c: acme,
      postId: "9701",
      post: "Agent memory in production: what we learned.",
    });
    judgeState.model = fakeJudgeModel(() => new Error("503 upstream"));
    await runQualityMaintenance({ now: now(), deadline: deadline() });
    expect(row).toMatchObject({ qualityVerdict: "unjudged" });
    expect(fakeDb.tables.radarPostVerdict.map((v) => v.verdict)).toEqual([
      "error",
    ]);

    judgeState.model = fakeJudgeModel();
    // The backoff has passed.
    row.qualityRetryAt = null;
    for (const v of fakeDb.tables.radarPostVerdict)
      v.lastAttemptAt = new Date(0);
    const res = await runQualityMaintenance({
      now: now(),
      deadline: deadline(),
    });
    expect(res.ran).toBe("retry");
    expect(row).toMatchObject({ qualityVerdict: "signal" });
    expect(row.publishableAt).toBeInstanceOf(Date);
    expect(acme.tier).toBe("warm");
  });

  it("a judge answer that is not valid JSON is unjudged, not guessed", async () => {
    const acme = company("Example Bank", "example-bank");
    const row = engagement({
      rep: seedRep({ n: 1, competitorSlug: "pinecone" }),
      author: person(acme, "Head of AI"),
      c: acme,
      postId: "9801",
      post: "Agent memory in production: what we learned.",
    });
    judgeState.model = fakeJudgeModel(() => "I think this is a signal!");
    await runQualityStage({
      now: now(),
      deadline: deadline(),
      scope: { kind: "pending" },
    });
    expect(row).toMatchObject({
      qualityVerdict: "unjudged",
      qualityReason: "Judge answer unreadable",
    });
  });
});

describe("Post held signals", () => {
  it("baseline rows judged signal post only when released, once", async () => {
    const acme = company("Example Bank", "example-bank");
    const author = person(acme, "Head of AI");
    const rep = seedRep({ n: 1, competitorSlug: "pinecone" });
    const held = engagement({
      rep,
      author,
      c: acme,
      postId: "9901",
      post: "Agent memory in production: what we learned.",
      data: { isBaseline: true },
    });
    const heldNoise = engagement({
      rep,
      author,
      c: acme,
      postId: "9902",
      post: "Happy birthday to my amazing daughter!",
      data: { isBaseline: true },
    });
    await recheck();
    expect(held.qualityVerdict).toBe("signal");
    expect(heldNoise.qualityVerdict).toBe("noise");
    await publishPendingSignals({ now: now(), ...deadline() });
    expect(digestSends()).toHaveLength(0);
    expect((await getQualityStatus(now())).held).toBe(1);

    expect(await releaseHeldSignals({ now: now() })).toBe(1);
    await publishPendingSignals({ now: now(), ...deadline() });
    expect(digestSends()).toHaveLength(1);
    expect(held.publishedAt).toBeInstanceOf(Date);
    expect(heldNoise.publishedAt).toBeNull();

    expect(await releaseHeldSignals({ now: now() })).toBe(0);
    await publishPendingSignals({ now: now(), ...deadline() });
    expect(digestSends()).toHaveLength(1);
  });
});

// ---- Review fixes (each was a failing test first) ----

const WORK_POST = "Agent memory in production: what we learned about RAG.";

function headOfAiRow(n: number, data: FakeRow = {}): FakeRow {
  const acme = company(`Example Bank ${n}`, `example-bank-${n}`);
  return engagement({
    rep: seedRep({ n: 1000 + n, competitorSlug: "pinecone" }),
    author: person(acme, "Head of AI"),
    c: acme,
    postId: `rv${n}`,
    post: WORK_POST,
    data,
  });
}

describe("review: the NetBird case without stored past companies", () => {
  it("a Weaviate CEO's 🚀🚀🚀 on a new CTO's farewell is not Super", async () => {
    const netbird = company("NetBird", "netbird", { tier: "super" });
    const alum = person(netbird, "CTO"); // pastCompanies [] (not enriched yet)
    const post =
      "Today is my last day. Grateful for everything I learned. On to the next chapter at NetBird!";
    const ceo = seedRep({
      n: 1,
      competitorSlug: "weaviate",
      isCeo: true,
      role: "ceo_founder",
    });
    const ae = seedRep({ n: 2, competitorSlug: "weaviate" });
    const trigger = engagement({
      rep: ceo,
      author: alum,
      c: netbird,
      postId: "9111",
      post,
      comment: "🚀🚀🚀",
      repIsCeo: true,
    });
    engagement({ rep: ae, author: alum, c: netbird, postId: "9111", post });
    const lead = fakeDb.seed("radarCeoLead", {
      competitorId: competitorId("weaviate"),
      companyId: netbird.id,
      ceoRepId: ceo.id,
      triggeringSignalId: trigger.id,
      ceoActedAt: trigger.actedAt,
      status: "corroborated",
      corroboratingSignalIds: [],
      expiresAt: new Date(Date.now() + 20 * DAY),
    });
    judgeState.model = fakeJudgeModel(() => ({
      verdict: "signal",
      reason: "judge fooled",
      strength: 3,
    }));

    await recheck();

    expect(trigger).toMatchObject({
      status: "excluded",
      excludedReason: "noise_job_change",
    });
    expect(lead.status).toBe("expired");
    expect(netbird.tier).not.toBe("super");
  });
});

describe("review: the verdict cache follows the actions it was made from", () => {
  it("a CEO comment after a like judged noise gets the post judged again, once", async () => {
    const shell = company("Example Energy", "example-energy");
    const dm = person(shell, "Data Manager");
    const post =
      "Great conversations at GraphSummit about knowledge graphs for our energy data platform.";
    const ae = seedRep({ n: 1, competitorSlug: "neo4j" });
    const ceo = seedRep({
      n: 2,
      competitorSlug: "neo4j",
      isCeo: true,
      role: "ceo_founder",
    });
    const like = engagement({
      rep: ae,
      author: dm,
      c: shell,
      postId: "9960",
      post,
    });
    const judge = fakeJudgeModel((prompt) =>
      prompt.includes("Great to have you")
        ? {
            verdict: "signal",
            reason: "CEO welcomed the customer team",
            strength: 3,
          }
        : {
            verdict: "noise",
            reason: "Like on a generic event post",
            strength: 1,
          },
    );
    judgeState.model = judge;
    await runQualityStage({
      now: now(),
      deadline: deadline(),
      scope: { kind: "pending" },
    });
    expect(like).toMatchObject({
      status: "excluded",
      excludedReason: "noise_llm",
    });

    const comment = engagement({
      rep: ceo,
      author: dm,
      c: shell,
      postId: "9960",
      post,
      comment: "Great to have you and the Shell team!",
      repIsCeo: true,
    });
    await runQualityStage({
      now: now(),
      deadline: deadline(),
      scope: { kind: "pending" },
    });
    expect(judge.prompts).toHaveLength(2);
    // The re-judge saw every action on the post.
    expect(judge.prompts[1]).toContain("Liked");
    expect(judge.prompts[1]).toContain("Great to have you");
    expect(comment).toMatchObject({
      status: "ready",
      qualityVerdict: "signal",
    });
    expect(like).toMatchObject({ status: "ready", qualityVerdict: "signal" });

    await recheck();
    expect(judge.prompts).toHaveLength(2); // nothing new: cached
  });
});

describe("review: judge spend and retries", () => {
  it("records the cost of failed and unreadable calls in the spend ledger", async () => {
    headOfAiRow(1);
    headOfAiRow(2);
    let n = 0;
    judgeState.model = fakeJudgeModel(() =>
      n++ === 0
        ? new Error("503 upstream")
        : '{"verdict":"noise","strength":0}',
    );
    await runQualityStage({
      now: now(),
      deadline: deadline(),
      scope: { kind: "pending" },
    });
    const calls = fakeDb.tables.radarJudgeCall;
    expect(calls.map((c) => c.outcome).sort()).toEqual([
      "bad_output",
      "call_failed",
    ]);
    for (const c of calls) expect(c.costUsd).toBeGreaterThan(0);
    expect(await judgeSpendUsd(now())).toBeCloseTo(
      calls.reduce((s, c) => s + Number(c.costUsd), 0),
    );
  });

  it("backs off an unreadable post and gives up after the last attempt", async () => {
    const row = headOfAiRow(1);
    const judge = fakeJudgeModel(() => "I think this is a signal!");
    judgeState.model = judge;
    const pass = () =>
      runQualityStage({
        now: now(),
        deadline: deadline(),
        scope: { kind: "pending" },
      });
    const age = () => {
      for (const v of fakeDb.tables.radarPostVerdict) {
        v.lastAttemptAt = new Date(Date.now() - 2 * DAY);
      }
      row.qualityRetryAt = null;
    };

    await pass();
    expect(judge.prompts).toHaveLength(1);
    expect(row).toMatchObject({ qualityVerdict: "unjudged" });
    expect(row.qualityRetryAt).toBeInstanceOf(Date);
    await pass(); // inside the backoff: no call
    expect(judge.prompts).toHaveLength(1);

    for (let i = 2; i <= RADAR_QUALITY.maxJudgeAttempts; i++) {
      age();
      await pass();
      expect(judge.prompts).toHaveLength(i);
    }
    expect(row).toMatchObject({
      qualityVerdict: "unjudged",
      qualityReason: "Judge could not decide",
    });
    age();
    await pass();
    expect(judge.prompts).toHaveLength(RADAR_QUALITY.maxJudgeAttempts);
  });

  it("a noise answer with strength 0 is stored, not retried", async () => {
    const row = headOfAiRow(1);
    const judge = fakeJudgeModel(
      () => '{"verdict":"noise","reason":"personal post","strength":0}',
    );
    judgeState.model = judge;
    await runQualityStage({
      now: now(),
      deadline: deadline(),
      scope: { kind: "pending" },
    });
    await runQualityMaintenance({ now: now(), deadline: deadline() });
    expect(judge.prompts).toHaveLength(1);
    expect(row).toMatchObject({
      excludedReason: "noise_llm",
      qualityStrength: null,
    });
  });

  it("the failure breaker holds for the whole pass and pauses later passes", async () => {
    for (let n = 1; n <= 150; n++) headOfAiRow(n);
    const judge = fakeJudgeModel(() => new Error("503 upstream"));
    judgeState.model = judge;
    const res = await runQualityStage({
      now: now(),
      deadline: deadline(),
      scope: { kind: "pending" },
    });
    expect(res.judgeStopped).toBe("failures");
    // Calls already in flight when the breaker trips still finish; no chunk
    // after the first calls again (it was 6 per 100-row chunk before).
    const first = judge.prompts.length;
    expect(first).toBeLessThanOrEqual(
      RADAR_QUALITY.maxConsecutiveFailures + RADAR_QUALITY.concurrency - 1,
    );
    const settings = await getRadarSettings();
    expect(settings.qualityJudgePausedUntil?.getTime()).toBeGreaterThan(
      Date.now(),
    );

    await runQualityStage({
      now: now(),
      deadline: deadline(),
      scope: { kind: "pending" },
    });
    expect(judge.prompts).toHaveLength(first);
  });

  it("concurrent passes judge a post once and share the spend cap", async () => {
    const row = headOfAiRow(1);
    const judge = fakeJudgeModel(undefined, { delayMs: 20 });
    judgeState.model = judge;
    const pass = () =>
      runQualityStage({
        now: now(),
        deadline: deadline(),
        scope: { kind: "pending" },
      });
    await Promise.all([pass(), pass(), pass()]);
    expect(judge.prompts).toHaveLength(1);
    expect(fakeDb.tables.radarJudgeCall).toHaveLength(1);
    expect(row).toMatchObject({ qualityVerdict: "signal" });
  });

  it("author-less rows get a final decision instead of being retried forever", async () => {
    const row = headOfAiRow(1, { authorPersonId: null, companyId: null });
    const judge = fakeJudgeModel();
    judgeState.model = judge;
    await runQualityStage({
      now: now(),
      deadline: deadline(),
      scope: { kind: "pending" },
    });
    expect(row).toMatchObject({
      status: "excluded",
      excludedReason: "noise_no_author",
    });
    const again = await runQualityStage({
      now: now(),
      deadline: deadline(),
      scope: { kind: "pending" },
    });
    expect(again.checked).toBe(0);
    expect(judge.prompts).toHaveLength(0);
  });
});

describe("review: rows cut off by the deadline are retried, not dropped", () => {
  it("a re-check that runs out of time mid-chunk resumes and judges every post", async () => {
    for (let n = 1; n <= 105; n++) {
      headOfAiRow(n, {
        qualityVerdict: "signal",
        qualitySource: "llm",
        qualityCheckedAt: new Date(Date.now() - DAY),
      });
    }
    const dl = deadline();
    const judge = fakeJudgeModel(() => {
      dl.deadlineAt = Date.now(); // out of time after the first answers
      return { verdict: "signal", reason: "Head of AI on RAG", strength: 2 };
    });
    judgeState.model = judge;
    await requestQualityRecheck({ now: now(), email: "owner@example.com" });
    const first = await runQualityMaintenance({ now: now(), deadline: dl });
    expect(first).toMatchObject({ recheckCompleted: false, remaining: true });
    const called = judge.prompts.length;
    expect(called).toBeLessThan(105);
    // Rows the pass could not reach keep their verdict (no "unjudged" flap).
    expect(
      fakeDb.tables.radarSignal.filter((s) => s.qualityVerdict !== "signal"),
    ).toHaveLength(0);
    expect((await getQualityStatus(now())).recheck.remaining).toBe(
      105 - called,
    );

    const second = await runQualityMaintenance({
      now: now(),
      deadline: deadline(),
    });
    expect(second).toMatchObject({ recheckCompleted: true });
    expect(judge.prompts).toHaveLength(105);
  });

  it("re-arms the tick while an unjudged backlog can be judged", async () => {
    const row = headOfAiRow(1);
    judgeState.model = null;
    await runQualityStage({
      now: now(),
      deadline: deadline(),
      scope: { kind: "pending" },
    });
    expect(row.qualityVerdict).toBe("unjudged");
    expect(await qualityRearmDelaySec(now())).toBeNull(); // no model: no re-arm

    judgeState.model = fakeJudgeModel(() => new Error("503"));
    await runQualityStage({
      now: now(),
      deadline: deadline(),
      scope: { kind: "pending" },
    });
    expect(row.qualityVerdict).toBe("unjudged");
    // Backoff after the failed call: re-armed for when it is due.
    const delay = await qualityRearmDelaySec(now());
    expect(delay).toBeGreaterThan(0);

    row.qualityRetryAt = null;
    for (const v of fakeDb.tables.radarPostVerdict)
      v.lastAttemptAt = new Date(0);
    expect(await qualityRearmDelaySec(now())).toBe(RADAR_TIMING_REARM_SEC);
  });
});

describe("review: late verdicts respect the publisher's age-out", () => {
  it("never revives a row the publisher skipped as stale, nor an old one", async () => {
    const stale = headOfAiRow(1, {
      readyAt: new Date(Date.now() - 5 * DAY),
      publishableAt: new Date(Date.now() - 5 * DAY),
      publishClaimToken: "skipped:stale",
    });
    const old = headOfAiRow(2, { readyAt: new Date(Date.now() - 5 * DAY) });
    const fresh = headOfAiRow(3, { readyAt: new Date(Date.now() - HOUR) });
    await runQualityMaintenance({ now: now(), deadline: deadline() });
    for (const r of [stale, old, fresh])
      expect(r.qualityVerdict).toBe("signal");
    expect(stale.publishClaimToken).toBe("skipped:stale");
    expect(old.publishableAt).toBeNull();
    expect(fresh.publishableAt).toBeInstanceOf(Date);
  });
});

describe("review: Re-check signals is idempotent on the server", () => {
  it("a second request while one runs changes nothing", async () => {
    const t1 = new Date(Date.now() - 1000);
    expect(
      await requestQualityRecheck({ now: t1, email: "owner@example.com" }),
    ).toEqual({ alreadyActive: false });
    expect(
      await requestQualityRecheck({ now: now(), email: "other@example.com" }),
    ).toEqual({ alreadyActive: true });
    const s = await getRadarSettings();
    expect(s.qualityRecheckRequestedAt?.getTime()).toBe(t1.getTime());
    expect(s.qualityRecheckRequestedBy).toBe("owner@example.com");
  });
});

describe("review: CEO leads and unjudged triggers", () => {
  function leadSetup(triggerData: FakeRow) {
    const shell = company("Example Energy", "example-energy");
    const dm = person(shell, "Data Manager");
    const post =
      "Great conversations at GraphSummit about knowledge graphs for our energy data platform.";
    const ceo = seedRep({
      n: 1,
      competitorSlug: "neo4j",
      isCeo: true,
      role: "ceo_founder",
    });
    const ae = seedRep({ n: 2, competitorSlug: "neo4j" });
    const trigger = engagement({
      rep: ceo,
      author: dm,
      c: shell,
      postId: "9970",
      post,
      comment: "Great to have you and the Shell team!",
      repIsCeo: true,
      data: triggerData,
    });
    const like = engagement({
      rep: ae,
      author: dm,
      c: shell,
      postId: "9971",
      post: `${post} Day two.`,
      data: {
        qualityVerdict: "signal",
        qualitySource: "llm",
        qualityStrength: 2,
      },
    });
    const lead = fakeDb.seed("radarCeoLead", {
      competitorId: competitorId("neo4j"),
      companyId: shell.id,
      ceoRepId: ceo.id,
      triggeringSignalId: trigger.id,
      ceoActedAt: trigger.actedAt,
      status: "corroborated",
      corroboratingSignalIds: [like.id],
      tierReason: "Neo4j CEO + AE Rep E. engaged here",
      expiresAt: new Date(Date.now() + 20 * DAY),
    });
    return { shell, trigger, like, lead };
  }

  it("a judge outage never expires a lead whose trigger is not judged yet", async () => {
    const { shell, trigger, lead } = leadSetup({});
    judgeState.model = null;
    await runQualityMaintenance({ now: now(), deadline: deadline() });
    await finalizeCeoLeads(null, now());
    expect(lead.status).toBe("corroborated");

    judgeState.model = fakeJudgeModel(() => new Error("503"));
    await runQualityMaintenance({ now: now(), deadline: deadline() });
    expect(trigger.qualityVerdict).toBe("unjudged");
    await finalizeCeoLeads(null, now());
    expect(lead.status).toBe("corroborated");

    judgeState.model = fakeJudgeModel();
    trigger.qualityRetryAt = null;
    for (const v of fakeDb.tables.radarPostVerdict)
      v.lastAttemptAt = new Date(0);
    await getRadarSettings();
    fakeDb.tables.radarSettings[0]!.qualityJudgePausedUntil = null;
    await runQualityMaintenance({ now: now(), deadline: deadline() });
    expect(trigger.qualityVerdict).toBe("signal");
    expect(lead.status).toBe("corroborated");
    expect(shell.tier).toBe("super");
  });

  it("a lead expired because its trigger was noise reopens when the trigger counts again", async () => {
    const { trigger, lead } = leadSetup({
      qualityVerdict: "signal",
      qualitySource: "llm",
      qualityStrength: 3,
    });
    Object.assign(trigger, {
      status: "excluded",
      excludedReason: "noise_llm",
      qualityVerdict: "noise",
    });
    await finalizeCeoLeads(null, now());
    expect(lead.status).toBe("expired");

    Object.assign(trigger, {
      status: "ready",
      excludedReason: null,
      qualityVerdict: "signal",
    });
    await finalizeCeoLeads(null, now());
    expect(lead.status).not.toBe("expired");
    expect(lead.triggeringSignalId).toBe(trigger.id);
  });

  it("a digging lead whose trigger turned out to be noise is never corroborated or Super", async () => {
    const { shell, trigger, lead } = leadSetup({
      status: "excluded",
      excludedReason: "noise_congrats",
      qualityVerdict: "noise",
    });
    const digScan = fakeDb.seed("radarScan", {
      kind: "activity",
      trigger: "cron",
      slotKey: "activity:dig",
      status: "completed",
    });
    Object.assign(lead, {
      status: "digging",
      digScanId: digScan.id,
      digRunIds: [],
      corroboratingSignalIds: [],
    });
    await evaluateCeoLeads({ now: now(), settings: await getRadarSettings() });
    expect(lead.status).not.toBe("corroborated");

    // Defense in depth: a corroborated lead with a noise trigger is not Super.
    Object.assign(lead, { status: "corroborated" });
    await recomputeTiers(new Date());
    expect(shell.tier).not.toBe("super");
    expect(trigger.status).toBe("excluded");
  });
});

describe("review: the publisher claims only rows that still count", () => {
  it("a row judged noise after the candidates were loaded is not posted", async () => {
    const row = headOfAiRow(1, {
      qualityVerdict: "signal",
      qualitySource: "llm",
      qualityStrength: 2,
      publishableAt: new Date(),
    });
    const findMany = fakeDb.radarSignal.findMany;
    const spy = vi
      .spyOn(fakeDb.radarSignal, "findMany")
      .mockImplementation(async (args) => {
        const out = await findMany(args);
        if (out.some((r) => r.id === row.id) && args?.take) {
          Object.assign(row, {
            status: "excluded",
            excludedReason: "noise_llm",
            qualityVerdict: "noise",
          });
        }
        return out;
      });
    await publishPendingSignals({ now: now(), ...deadline() });
    spy.mockRestore();
    expect(digestSends()).toHaveLength(0);
    expect(row.publishClaimToken).toBeNull();
  });
});
