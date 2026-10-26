import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CompetitorMatcher } from "./companies";
import type { JsonValue } from "./types";

// Synthetic fixtures only: invented names, slugs, ids and URLs.

type RepRowFixture = {
  id: string;
  competitorId: string;
  linkedinUrl: string;
  vanityUrl: string | null;
  linkedinProfileId: string | null;
  status: string;
  role: string | null;
  isCeo: boolean;
  pinned: boolean;
  title: string | null;
};

type FindManyArgs = {
  where?: object;
  select?: object;
  distinct?: string[];
  orderBy?: object;
  take?: number;
};

const m = vi.hoisted(() => {
  const db = {
    radarRep: {
      findMany: vi.fn<(a: FindManyArgs) => Promise<object[]>>(),
      findUnique: vi.fn(),
      updateMany: vi.fn(),
      createManyAndReturn: vi.fn(),
      delete: vi.fn(),
    },
    radarRepEvent: {
      createMany: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn(),
    },
    radarRepMonitor: { updateMany: vi.fn(), deleteMany: vi.fn() },
    radarSignal: {
      findMany: vi.fn(),
      deleteMany: vi.fn(),
      updateMany: vi.fn(),
    },
    radarCompetitor: { updateMany: vi.fn(), findMany: vi.fn() },
    radarScan: { findUnique: vi.fn(), findFirst: vi.fn() },
    radarApifyRun: { findMany: vi.fn(), count: vi.fn() },
    $transaction: vi.fn(),
  };
  return {
    db,
    loadCompetitorMatchers: vi.fn(),
    buildRosterMessages: vi.fn(),
    categoriesByCompetitor: vi.fn(),
  };
});

vi.mock("~/server/clients/db", () => ({ db: m.db }));
vi.mock("./ingest", () => ({
  loadCompetitorMatchers: m.loadCompetitorMatchers,
}));
vi.mock("./slack-format", () => ({
  buildRosterMessages: m.buildRosterMessages,
}));
vi.mock("./categories", () => ({
  categoriesByCompetitor: m.categoriesByCompetitor,
}));
vi.mock("./runtime", () => ({
  radarDashboardUrl: () =>
    "https://radar.example.com/dashboard/radar?view=reps",
}));

import {
  applyRepRechecks,
  buildRosterDigestParts,
  ingestRosterItems,
  selectRecheckCandidates,
  writeRepEvents,
} from "./roster";
import { rosterSlot } from "./scan-slots";

const NOW = new Date("2026-10-19T13:10:00.000Z");
const SCAN_STARTED = new Date("2026-10-19T13:00:00.000Z");
const CTX = { scanId: "scan_roster_1", runId: "run_roster_1", now: NOW };

function competitors(): CompetitorMatcher[] {
  return [
    {
      id: "cmp_alpha",
      slug: "alphavec",
      name: "Alphavec",
      universalName: "alphavec-io",
      linkedinCompanyId: "10000001",
      aliases: ["alphavec"],
    },
    {
      id: "cmp_beta",
      slug: "betagraph",
      name: "Betagraph",
      universalName: "betagraph",
      linkedinCompanyId: null,
      aliases: ["betagraph"],
    },
  ];
}

function employee(o: {
  n: number;
  title: string;
  companyId?: string;
  companyName?: string;
}): JsonValue {
  const companyId = o.companyId ?? "10000001";
  return {
    id: `ACoAAExampleId${String(o.n).padStart(4, "0")}`,
    firstName: "Jordan",
    lastName: `Example${o.n}`,
    linkedinUrl: `https://www.linkedin.com/in/ACwAAExampleUrn${String(o.n).padStart(4, "0")}?miniProfileUrn=x`,
    location: { linkedinText: "San Francisco Bay Area" },
    currentPositions: [
      {
        title: o.title,
        companyName: o.companyName ?? "Alphavec",
        companyId,
        companyLinkedinUrl: `https://www.linkedin.com/company/${companyId}`,
        current: true,
      },
    ],
  };
}

function urlOf(n: number): string {
  return `https://www.linkedin.com/in/ACwAAExampleUrn${String(n).padStart(4, "0")}`;
}

function repRow(over: Partial<RepRowFixture> & { n: number }): RepRowFixture {
  const { n, ...rest } = over;
  return {
    id: `rep_${n}`,
    competitorId: "cmp_alpha",
    linkedinUrl: urlOf(n),
    vanityUrl: null,
    linkedinProfileId: `ACoAAExampleId${String(n).padStart(4, "0")}`,
    status: "active",
    role: "ae",
    isCeo: false,
    pinned: false,
    title: "Account Executive",
    ...rest,
  };
}

type UpdateCall = {
  where: { id: string; status: string; role: string | null; isCeo: boolean };
  data: Record<string, string | number | boolean | Date | null | object>;
};
type EventRow = {
  repId: string;
  type: string;
  fromValue: string | null;
  toValue: string | null;
  source: string;
  scanId: string | null;
  actorEmail: string | null;
  at: Date;
};

function updateCalls(): UpdateCall[] {
  return m.db.radarRep.updateMany.mock.calls.map((c) => c[0] as UpdateCall);
}

function eventsWritten(): EventRow[] {
  return m.db.radarRepEvent.createMany.mock.calls.flatMap(
    (c) => (c[0] as { data: EventRow[] }).data,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  m.db.$transaction.mockImplementation(
    async (fn: (tx: typeof m.db) => Promise<object>) => fn(m.db),
  );
  m.loadCompetitorMatchers.mockImplementation(async () => competitors());
  m.db.radarRep.findMany.mockResolvedValue([]);
  m.db.radarRep.findUnique.mockResolvedValue(null);
  m.db.radarRep.updateMany.mockResolvedValue({ count: 1 });
  m.db.radarRepMonitor.updateMany.mockResolvedValue({ count: 0 });
  m.db.radarSignal.findMany.mockResolvedValue([]);
  m.db.radarRep.createManyAndReturn.mockResolvedValue([]);
  m.db.radarRepEvent.createMany.mockResolvedValue({ count: 0 });
  m.db.radarCompetitor.updateMany.mockResolvedValue({ count: 1 });
});

describe("ingestRosterItems", () => {
  it("creates new tracked people as active reps with joined events (one findMany per page)", async () => {
    m.db.radarRep.createManyAndReturn.mockImplementation(
      async (a: { data: Array<{ role: string | null }> }) =>
        a.data.map((d, i) => ({ id: `new_${i}`, role: d.role })),
    );
    const res = await ingestRosterItems(CTX, {
      items: [
        employee({ n: 1, title: "Strategic Account Executive" }),
        employee({ n: 2, title: "Founding BDR" }),
        employee({ n: 3, title: "Recruiter" }),
        employee({
          n: 4,
          title: "Head of Global Sales",
          companyId: "99999999",
          companyName: "Unrelated Bakery",
        }),
      ],
    });

    expect(m.db.radarRep.findMany).toHaveBeenCalledTimes(1);
    const created = m.db.radarRep.createManyAndReturn.mock.calls[0]?.[0] as {
      data: Array<Record<string, string | boolean | Date | null>>;
      skipDuplicates: boolean;
    };
    expect(created.skipDuplicates).toBe(true);
    expect(created.data).toHaveLength(2);
    expect(created.data[0]).toMatchObject({
      competitorId: "cmp_alpha",
      linkedinUrl: urlOf(1), // query stripped, URN-style kept
      linkedinProfileId: "ACoAAExampleId0001",
      name: "Jordan Example1",
      role: "ae",
      status: "active",
      lastSeenInRosterAt: NOW,
    });
    expect(eventsWritten()).toEqual([
      expect.objectContaining({
        repId: "new_0",
        type: "joined",
        toValue: "ae",
        source: "auto",
        scanId: "scan_roster_1",
      }),
      expect.objectContaining({
        repId: "new_1",
        type: "joined",
        toValue: "sdr_bdr",
        source: "auto",
        scanId: "scan_roster_1",
      }),
    ]);
    expect(res).toMatchObject({
      upserted: 2,
      joined: 2,
      skippedNotTracked: 1,
      skippedNoCompetitor: 1,
    });
  });

  it("writes joined events only for rows actually inserted (concurrent duplicate)", async () => {
    m.db.radarRep.createManyAndReturn.mockResolvedValue([]); // another processor won
    const res = await ingestRosterItems(CTX, {
      items: [employee({ n: 1, title: "Account Executive" })],
    });
    expect(res.joined).toBe(0);
    expect(m.db.radarRepEvent.createMany).not.toHaveBeenCalled();
  });

  it("dedupes a person returned twice in one page", async () => {
    m.db.radarRep.createManyAndReturn.mockImplementation(
      async (a: { data: object[] }) =>
        a.data.map((_, i) => ({ id: `new_${i}`, role: "ae" })),
    );
    await ingestRosterItems(CTX, {
      items: [
        employee({ n: 1, title: "Account Executive" }),
        employee({ n: 1, title: "Account Executive" }),
      ],
    });
    const created = m.db.radarRep.createManyAndReturn.mock.calls[0]?.[0] as {
      data: object[];
    };
    expect(created.data).toHaveLength(1);
  });

  it("refreshes an active rep, clears re-check state and records a role change", async () => {
    m.db.radarRep.findMany.mockResolvedValue([repRow({ n: 1 })]);
    const res = await ingestRosterItems(CTX, {
      items: [employee({ n: 1, title: "VP of Sales" })],
    });
    const [call] = updateCalls();
    expect(call?.where).toEqual({
      id: "rep_1",
      status: "active",
      role: "ae",
      isCeo: false,
    });
    expect(call?.data).toMatchObject({
      role: "sales_leader",
      title: "VP of Sales",
      lastSeenInRosterAt: NOW,
      recheckRequestedAt: null,
      recheckMisses: 0,
    });
    expect(call?.data.status).toBeUndefined();
    expect(eventsWritten()).toEqual([
      expect.objectContaining({
        repId: "rep_1",
        type: "role_changed",
        fromValue: "ae",
        toValue: "sales_leader",
      }),
    ]);
    expect(res.roleChanged).toBe(1);
  });

  it("does not write events when the fenced update lost a race", async () => {
    m.db.radarRep.findMany.mockResolvedValue([repRow({ n: 1 })]);
    m.db.radarRep.updateMany.mockResolvedValue({ count: 0 });
    const res = await ingestRosterItems(CTX, {
      items: [employee({ n: 1, title: "Marketing Manager" })],
    });
    expect(m.db.radarRepEvent.createMany).not.toHaveBeenCalled();
    expect(res.outOfScope).toBe(0);
  });

  it("moves an unpinned active rep with an untracked title out of scope", async () => {
    m.db.radarRep.findMany.mockResolvedValue([repRow({ n: 1 })]);
    const res = await ingestRosterItems(CTX, {
      items: [employee({ n: 1, title: "Marketing Manager" })],
    });
    expect(updateCalls()[0]?.data).toMatchObject({
      status: "out_of_scope",
      statusChangedAt: NOW,
      title: "Marketing Manager",
    });
    expect(res.outOfScope).toBe(1);
  });

  it("owner removed a rep: the next roster refresh keeps it excluded", async () => {
    m.db.radarRep.findMany.mockResolvedValue([
      repRow({ n: 1, status: "excluded" }),
    ]);
    const res = await ingestRosterItems(CTX, {
      items: [employee({ n: 1, title: "Senior Enterprise Account Executive" })],
    });
    const [call] = updateCalls();
    expect(call?.where.status).toBe("excluded");
    expect(call?.data).toEqual({
      title: "Senior Enterprise Account Executive",
      lastSeenInRosterAt: NOW,
    });
    expect(m.db.radarRepEvent.createMany).not.toHaveBeenCalled();
    expect(res.joined).toBe(0);
  });

  it("CEO steps down: isCeo recomputed with a ceo_changed event", async () => {
    m.db.radarRep.findMany.mockResolvedValue([
      repRow({
        n: 1,
        role: "ceo_founder",
        isCeo: true,
        title: "Co-Founder & CEO",
      }),
    ]);
    await ingestRosterItems(CTX, {
      items: [employee({ n: 1, title: "Co-Founder & Chief Product Officer" })],
    });
    expect(updateCalls()[0]?.data).toMatchObject({
      isCeo: false,
      role: "ceo_founder",
    });
    expect(eventsWritten()).toEqual([
      expect.objectContaining({
        type: "ceo_changed",
        fromValue: "ceo",
        toValue: "not_ceo",
      }),
    ]);
  });

  it("reactivates a departed rep who reappears at a competitor", async () => {
    m.db.radarRep.findMany.mockResolvedValue([
      repRow({ n: 1, status: "departed" }),
    ]);
    const res = await ingestRosterItems(CTX, {
      items: [
        employee({
          n: 1,
          title: "Account Executive",
          companyId: "20000002",
          companyName: "Betagraph",
        }),
      ],
    });
    expect(updateCalls()[0]?.data).toMatchObject({
      status: "active",
      competitorId: "cmp_beta",
      departedAt: null,
      departedToCompany: null,
      // Activity from before the rejoin belonged to another employer.
      signalsFromAt: NOW,
    });
    expect(eventsWritten()).toEqual([
      expect.objectContaining({
        type: "joined",
        fromValue: "departed",
        toValue: "ae",
        competitorId: "cmp_beta",
      }),
    ]);
    expect(res.joined).toBe(1);
    // Monitored again: the next run of each kind is a baseline.
    expect(m.db.radarRepMonitor.updateMany).toHaveBeenCalledWith({
      where: { repId: { in: ["rep_1"] } },
      data: { monitoredSince: null },
    });
    // Betagraph's numeric id was unknown: learned from the alias match.
    expect(m.db.radarCompetitor.updateMany).toHaveBeenCalledWith({
      where: { id: "cmp_beta", linkedinCompanyId: null },
      data: { linkedinCompanyId: "20000002" },
    });
  });

  it("an active rep who moved competitor: departed under the old one, joined under the new one, re-baselined", async () => {
    m.db.radarRep.findMany.mockResolvedValue([repRow({ n: 1 })]);
    await ingestRosterItems(CTX, {
      items: [
        employee({
          n: 1,
          title: "Account Executive",
          companyId: "20000002",
          companyName: "Betagraph",
        }),
      ],
    });
    expect(updateCalls()[0]?.data).toMatchObject({
      competitorId: "cmp_beta",
      signalsFromAt: NOW,
    });
    expect(eventsWritten()).toEqual([
      expect.objectContaining({ type: "departed", competitorId: "cmp_alpha" }),
      expect.objectContaining({ type: "joined", competitorId: "cmp_beta" }),
    ]);
    expect(m.db.radarRepMonitor.updateMany).toHaveBeenCalledWith({
      where: { repId: { in: ["rep_1"] } },
      data: { monitoredSince: null },
    });
  });

  it("a refresh that keeps the rep active does not re-baseline it", async () => {
    m.db.radarRep.findMany.mockResolvedValue([repRow({ n: 1 })]);
    await ingestRosterItems(CTX, {
      items: [employee({ n: 1, title: "Account Executive" })],
    });
    expect(updateCalls()[0]?.data.signalsFromAt).toBeUndefined();
    expect(m.db.radarRepMonitor.updateMany).not.toHaveBeenCalled();
  });

  it("matches a manual rep whose member id is unknown by competitor + name instead of duplicating it", async () => {
    m.db.radarRep.findMany.mockResolvedValue([
      {
        ...repRow({
          n: 1,
          linkedinUrl: "https://www.linkedin.com/in/jordan-example-vanity",
          linkedinProfileId: null,
          pinned: true,
        }),
        name: "Jordan Example1",
        addedByEmail: "owner@example.com",
      },
    ]);
    await ingestRosterItems(CTX, {
      items: [employee({ n: 1, title: "Account Executive" })],
    });
    expect(m.db.radarRep.createManyAndReturn).not.toHaveBeenCalled();
    expect(updateCalls()[0]?.where.id).toBe("rep_1");
    expect(updateCalls()[0]?.data.linkedinProfileId).toBe("ACoAAExampleId0001");
  });

  it("does not name-match a manual rep whose name is only its URL slug", async () => {
    m.db.radarRep.createManyAndReturn.mockResolvedValue([]);
    m.db.radarRep.findMany.mockResolvedValue([
      {
        ...repRow({
          n: 1,
          linkedinUrl: "https://www.linkedin.com/in/jordan-example1",
          linkedinProfileId: null,
          pinned: true,
        }),
        name: "jordan-example1",
        addedByEmail: "owner@example.com",
      },
    ]);
    await ingestRosterItems(CTX, {
      items: [employee({ n: 1, title: "Account Executive" })],
    });
    expect(m.db.radarRep.createManyAndReturn).toHaveBeenCalledTimes(1);
  });

  it("matches an existing manual rep by profile id and keeps its URL", async () => {
    m.db.radarRep.findMany.mockResolvedValue([
      repRow({
        n: 1,
        linkedinUrl: "https://www.linkedin.com/in/jordan-example-0001",
        pinned: true,
      }),
    ]);
    await ingestRosterItems(CTX, {
      items: [employee({ n: 1, title: "Account Executive" })],
    });
    expect(m.db.radarRep.createManyAndReturn).not.toHaveBeenCalled();
    expect(updateCalls()[0]?.data.linkedinUrl).toBeUndefined();
  });

  it("batches updates in transactions of 50", async () => {
    const rows = Array.from({ length: 120 }, (_, i) => repRow({ n: i + 1 }));
    m.db.radarRep.findMany.mockResolvedValue(rows);
    await ingestRosterItems(CTX, {
      items: rows.map((_, i) =>
        employee({ n: i + 1, title: "Account Executive" }),
      ),
    });
    expect(m.db.radarRep.updateMany).toHaveBeenCalledTimes(120);
    expect(m.db.$transaction).toHaveBeenCalledTimes(3);
  });
});

describe("selectRecheckCandidates", () => {
  beforeEach(() => {
    m.db.radarScan.findUnique.mockResolvedValue({
      id: "scan_roster_1",
      kind: "roster",
      startedAt: SCAN_STARTED,
      competitorIds: [],
    });
    m.db.radarApifyRun.findMany.mockResolvedValue([
      { status: "processed", apifyStatus: "SUCCEEDED" },
      { status: "processed", apifyStatus: "SUCCEEDED" },
      { status: "processed", apifyStatus: "SUCCEEDED" },
    ]);
  });

  it("returns nothing unless every roster run SUCCEEDED", async () => {
    m.db.radarApifyRun.findMany.mockResolvedValue([
      { status: "processed", apifyStatus: "SUCCEEDED" },
      { status: "failed", apifyStatus: "TIMED-OUT" },
    ]);
    await expect(
      selectRecheckCandidates("scan_roster_1", NOW),
    ).resolves.toEqual([]);
    expect(m.db.radarRep.findMany).not.toHaveBeenCalled();
    expect(m.db.radarRep.updateMany).not.toHaveBeenCalled();
  });

  it("a failed run only stops re-checks for its own competitor", async () => {
    m.db.radarApifyRun.findMany.mockResolvedValue([
      { status: "processed", apifyStatus: "SUCCEEDED", competitorId: "cmp_alpha" },
      { status: "failed", apifyStatus: "TIMED-OUT", competitorId: "cmp_beta" },
    ]);
    m.db.radarRep.findMany
      .mockResolvedValueOnce([{ competitorId: "cmp_alpha" }])
      .mockResolvedValueOnce([{ id: "rep_7", linkedinUrl: urlOf(7) }]);
    const out = await selectRecheckCandidates("scan_roster_1", NOW);
    expect(out.map((r) => r.id)).toEqual(["rep_7"]);
    const q = m.db.radarRep.findMany.mock.calls[1]?.[0];
    expect(q).toMatchObject({
      where: { competitorId: { notIn: ["cmp_beta"] } },
    });
  });

  it("selects unseen active reps of seen competitors (or pinned), capped, and marks them requested", async () => {
    m.db.radarRep.findMany
      .mockResolvedValueOnce([{ competitorId: "cmp_alpha" }])
      .mockResolvedValueOnce([
        { id: "rep_7", linkedinUrl: urlOf(7) },
        {
          id: "rep_8",
          linkedinUrl: "https://www.linkedin.com/in/max-example-0008",
        },
      ]);
    const out = await selectRecheckCandidates("scan_roster_1", NOW);
    expect(out.map((r) => r.id)).toEqual(["rep_7", "rep_8"]);

    const seenQuery = m.db.radarRep.findMany.mock.calls[0]?.[0];
    expect(seenQuery).toMatchObject({
      where: { lastSeenInRosterAt: { gte: SCAN_STARTED } },
      distinct: ["competitorId"],
    });
    const q = m.db.radarRep.findMany.mock.calls[1]?.[0];
    expect(q).toMatchObject({
      where: {
        status: "active",
        OR: [
          { lastSeenInRosterAt: null },
          { lastSeenInRosterAt: { lt: SCAN_STARTED } },
        ],
        AND: [
          { OR: [{ competitorId: { in: ["cmp_alpha"] } }, { pinned: true }] },
        ],
      },
      take: 200,
    });
    expect(m.db.radarRep.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["rep_7", "rep_8"] } },
      data: { recheckRequestedAt: NOW },
    });
  });

  it("a scoped scan (one competitor's roster) only re-checks that competitor's reps, pinned or not", async () => {
    m.db.radarScan.findUnique.mockResolvedValue({
      id: "scan_roster_1",
      kind: "roster",
      startedAt: SCAN_STARTED,
      competitorIds: ["cmp_beta"],
    });
    m.db.radarRep.findMany
      .mockResolvedValueOnce([{ competitorId: "cmp_beta" }])
      .mockResolvedValueOnce([{ id: "rep_9", linkedinUrl: urlOf(9) }]);
    const out = await selectRecheckCandidates("scan_roster_1", NOW);
    expect(out.map((r) => r.id)).toEqual(["rep_9"]);
    const q = m.db.radarRep.findMany.mock.calls[1]?.[0];
    expect(q).toMatchObject({
      where: { status: "active", competitorId: { in: ["cmp_beta"] } },
    });
  });

  it("a scoped scan keeps its scope when another run of it failed", async () => {
    m.db.radarScan.findUnique.mockResolvedValue({
      id: "scan_roster_1",
      kind: "roster",
      startedAt: SCAN_STARTED,
      competitorIds: ["cmp_alpha", "cmp_beta"],
    });
    m.db.radarApifyRun.findMany.mockResolvedValue([
      { status: "processed", apifyStatus: "SUCCEEDED", competitorId: "cmp_alpha" },
      { status: "failed", apifyStatus: "FAILED", competitorId: "cmp_beta" },
    ]);
    m.db.radarRep.findMany
      .mockResolvedValueOnce([{ competitorId: "cmp_alpha" }])
      .mockResolvedValueOnce([]);
    await selectRecheckCandidates("scan_roster_1", NOW);
    const q = m.db.radarRep.findMany.mock.calls[1]?.[0];
    expect(q).toMatchObject({
      where: {
        competitorId: { in: ["cmp_alpha", "cmp_beta"], notIn: ["cmp_beta"] },
      },
    });
  });

  it("a truncated roster query never feeds missing-rep re-checks for the competitors it searched", async () => {
    m.db.radarApifyRun.findMany.mockResolvedValue([
      {
        purpose: "roster_sales",
        status: "processed",
        apifyStatus: "SUCCEEDED",
        error: "apify_plan_limit",
        input: {
          companies: ["https://www.linkedin.com/company/alphavec-io"],
          maxItems: 600,
        },
      },
      {
        purpose: "roster_leaders",
        status: "processed",
        apifyStatus: "SUCCEEDED",
        error: null,
        input: {
          companies: ["https://www.linkedin.com/company/betagraph"],
          maxItems: 150,
        },
      },
    ]);
    m.db.radarCompetitor.findMany.mockResolvedValue([
      {
        id: "cmp_alpha",
        linkedinUrl: "https://www.linkedin.com/company/alphavec-io",
        linkedinUniversalName: "alphavec-io",
      },
      {
        id: "cmp_beta",
        linkedinUrl: "https://www.linkedin.com/company/betagraph",
        linkedinUniversalName: "betagraph",
      },
    ]);
    m.db.radarRep.findMany
      .mockResolvedValueOnce([
        { competitorId: "cmp_alpha" },
        { competitorId: "cmp_beta" },
      ])
      .mockResolvedValueOnce([{ id: "rep_9", linkedinUrl: urlOf(9) }]);
    const out = await selectRecheckCandidates("scan_roster_1", NOW);
    expect(out.map((r) => r.id)).toEqual(["rep_9"]);
    const q = m.db.radarRep.findMany.mock.calls[1]?.[0];
    // Alphavec's reps missing from the capped search are not candidates
    // (pinned ones neither); Betagraph's complete search still is.
    expect(q).toMatchObject({
      where: { status: "active", competitorId: { notIn: ["cmp_alpha"] } },
    });
  });

  it("a truncated query over every competitor skips missing-rep handling entirely", async () => {
    m.db.radarApifyRun.findMany.mockResolvedValue([
      {
        purpose: "roster_sales",
        status: "processed",
        apifyStatus: "SUCCEEDED",
        error: "apify_plan_limit",
        input: {
          companies: [
            "https://www.linkedin.com/company/alphavec-io",
            "https://www.linkedin.com/company/betagraph",
          ],
        },
      },
      {
        purpose: "roster_leaders",
        status: "processed",
        apifyStatus: "SUCCEEDED",
        error: "roster_truncated",
        input: {}, // companies unknown: every competitor counts as affected
      },
    ]);
    m.db.radarCompetitor.findMany.mockResolvedValue([
      {
        id: "cmp_alpha",
        linkedinUrl: "https://www.linkedin.com/company/alphavec-io",
        linkedinUniversalName: "alphavec-io",
      },
      {
        id: "cmp_beta",
        linkedinUrl: "https://www.linkedin.com/company/betagraph",
        linkedinUniversalName: "betagraph",
      },
    ]);
    await expect(
      selectRecheckCandidates("scan_roster_1", NOW),
    ).resolves.toEqual([]);
    expect(m.db.radarRep.findMany).not.toHaveBeenCalled();
    expect(m.db.radarRep.updateMany).not.toHaveBeenCalled();
  });

  it("a complete (not truncated) roster still re-checks missing reps for departures", async () => {
    m.db.radarApifyRun.findMany.mockResolvedValue([
      {
        purpose: "roster_sales",
        status: "processed",
        apifyStatus: "SUCCEEDED",
        error: null,
        input: {
          companies: ["https://www.linkedin.com/company/alphavec-io"],
        },
      },
    ]);
    m.db.radarRep.findMany
      .mockResolvedValueOnce([{ competitorId: "cmp_alpha" }])
      .mockResolvedValueOnce([{ id: "rep_7", linkedinUrl: urlOf(7) }]);
    const out = await selectRecheckCandidates("scan_roster_1", NOW);
    expect(out.map((r) => r.id)).toEqual(["rep_7"]);
    const q = m.db.radarRep.findMany.mock.calls[1]?.[0] as {
      where: object;
    };
    expect(q.where).not.toHaveProperty("competitorId");
    expect(m.db.radarCompetitor.findMany).not.toHaveBeenCalled();
    expect(m.db.radarRep.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["rep_7"] } },
      data: { recheckRequestedAt: NOW },
    });
  });

  it("only pinned reps qualify when no competitor had a rep seen", async () => {
    m.db.radarRep.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    await selectRecheckCandidates("scan_roster_1", NOW);
    const q = m.db.radarRep.findMany.mock.calls[1]?.[0];
    expect(q).toMatchObject({ where: { AND: [{ OR: [{ pinned: true }] }] } });
  });
});

describe("applyRepRechecks", () => {
  function profile(o: {
    query: string;
    company: string;
    companyUrl: string;
    title: string;
  }): JsonValue {
    return {
      id: "ACoAAOtherId9999",
      firstName: "Jordan",
      lastName: "Example",
      linkedinUrl: "https://www.linkedin.com/in/jordan-example-0001",
      publicIdentifier: "jordan-example-0001",
      originalQuery: o.query,
      currentPosition: [
        {
          position: o.title,
          companyName: o.company,
          companyLinkedinUrl: o.companyUrl,
        },
      ],
    };
  }

  it("rep leaves the company: departed with the new company and an event", async () => {
    m.db.radarRep.findMany.mockResolvedValue([repRow({ n: 1 })]);
    const res = await applyRepRechecks(CTX, {
      repIds: ["rep_1"],
      items: [
        profile({
          query: urlOf(1),
          company: "Example Corp",
          companyUrl: "https://www.linkedin.com/company/example-corp",
          title: "Account Executive",
        }),
      ],
      runSucceeded: true,
    });
    expect(res).toEqual({
      stillActive: 0,
      departed: 1,
      outOfScope: 0,
      missed: 0,
    });
    expect(updateCalls()[0]?.data).toMatchObject({
      status: "departed",
      departedAt: NOW,
      departedToCompany: "Example Corp",
      statusChangedAt: NOW,
    });
    expect(updateCalls()[0]?.data.lastSeenInRosterAt).toBeUndefined();
    expect(eventsWritten()).toEqual([
      expect.objectContaining({
        repId: "rep_1",
        type: "departed",
        toValue: "Example Corp",
        source: "auto",
        scanId: "scan_roster_1",
      }),
    ]);
  });

  it("still at the competitor with a tracked title: stays active (search miss)", async () => {
    m.db.radarRep.findMany.mockResolvedValue([repRow({ n: 1 })]);
    const res = await applyRepRechecks(CTX, {
      repIds: ["rep_1"],
      items: [
        profile({
          query: urlOf(1),
          company: "Alphavec",
          companyUrl: "https://www.linkedin.com/company/alphavec-io",
          title: "Senior Account Executive",
        }),
      ],
      runSucceeded: true,
    });
    expect(res.stillActive).toBe(1);
    expect(updateCalls()[0]?.data).toMatchObject({
      lastSeenInRosterAt: NOW,
      recheckRequestedAt: null,
      recheckMisses: 0,
    });
    expect(m.db.radarRepEvent.createMany).not.toHaveBeenCalled();
  });

  it("still there with an untracked title: out_of_scope (pinned reps stay)", async () => {
    m.db.radarRep.findMany.mockResolvedValue([
      repRow({ n: 1 }),
      repRow({ n: 2, pinned: true }),
    ]);
    const res = await applyRepRechecks(CTX, {
      repIds: ["rep_1", "rep_2"],
      items: [
        profile({
          query: urlOf(1),
          company: "Alphavec",
          companyUrl: "https://www.linkedin.com/company/alphavec-io",
          title: "Marketing Manager",
        }),
        profile({
          query: urlOf(2),
          company: "Alphavec",
          companyUrl: "https://www.linkedin.com/company/alphavec-io",
          title: "Marketing Manager",
        }),
      ],
      runSucceeded: true,
    });
    expect(res).toEqual({
      stillActive: 1,
      departed: 0,
      outOfScope: 1,
      missed: 0,
    });
  });

  it("not returned: recheckMisses += 1 only when the run succeeded", async () => {
    m.db.radarRep.findMany.mockResolvedValue([repRow({ n: 1 })]);
    const ok = await applyRepRechecks(CTX, {
      repIds: ["rep_1"],
      items: [],
      runSucceeded: true,
    });
    expect(ok.missed).toBe(1);
    expect(m.db.radarRep.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["rep_1"] }, status: "active" },
      data: { recheckMisses: { increment: 1 } },
    });

    m.db.radarRep.updateMany.mockClear();
    const failed = await applyRepRechecks(CTX, {
      repIds: ["rep_1"],
      items: [],
      runSucceeded: false,
    });
    expect(failed.missed).toBe(1);
    expect(m.db.radarRep.updateMany).not.toHaveBeenCalled();
  });

  it("matches by exact URL only: /in/alex never takes /in/alexander's profile", async () => {
    const alex = "https://www.linkedin.com/in/alex-example";
    const alexander = "https://www.linkedin.com/in/alex-exampleander";
    m.db.radarRep.findMany.mockResolvedValue([
      repRow({
        n: 1,
        linkedinUrl: alex,
        linkedinProfileId: null,
        pinned: true,
      }),
      repRow({
        n: 2,
        linkedinUrl: alexander,
        linkedinProfileId: null,
        pinned: true,
      }),
    ]);
    const res = await applyRepRechecks(CTX, {
      repIds: ["rep_1", "rep_2"],
      items: [
        {
          ...(profile({
            query: alexander,
            company: "Example Corp",
            companyUrl: "https://www.linkedin.com/company/example-corp",
            title: "Account Executive",
          }) as object),
          id: "ACoAAAlexanderId01",
          publicIdentifier: "alex-exampleander",
          linkedinUrl: alexander,
        },
      ],
      runSucceeded: true,
    });
    // Only rep_2 (alexander) is decided; rep_1 is a miss, not "departed".
    expect(res).toEqual({
      stillActive: 0,
      departed: 1,
      outOfScope: 0,
      missed: 1,
    });
    const departed = updateCalls().filter((c) => c.data.status === "departed");
    expect(departed.map((c) => c.where.id)).toEqual(["rep_2"]);
  });

  it("learns the member id and vanity URL of a manually added rep", async () => {
    m.db.radarRep.findMany.mockResolvedValue([
      repRow({
        n: 1,
        linkedinUrl: "https://www.linkedin.com/in/jordan-example-0001",
        linkedinProfileId: null,
        pinned: true,
      }),
    ]);
    await applyRepRechecks(CTX, {
      repIds: ["rep_1"],
      items: [
        profile({
          query: "https://www.linkedin.com/in/jordan-example-0001",
          company: "Alphavec",
          companyUrl: "https://www.linkedin.com/company/alphavec-io",
          title: "Account Executive",
        }),
      ],
      runSucceeded: true,
    });
    expect(m.db.radarRep.updateMany).toHaveBeenCalledWith({
      where: { id: "rep_1", linkedinProfileId: null },
      data: { linkedinProfileId: "ACoAAOtherId9999" },
    });
    expect(m.db.radarRep.updateMany).toHaveBeenCalledWith({
      where: { id: "rep_1", vanityUrl: null },
      data: {
        vanityUrl: "https://www.linkedin.com/in/jordan-example-0001",
      },
    });
  });

  it("folds an unpinned roster duplicate into the manual rep", async () => {
    m.db.radarRep.findMany.mockResolvedValue([
      repRow({
        n: 1,
        linkedinUrl: "https://www.linkedin.com/in/jordan-example-0001",
        linkedinProfileId: null,
        pinned: true,
      }),
    ]);
    m.db.radarRep.findUnique.mockImplementation(
      async (a: { where: { id?: string; linkedinProfileId?: string } }) =>
        a.where.linkedinProfileId
          ? { id: "rep_dup" }
          : {
              pinned: false,
              linkedinProfileId: "ACoAAOtherId9999",
              lastSeenInRosterAt: NOW,
            },
    );
    m.db.radarSignal.findMany.mockImplementation(
      async (a: { where: { repId: string } }) =>
        a.where.repId === "rep_dup"
          ? [
              {
                id: "s_dup_1",
                kind: "reaction",
                externalId: "x1",
                publishedAt: null,
              },
              {
                id: "s_dup_2",
                kind: "reaction",
                externalId: "x2",
                publishedAt: NOW,
              },
            ]
          : [
              {
                id: "s_keep_1",
                kind: "reaction",
                externalId: "x1",
                publishedAt: null,
              },
              {
                id: "s_keep_2",
                kind: "reaction",
                externalId: "x2",
                publishedAt: null,
              },
            ],
    );
    await applyRepRechecks(CTX, {
      repIds: ["rep_1"],
      items: [
        profile({
          query: "https://www.linkedin.com/in/jordan-example-0001",
          company: "Alphavec",
          companyUrl: "https://www.linkedin.com/company/alphavec-io",
          title: "Account Executive",
        }),
      ],
      runSucceeded: true,
    });
    // x1: both unposted -> the duplicate's copy goes; x2: only the
    // duplicate's copy was posted -> it is kept and the manual copy goes.
    expect(m.db.radarSignal.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ["s_dup_1", "s_keep_2"] } },
    });
    expect(m.db.radarSignal.updateMany).toHaveBeenCalledWith({
      where: { repId: "rep_dup" },
      data: { repId: "rep_1" },
    });
    expect(m.db.radarRepEvent.updateMany).toHaveBeenCalledWith({
      where: { repId: "rep_dup" },
      data: { repId: "rep_1" },
    });
    expect(m.db.radarRep.delete).toHaveBeenCalledWith({
      where: { id: "rep_dup" },
    });
    expect(m.db.radarRep.updateMany).toHaveBeenCalledWith({
      where: { id: "rep_1", linkedinProfileId: null },
      data: { linkedinProfileId: "ACoAAOtherId9999", lastSeenInRosterAt: NOW },
    });
  });

  it("maps profiles back by profile id when originalQuery is missing", async () => {
    m.db.radarRep.findMany.mockResolvedValue([
      repRow({ n: 1, linkedinProfileId: "ACoAAOtherId9999" }),
    ]);
    const item = profile({
      query: "",
      company: "Example Corp",
      companyUrl: "https://www.linkedin.com/company/example-corp",
      title: "AE",
    });
    const res = await applyRepRechecks(CTX, {
      repIds: ["rep_1"],
      items: [item],
      runSucceeded: true,
    });
    expect(res.departed).toBe(1);
  });
});

describe("writeRepEvents", () => {
  it("writes one row per event with the meta", async () => {
    const at = new Date("2026-10-19T14:00:00.000Z");
    // The mocked db doubles as the transaction client.
    await writeRepEvents(
      m.db as never,
      { id: "rep_1", competitorId: "cmp_alpha" },
      [{ type: "excluded", fromValue: "active", toValue: "not sales" }],
      { source: "manual", actorEmail: "owner@example.com", scanId: null, at },
    );
    expect(eventsWritten()).toEqual([
      {
        repId: "rep_1",
        competitorId: "cmp_alpha",
        type: "excluded",
        fromValue: "active",
        toValue: "not sales",
        at,
        source: "manual",
        actorEmail: "owner@example.com",
        scanId: null,
      },
    ]);
  });

  it("writes nothing for no events", async () => {
    await writeRepEvents(
      m.db as never,
      { id: "rep_1", competitorId: "cmp_alpha" },
      [],
      {
        source: "auto",
        actorEmail: null,
        scanId: "scan_roster_1",
        at: NOW,
      },
    );
    expect(m.db.radarRepEvent.createMany).not.toHaveBeenCalled();
  });
});

describe("buildRosterDigestParts", () => {
  it("passes this scan's auto events and manual events since the last roster scan to the builder", async () => {
    const completedAt = new Date("2026-10-19T13:40:00.000Z");
    const previousCompletedAt = new Date("2026-10-12T13:40:00.000Z");
    m.db.radarScan.findUnique.mockResolvedValue({
      id: "scan_roster_1",
      kind: "roster",
      startedAt: SCAN_STARTED,
      completedAt,
      competitorIds: [],
    });
    m.db.radarScan.findFirst.mockResolvedValue({
      completedAt: previousCompletedAt,
    });
    m.db.radarRepEvent.findMany.mockResolvedValue([
      {
        type: "role_changed",
        fromValue: "ae",
        toValue: "sales_leader",
        source: "auto",
        actorEmail: null,
        rep: {
          name: "Lee Example",
          role: "sales_leader",
          linkedinUrl: urlOf(5),
          vanityUrl: "https://www.linkedin.com/in/lee-example-0005",
          competitor: { name: "Alphavec" },
        },
      },
      {
        type: "ceo_changed",
        fromValue: "ceo",
        toValue: "not_ceo",
        source: "auto",
        actorEmail: null,
        rep: {
          name: "Kim Example",
          role: "ceo_founder",
          linkedinUrl: urlOf(7),
          vanityUrl: null,
          competitor: { name: "Alphavec" },
        },
      },
      {
        type: "excluded",
        fromValue: "active",
        toValue: "not sales",
        source: "manual",
        actorEmail: "owner@example.com",
        rep: {
          name: "Jo Example",
          role: "sdr_bdr",
          linkedinUrl: urlOf(6),
          vanityUrl: null,
          competitor: { name: "Betagraph" },
        },
      },
    ]);
    m.db.radarCompetitor.findMany.mockResolvedValue([
      { name: "Alphavec", _count: { reps: 4 } },
      { name: "Betagraph", _count: { reps: 2 } },
    ]);
    m.db.radarApifyRun.count.mockResolvedValue(1);
    m.db.radarApifyRun.findMany.mockResolvedValue([]);
    m.buildRosterMessages.mockReturnValue([
      { fallbackText: "Roster refresh", blocks: [] },
    ]);

    const parts = await buildRosterDigestParts("scan_roster_1");
    expect(parts).toHaveLength(1);

    // The manual-change window starts at the last roster scan whose digest
    // was built and sent (a budget-skipped scan only gets a plain notice).
    const prevWhere = m.db.radarScan.findFirst.mock.calls[0]?.[0] as {
      where: object;
    };
    expect(prevWhere.where).toMatchObject({
      kind: "roster",
      OR: [{ error: null }, { error: { startsWith: "apify_plan_limit" } }],
      noticeSentAt: { not: null },
    });

    const where = m.db.radarRepEvent.findMany.mock.calls[0]?.[0] as {
      where: object;
    };
    expect(where.where).toEqual({
      OR: [
        { scanId: "scan_roster_1", source: "auto" },
        { source: "manual", at: { gt: previousCompletedAt, lte: completedAt } },
      ],
    });
    expect(m.buildRosterMessages).toHaveBeenCalledWith({
      changes: [
        {
          type: "role_changed",
          name: "Lee Example",
          roleLabel: "Sales leader",
          competitorName: "Alphavec",
          linkedinUrl: "https://www.linkedin.com/in/lee-example-0005",
          fromValue: "AE",
          toValue: "Sales leader",
          source: "auto",
          actorEmail: null,
        },
        {
          type: "ceo_changed",
          name: "Kim Example",
          roleLabel: "CEO/Founder",
          competitorName: "Alphavec",
          linkedinUrl: urlOf(7),
          fromValue: "true",
          toValue: "false",
          source: "auto",
          actorEmail: null,
        },
        {
          type: "excluded",
          name: "Jo Example",
          roleLabel: "SDR/BDR",
          competitorName: "Betagraph",
          linkedinUrl: urlOf(6),
          fromValue: "active",
          toValue: "not sales",
          source: "manual",
          actorEmail: "owner@example.com",
        },
      ],
      activeByCompetitor: [
        { name: "Alphavec", active: 4 },
        { name: "Betagraph", active: 2 },
      ],
      runsFailed: 1,
        runsTotal: 0,
      planRefusedRuns: 0,
      newCompetitors: [],
      truncation: null,
      scanLabel: rosterSlot(SCAN_STARTED).label,
      dashboardUrl: "https://radar.example.com/dashboard/radar?view=reps",
    });
  });

  it("groups each event under the competitor recorded on it, with the role at the time", async () => {
    m.db.radarScan.findUnique.mockResolvedValue({
      id: "scan_roster_1",
      kind: "roster",
      startedAt: SCAN_STARTED,
      completedAt: NOW,
      competitorIds: [],
    });
    m.db.radarScan.findFirst.mockResolvedValue(null);
    const rep = {
      name: "Lee Example",
      role: "sales_leader",
      linkedinUrl: urlOf(5),
      vanityUrl: null,
      competitor: { name: "Betagraph" }, // current competitor after the move
    };
    m.db.radarRepEvent.findMany.mockResolvedValue([
      {
        type: "departed",
        fromValue: "active",
        toValue: "Betagraph",
        source: "auto",
        actorEmail: null,
        competitor: { name: "Alphavec" },
        rep,
      },
      {
        type: "joined",
        fromValue: "departed",
        toValue: "ae",
        source: "auto",
        actorEmail: null,
        competitor: { name: "Betagraph" },
        rep,
      },
    ]);
    m.db.radarCompetitor.findMany.mockResolvedValue([]);
    m.db.radarApifyRun.count.mockResolvedValue(0);
    m.buildRosterMessages.mockReturnValue([]);
    await buildRosterDigestParts("scan_roster_1");
    const arg = m.buildRosterMessages.mock.calls[0]?.[0] as {
      changes: Array<{
        type: string;
        competitorName: string;
        roleLabel: string;
      }>;
    };
    expect(
      arg.changes.map((c) => [c.type, c.competitorName, c.roleLabel]),
    ).toEqual([
      ["departed", "Alphavec", "Sales leader"],
      ["joined", "Betagraph", "AE"],
    ]);
  });

  it("passes a truncated roster run's counts to the builder", async () => {
    m.db.radarScan.findUnique.mockResolvedValue({
      id: "scan_roster_1",
      kind: "roster",
      startedAt: SCAN_STARTED,
      completedAt: NOW,
      competitorIds: [],
    });
    m.db.radarScan.findFirst.mockResolvedValue(null);
    m.db.radarRepEvent.findMany.mockResolvedValue([]);
    m.db.radarCompetitor.findMany.mockResolvedValue([]);
    m.db.radarApifyRun.count.mockResolvedValue(0);
    m.db.radarApifyRun.findMany.mockResolvedValue([
      {
        purpose: "roster_sales",
        status: "processed",
        error: "apify_plan_limit",
        itemCount: 25,
        maxItems: 600,
        totalAvailable: 365,
      },
      {
        purpose: "roster_solutions",
        status: "processed",
        error: null,
        itemCount: 3,
        maxItems: 200,
        totalAvailable: 3,
      },
    ]);
    m.buildRosterMessages.mockReturnValue([]);
    await buildRosterDigestParts("scan_roster_1");
    const arg = m.buildRosterMessages.mock.calls[0]?.[0] as {
      truncation: object | null;
    };
    expect(arg.truncation).toMatchObject({
      returned: 25,
      available: 365,
      availableExact: true,
      planCapped: 1,
      queries: [{ purpose: "roster_sales", returned: 25, available: 365 }],
    });
  });

  it("reports competitors added in the last day that a scoped scan covered", async () => {
    const completedAt = new Date("2026-10-26T13:40:00.000Z");
    m.db.radarScan.findUnique.mockResolvedValue({
      id: "scan_roster_1",
      kind: "roster",
      startedAt: SCAN_STARTED,
      completedAt,
      competitorIds: ["comp_new_1", "comp_new_2"],
    });
    m.db.radarScan.findFirst.mockResolvedValue(null);
    m.db.radarRepEvent.findMany.mockResolvedValue([]);
    m.db.radarCompetitor.findMany.mockImplementation(
      async (a: { where?: { id?: object } }) =>
        a.where?.id
          ? [
              { id: "comp_new_1", name: "Exampla" },
              { id: "comp_new_2", name: "Zeta Search" },
            ]
          : [],
    );
    m.db.radarRep.findMany.mockResolvedValue([
      { competitorId: "comp_new_1", role: "ae", isCeo: false },
      { competitorId: "comp_new_1", role: "ceo_founder", isCeo: false },
      { competitorId: "comp_new_1", role: "sales_leader", isCeo: true },
      { competitorId: "comp_new_2", role: "sdr_bdr", isCeo: false },
    ]);
    m.categoriesByCompetitor.mockResolvedValue(
      new Map([
        [
          "comp_new_1",
          [
            {
              id: "cat_1",
              slug: "graph-db",
              label: "Graph Database",
              color: null,
            },
            {
              id: "cat_2",
              slug: "vector-db",
              label: "Vector Database",
              color: null,
            },
          ],
        ],
      ]),
    );
    m.db.radarApifyRun.count.mockResolvedValue(1);
    m.db.radarApifyRun.findMany.mockResolvedValue([
      {
        purpose: "roster_leaders",
        status: "failed",
        error: "apify_plan_limit",
        itemCount: 0,
        maxItems: 60,
        totalAvailable: null,
        apifyRunId: null,
      },
    ]);
    m.buildRosterMessages.mockReturnValue([]);
    await buildRosterDigestParts("scan_roster_1");

    const newWhere = m.db.radarCompetitor.findMany.mock.calls.find(
      (c) => (c[0] as { where?: { id?: object } }).where?.id,
    )?.[0] as { where: object };
    expect(newWhere.where).toEqual({
      id: { in: ["comp_new_1", "comp_new_2"] },
      source: { in: ["manual", "agent"] },
      createdAt: { gte: new Date("2026-10-25T13:40:00.000Z") },
    });
    expect(m.db.radarRep.findMany).toHaveBeenCalledWith({
      where: {
        competitorId: { in: ["comp_new_1", "comp_new_2"] },
        status: "active",
      },
      select: { competitorId: true, role: true, isCeo: true },
    });
    expect(m.categoriesByCompetitor).toHaveBeenCalledWith([
      "comp_new_1",
      "comp_new_2",
    ]);
    const arg = m.buildRosterMessages.mock.calls[0]?.[0] as {
      newCompetitors: object[];
      planRefusedRuns: number;
    };
    expect(arg.newCompetitors).toEqual([
      {
        name: "Exampla",
        categories: ["Graph Database", "Vector Database"],
        reps: 3,
        ceos: 2,
      },
      { name: "Zeta Search", categories: [], reps: 1, ceos: 0 },
    ]);
    expect(arg.planRefusedRuns).toBe(1);
  });

  it("an unscoped roster scan reports no new competitors", async () => {
    m.db.radarScan.findUnique.mockResolvedValue({
      id: "scan_roster_1",
      kind: "roster",
      startedAt: SCAN_STARTED,
      completedAt: NOW,
      competitorIds: [],
    });
    m.db.radarScan.findFirst.mockResolvedValue(null);
    m.db.radarRepEvent.findMany.mockResolvedValue([]);
    m.db.radarCompetitor.findMany.mockResolvedValue([]);
    m.db.radarApifyRun.count.mockResolvedValue(0);
    m.db.radarApifyRun.findMany.mockResolvedValue([]);
    m.buildRosterMessages.mockReturnValue([]);
    await buildRosterDigestParts("scan_roster_1");
    expect(m.db.radarCompetitor.findMany).toHaveBeenCalledTimes(1);
    expect(m.categoriesByCompetitor).not.toHaveBeenCalled();
    const arg = m.buildRosterMessages.mock.calls[0]?.[0] as {
      newCompetitors: object[];
    };
    expect(arg.newCompetitors).toEqual([]);
  });

  it("returns no parts for a non-roster scan", async () => {
    m.db.radarScan.findUnique.mockResolvedValue({
      id: "scan_activity_1",
      kind: "activity",
      startedAt: SCAN_STARTED,
      completedAt: null,
    });
    await expect(buildRosterDigestParts("scan_activity_1")).resolves.toEqual(
      [],
    );
    expect(m.buildRosterMessages).not.toHaveBeenCalled();
  });
});
