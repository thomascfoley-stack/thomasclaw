import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  HydraAppItem,
  HydraKnowledgeWriteResult,
} from "~/server/clients/hydradb";
import type { SourceAdapter, SourcePage } from "./adapters/types";

// "Share with the company brain" end to end over the real sync runner, with
// synthetic Fireflies pages and an in-memory ledger: the dual write, the
// checkpoint rule (only after both copies are durable), deletions reaching
// the company brain, unsharing, losing employee status, and failures that
// must neither lose the personal write nor skip a record.

type Cell = string | number | boolean | Date | null | undefined;
type Row = Record<string, Cell>;
type Cond = Cell | { in: string[] } | { not: null } | { lt: Date };
type Where = Record<string, Cond | Where[]>;

const fake = vi.hoisted(() => {
  const isOp = (
    cond: object,
  ): cond is { in?: string[]; not?: null; lt?: Date } =>
    !(cond instanceof Date);
  function matches(row: Row, where: Where): boolean {
    return Object.entries(where).every(([key, cond]) => {
      if (key === "OR") return (cond as Where[]).some((w) => matches(row, w));
      const value = row[key];
      if (cond === null) return value === null || value === undefined;
      if (typeof cond === "object" && isOp(cond as object)) {
        const op = cond as { in?: string[]; not?: null; lt?: Date };
        if (op.in) return op.in.includes(String(value));
        if ("not" in op) return value !== null && value !== undefined;
        if (op.lt) return value instanceof Date && value < op.lt;
      }
      return value === cond;
    });
  }
  return {
    matches,
    source: {} as Row,
    records: [] as Row[],
    sourceWrites: [] as Row[],
    runs: [] as Row[],
    nextId: 1,
  };
});

const mocks = vi.hoisted(() => ({
  hydraBatch:
    vi.fn<
      (params: {
        collection: string;
        items: HydraAppItem[];
      }) => Promise<HydraKnowledgeWriteResult[]>
    >(),
  hydraDelete:
    vi.fn<(params: { collection: string; ids: string[] }) => Promise<number>>(),
  fetchPage: vi.fn<(input: object) => Promise<SourcePage>>(),
  accountsList: vi.fn(),
  ensureMembership: vi.fn<(userId: string) => Promise<string | null>>(),
  findMembership: vi.fn(),
  brainForRemoval:
    vi.fn<() => Promise<{ spaceId: string; collection: string } | null>>(),
  recordSpaceItem:
    vi.fn<
      (params: {
        spaceId: string;
        hydraId: string;
        kind: string;
        label: string;
      }) => Promise<void>
    >(),
  forgetSpaceItems:
    vi.fn<(spaceId: string, hydraIds: readonly string[]) => Promise<void>>(),
  logSpaceEvent:
    vi.fn<
      (spaceId: string, event: { kind: string; label: string }) => Promise<void>
    >(),
  requireCompanyMembership: vi.fn(),
  recordActivity: vi.fn(),
  sourceFindMany: vi.fn(),
}));

vi.mock("~/server/clients/db", () => ({
  db: {
    assistantSource: {
      updateMany: async (args: { where: Where; data: Row }) => {
        if (!fake.matches(fake.source, args.where)) return { count: 0 };
        Object.assign(fake.source, args.data);
        fake.sourceWrites.push(args.data);
        return { count: 1 };
      },
      update: async (args: { data: Row }) => {
        Object.assign(fake.source, args.data);
        fake.sourceWrites.push(args.data);
        return fake.source;
      },
      findUnique: async () => ({
        ...fake.source,
        instance: { id: "inst1", userId: "ana" },
      }),
      count: async (args: { where: Where }) =>
        fake.matches(fake.source, args.where) ? 1 : 0,
      findMany: mocks.sourceFindMany,
    },
    assistantSyncRun: {
      updateMany: async () => ({ count: 0 }),
      create: async () => ({ id: "run1" }),
      update: async (args: { data: Row }) => {
        fake.runs.push(args.data);
        return {};
      },
    },
    assistantSourceRecord: {
      findMany: async (args: { where: Where; take?: number }) =>
        fake.records
          .filter((row) => fake.matches(row, args.where))
          .slice(0, args.take ?? 1_000)
          .map((row) => ({ ...row })),
      count: async (args: { where: Where }) =>
        fake.records.filter((row) => fake.matches(row, args.where)).length,
      updateMany: async (args: { where: Where; data: Row }) => {
        const hit = fake.records.filter((row) => fake.matches(row, args.where));
        for (const row of hit) Object.assign(row, args.data);
        return { count: hit.length };
      },
      upsert: async (args: {
        where: {
          sourceId_externalId: { sourceId: string; externalId: string };
        };
        create: Row;
        update: Row;
      }) => {
        const key = args.where.sourceId_externalId;
        const row = fake.records.find(
          (r) => r.sourceId === key.sourceId && r.externalId === key.externalId,
        );
        if (row) Object.assign(row, args.update);
        else
          fake.records.push({
            id: `r${fake.nextId++}`,
            companyHydraId: null,
            companyHash: null,
            ...args.create,
          });
        return {};
      },
    },
    user: {
      findUnique: async () => ({
        timezone: "UTC",
        name: "Ana Diaz",
        email: "ana@hydradb.com",
      }),
    },
  },
}));
vi.mock("~/server/clients/composio", () => ({
  getComposioForInstance: async () => ({
    client: { connectedAccounts: { list: mocks.accountsList } },
    composioUserId: "trustclaw_ana",
    instanceId: "inst1",
  }),
  getComposioForUser: vi.fn(),
}));
vi.mock("~/server/clients/hydradb", () => ({
  HydraError: class HydraError extends Error {
    constructor(
      message: string,
      readonly status?: number,
    ) {
      super(message);
    }
  },
  HYDRA_NO_RESULT_ERROR: "HydraDB accepted the request but returned no result",
  hydraCollectionFor: (instanceId: string) => `col_${instanceId}`,
  hydraIngestAppKnowledgeBatch: mocks.hydraBatch,
  hydraDeleteKnowledge: mocks.hydraDelete,
  hydraKnowledgeStatus: async () => ({ status: "completed", found: true }),
  isHydraConfigured: () => true,
}));
vi.mock("./adapters", () => ({
  adapterFor: (): SourceAdapter => ({
    kind: "fireflies_transcripts",
    toolkitSlug: "fireflies",
    readSlugs: ["FIREFLIES_GET_TRANSCRIPTS"],
    fetchPage: mocks.fetchPage,
  }),
}));
vi.mock("~/server/office/spaces/company", () => ({
  ensureCompanyMembershipForUserId: mocks.ensureMembership,
  companyBrainForRemoval: mocks.brainForRemoval,
  requireCompanyMembership: mocks.requireCompanyMembership,
}));
vi.mock("~/server/office/spaces/access", () => ({
  findSpaceMembership: mocks.findMembership,
  spaceCollection: (membership: { space: { id: string } }) =>
    `col_space_${membership.space.id}`,
}));
vi.mock("~/server/office/spaces/items", () => ({
  recordSpaceItem: mocks.recordSpaceItem,
  forgetSpaceItems: mocks.forgetSpaceItems,
}));
vi.mock("~/server/office/spaces/log", () => ({
  firstName: (name: string | null | undefined) =>
    name?.split(" ")[0] ?? "Someone",
  logSpaceEvent: mocks.logSpaceEvent,
}));
vi.mock("~/server/company/access", () => ({
  isCompanyMember: (user: { email: string; emailVerified: boolean } | null) =>
    Boolean(user?.emailVerified && user.email.endsWith("@hydradb.com")),
}));
vi.mock("~/server/api/routers/trustclaw/knowledge-service", () => ({
  instanceIdForUser: async () => "inst1",
}));
vi.mock("~/server/api/routers/trustclaw/activity-memory", () => ({
  recordActivityForUser: mocks.recordActivity,
}));

import {
  companyRecordId,
  UNTRUSTED_LINE,
} from "~/server/office/spaces/documents";
import {
  purgeInstanceCompanyCopies,
  sweepCompanyCopies,
} from "./company-share";
import { contentHash, sourceRecordHydraId } from "./ids";
import { setSourceCompanyShare } from "./manage";
import { syncSource } from "./sync-runner";

const PERSONAL = "col_inst1";
const COMPANY = "col_space_space1";
const membership = {
  space: {
    id: "space1",
    name: "HydraDB",
    ownerUserId: "thomas",
    smokeBreakEnabled: false,
    company: true,
  },
  userId: "ana",
  role: "member" as const,
  emailIdeas: false,
};
const ana = {
  id: "ana",
  email: "ana@hydradb.com",
  emailVerified: true,
  name: "Ana Diaz",
};

// A Fireflies meeting as the adapter renders it.
const meeting = {
  externalId: "ff_1",
  version: "2026-10-20T15:00:00.000Z|30|12",
  title: "Weekly pipeline review",
  text: "Meeting: Weekly pipeline review\nParticipants: Ana Diaz <ana@hydradb.com>, Priya <priya@genpact.com>\n\nSummary:\nGenpact wants a CrewAI reference app.",
  url: "https://app.fireflies.ai/view/ff_1",
  occurredAt: new Date("2026-10-20T15:00:00Z"),
  metadata: {
    meeting: "ff_1",
    day: "2026-10-20",
    people: "ana@hydradb.com,priya@genpact.com",
  },
};
const meetingHash = contentHash([
  meeting.version,
  meeting.title,
  meeting.text,
  meeting.url,
]);
const asrcId = sourceRecordHydraId("inst1", "fireflies_transcripts", "ff_1");
const copyId = companyRecordId(asrcId);

function page(partial: Partial<SourcePage>): SourcePage {
  return {
    items: [],
    deletedExternalIds: [],
    checkpoint: { v: 1, since: "2026-10-20" },
    hasMore: false,
    passCompleted: true,
    notices: [],
    ...partial,
  };
}

function record(partial: Row): Row {
  return {
    id: `r${fake.nextId++}`,
    sourceId: "src1",
    instanceId: "inst1",
    externalId: "ff_1",
    hydraId: asrcId,
    contentHash: meetingHash,
    status: "completed",
    deletePending: false,
    deletedAt: null,
    companyHydraId: null,
    companyHash: null,
    ...partial,
  };
}

function batchesTo(collection: string) {
  return mocks.hydraBatch.mock.calls.filter(
    ([call]) => call.collection === collection,
  );
}

function checkpointWrites() {
  return fake.sourceWrites.filter((data) => data.checkpoint !== undefined);
}

const sync = () =>
  syncSource({
    sourceId: "src1",
    trigger: "cron",
    deadlineAt: Date.now() + 60_000,
  });

beforeEach(() => {
  vi.resetAllMocks();
  fake.source = {
    id: "src1",
    instanceId: "inst1",
    toolkitSlug: "fireflies",
    connectedAccountId: "ca1",
    kind: "fireflies_transcripts",
    status: "active",
    backfillDays: 30,
    exclusions: null,
    checkpoint: null,
    backfillCompletedAt: null,
    recordCount: 0,
    shareWithCompany: true,
    syncLockedAt: null,
    syncLockedBy: null,
  };
  fake.records = [];
  fake.sourceWrites = [];
  fake.runs = [];
  mocks.accountsList.mockResolvedValue({
    items: [{ id: "ca1", status: "ACTIVE", isDisabled: false }],
  });
  mocks.ensureMembership.mockResolvedValue("space1");
  mocks.findMembership.mockResolvedValue(membership);
  mocks.brainForRemoval.mockResolvedValue({
    spaceId: "space1",
    collection: COMPANY,
  });
  mocks.hydraBatch.mockImplementation(async ({ items }) =>
    items.map((source) => ({ id: source.id, status: "queued" as const })),
  );
  mocks.hydraDelete.mockResolvedValue(1);
  mocks.recordSpaceItem.mockResolvedValue(undefined);
  mocks.forgetSpaceItems.mockResolvedValue(undefined);
  mocks.logSpaceEvent.mockResolvedValue(undefined);
});

describe("sharing a source with the company brain", () => {
  it("writes each record to the user's memory, then to the company brain with provenance, then advances the checkpoint", async () => {
    mocks.fetchPage.mockResolvedValueOnce(page({ items: [meeting] }));
    const outcome = await sync();

    const personal = batchesTo(PERSONAL);
    const company = batchesTo(COMPANY);
    expect(personal).toHaveLength(1);
    expect(company).toHaveLength(1);
    expect(personal[0]![0].items[0]!.id).toBe(asrcId);
    const copy = company[0]![0].items[0]!;
    expect(copy.id).toBe(copyId);
    expect(copy.provider).toBe("fireflies");
    expect(copy.externalId).toBe(asrcId);
    expect(copy.fields.kind).toBe("meeting");
    const copyBody = copy.fields.body;
    expect(copy.id).toMatch(/^space_source_[a-f0-9]{32}$/);
    expect(copyBody).toMatch(
      /^From Ana's Fireflies meeting transcripts, shared by Ana \(ana@hydradb\.com\) in the HydraDB space/,
    );
    expect(copyBody).toContain(UNTRUSTED_LINE);
    expect(copyBody).toContain("Genpact wants a CrewAI reference app.");
    expect(copy.timestamp).toBe("2026-10-20T15:00:00.000Z");
    expect(copy.additionalMetadata).toMatchObject({
      entity: "space_source_record",
      space: "space1",
      source: "fireflies_transcripts",
      owner: "ana@hydradb.com",
      ownerName: "Ana",
    });
    expect(copy.additionalMetadata?.people).toContain("priya@genpact.com");

    // Personal first, company second, checkpoint last.
    const [personalOrder, companyOrder] =
      mocks.hydraBatch.mock.invocationCallOrder;
    expect(personalOrder!).toBeLessThan(companyOrder!);
    expect(checkpointWrites()).toHaveLength(1);

    expect(fake.records).toHaveLength(1);
    expect(fake.records[0]).toMatchObject({
      hydraId: asrcId,
      companyHydraId: copyId,
      companyHash: meetingHash,
    });
    expect(mocks.recordSpaceItem).toHaveBeenCalledWith(
      expect.objectContaining({
        spaceId: "space1",
        hydraId: copyId,
        kind: "source_record",
        userId: "ana",
        label: "Weekly pipeline review",
      }),
    );
    expect(outcome).toMatchObject({
      status: "succeeded",
      ingested: 1,
      shared: 1,
    });
    expect(fake.runs.at(-1)).toMatchObject({ status: "succeeded", shared: 1 });
    expect(mocks.logSpaceEvent).toHaveBeenCalledWith(
      "space1",
      expect.objectContaining({
        kind: "shared",
        label: "Ana's Fireflies meeting transcripts added 1 item",
      }),
    );
  });

  it("copies records already in the user's memory without rewriting them there", async () => {
    fake.records = [record({})];
    mocks.fetchPage.mockResolvedValueOnce(page({ items: [meeting] }));
    const outcome = await sync();
    expect(batchesTo(PERSONAL)).toHaveLength(0);
    expect(batchesTo(COMPANY)).toHaveLength(1);
    expect(fake.records[0]).toMatchObject({ companyHydraId: copyId });
    expect(outcome).toMatchObject({ unchanged: 1, shared: 1 });
  });

  it("leaves a copy alone once it's settled for this content", async () => {
    fake.records = [
      record({ companyHydraId: copyId, companyHash: meetingHash }),
    ];
    mocks.fetchPage.mockResolvedValueOnce(page({ items: [meeting] }));
    const outcome = await sync();
    expect(mocks.hydraBatch).not.toHaveBeenCalled();
    expect(outcome).toMatchObject({ status: "succeeded", shared: 0 });
  });

  it("keeps the personal write and holds the checkpoint when the company brain fails, then catches up without skipping the record", async () => {
    mocks.hydraBatch.mockImplementation(async ({ collection, items }) => {
      if (collection === COMPANY) throw new Error("HydraDB 503");
      return items.map((source) => ({
        id: source.id,
        status: "queued" as const,
      }));
    });
    mocks.fetchPage.mockResolvedValue(page({ items: [meeting] }));
    const first = await sync();

    // The personal record is written (and settled by the status poll).
    expect(fake.records).toHaveLength(1);
    expect(fake.records[0]).toMatchObject({
      hydraId: asrcId,
      status: "completed",
      companyHydraId: null,
      companyHash: null,
    });
    expect(checkpointWrites()).toHaveLength(0);
    expect(first).toMatchObject({
      status: "partial",
      ingested: 1,
      shared: 0,
      more: false,
    });
    expect(String(fake.runs.at(-1)!.error)).toContain(
      "The company brain didn't confirm 1 item(s) (HydraDB 503); they are read again on the next sync.",
    );
    expect(fake.source.lastError).toBe(
      "1 item(s) didn't reach the company brain; they retry on the next sync.",
    );
    expect(fake.source.lastSyncedAt).toBeUndefined();
    expect(mocks.recordSpaceItem).not.toHaveBeenCalled();

    // The next sync reads the same page again: nothing new for the user's
    // memory, the copy lands, and only now does the checkpoint move.
    mocks.hydraBatch.mockClear();
    mocks.hydraBatch.mockImplementation(async ({ items }) =>
      items.map((source) => ({ id: source.id, status: "queued" as const })),
    );
    const second = await sync();
    expect(batchesTo(PERSONAL)).toHaveLength(0);
    expect(batchesTo(COMPANY)).toHaveLength(1);
    expect(fake.records[0]).toMatchObject({ companyHydraId: copyId });
    expect(checkpointWrites()).toHaveLength(1);
    expect(second).toMatchObject({
      status: "succeeded",
      unchanged: 1,
      shared: 1,
    });
  });

  it("treats an item HydraDB returned nothing for as unconfirmed", async () => {
    mocks.hydraBatch.mockImplementation(async ({ collection, items }) =>
      items.map((source) =>
        collection === COMPANY
          ? {
              id: source.id,
              status: "failed" as const,
              error: "HydraDB accepted the request but returned no result",
            }
          : { id: source.id, status: "queued" as const },
      ),
    );
    mocks.fetchPage.mockResolvedValueOnce(page({ items: [meeting] }));
    const outcome = await sync();
    expect(checkpointWrites()).toHaveLength(0);
    expect(fake.records[0]).toMatchObject({ companyHash: null });
    expect(outcome.status).toBe("partial");
  });

  it("settles an item HydraDB refuses for the company brain and moves on", async () => {
    mocks.hydraBatch.mockImplementation(async ({ collection, items }) =>
      items.map((source) =>
        collection === COMPANY
          ? {
              id: source.id,
              status: "failed" as const,
              error: "document too large",
            }
          : { id: source.id, status: "queued" as const },
      ),
    );
    mocks.fetchPage.mockResolvedValueOnce(page({ items: [meeting] }));
    const outcome = await sync();
    expect(fake.records[0]).toMatchObject({
      status: "completed",
      companyHydraId: null,
      companyHash: meetingHash,
    });
    expect(checkpointWrites()).toHaveLength(1);
    expect(outcome).toMatchObject({ status: "succeeded", shared: 0 });
    expect(String(fake.runs.at(-1)!.error)).toContain(
      "HydraDB refused 1 item(s) for the company brain",
    );
  });

  it("deletes the copy with a strict delete when the provider deletes the record", async () => {
    fake.records = [
      record({ companyHydraId: copyId, companyHash: meetingHash }),
    ];
    mocks.fetchPage.mockResolvedValueOnce(
      page({ deletedExternalIds: ["ff_1"] }),
    );
    const outcome = await sync();
    expect(mocks.hydraDelete).toHaveBeenCalledWith({
      collection: PERSONAL,
      ids: [asrcId],
    });
    expect(mocks.hydraDelete).toHaveBeenCalledWith({
      collection: COMPANY,
      ids: [copyId],
    });
    expect(fake.records[0]).toMatchObject({
      status: "deleted",
      companyHydraId: null,
      companyHash: null,
    });
    expect(mocks.forgetSpaceItems).toHaveBeenCalledWith("space1", [copyId]);
    expect(outcome).toMatchObject({ status: "succeeded", deleted: 1 });
  });

  it("keeps a copy HydraDB is still indexing for the next attempt", async () => {
    const { HydraError } = await import("~/server/clients/hydradb");
    fake.records = [
      record({ companyHydraId: copyId, companyHash: meetingHash }),
    ];
    mocks.hydraDelete.mockImplementation(async ({ collection }) => {
      if (collection === COMPANY) throw new HydraError("still indexing", 409);
      return 1;
    });
    mocks.fetchPage.mockResolvedValueOnce(
      page({ deletedExternalIds: ["ff_1"] }),
    );
    await sync();
    expect(fake.records[0]).toMatchObject({
      status: "deleted",
      companyHydraId: copyId,
    });
    expect(mocks.forgetSpaceItems).not.toHaveBeenCalled();
    expect(String(fake.runs.at(-1)!.error)).toContain(
      "Company brain removal pending",
    );
  });

  it("removes every copy and turns sharing off when the connection is revoked", async () => {
    fake.records = [
      record({ companyHydraId: copyId, companyHash: meetingHash }),
    ];
    mocks.accountsList.mockResolvedValueOnce({ items: [] });
    const outcome = await sync();
    expect(mocks.fetchPage).not.toHaveBeenCalled();
    expect(mocks.hydraDelete).toHaveBeenCalledWith({
      collection: COMPANY,
      ids: [copyId],
    });
    expect(fake.source).toMatchObject({
      status: "revoked",
      shareWithCompany: false,
    });
    expect(fake.records[0]).toMatchObject({ companyHydraId: null });
    expect(outcome.status).toBe("failed");
  });

  it("deletes every copy on the next sync once sharing is off, and writes none", async () => {
    fake.source.shareWithCompany = false;
    fake.records = [
      record({ companyHydraId: copyId, companyHash: meetingHash }),
      record({
        externalId: "ff_2",
        hydraId: "asrc_2",
        companyHydraId: "space_source_2",
        companyHash: "h2",
      }),
    ];
    mocks.fetchPage.mockResolvedValueOnce(page({ items: [meeting] }));
    await sync();
    expect(batchesTo(COMPANY)).toHaveLength(0);
    expect(mocks.hydraDelete).toHaveBeenCalledWith({
      collection: COMPANY,
      ids: [copyId, "space_source_2"],
    });
    expect(fake.records.every((row) => row.companyHydraId === null)).toBe(true);
    expect(mocks.ensureMembership).not.toHaveBeenCalled();
  });

  it("turns sharing off and deletes every copy when the owner is no longer an employee", async () => {
    mocks.findMembership.mockResolvedValue(null);
    fake.records = [
      record({ companyHydraId: copyId, companyHash: meetingHash }),
    ];
    mocks.fetchPage.mockResolvedValueOnce(page({ items: [meeting] }));
    await sync();
    expect(fake.source.shareWithCompany).toBe(false);
    expect(batchesTo(COMPANY)).toHaveLength(0);
    expect(mocks.hydraDelete).toHaveBeenCalledWith({
      collection: COMPANY,
      ids: [copyId],
    });
    const off = mocks.logSpaceEvent.mock.calls.find(
      ([, event]) => event.kind === "sharing_off",
    );
    expect(off?.[0]).toBe("space1");
    expect(off?.[1].label).toContain("no longer a company account");
  });

  it("stops copying when sharing is turned off mid-sync", async () => {
    mocks.fetchPage.mockImplementationOnce(async () => {
      fake.source.shareWithCompany = false;
      return page({ items: [meeting] });
    });
    const outcome = await sync();
    expect(batchesTo(PERSONAL)).toHaveLength(1);
    expect(batchesTo(COMPANY)).toHaveLength(0);
    expect(outcome).toMatchObject({ status: "succeeded", shared: 0 });
  });
});

describe("setSourceCompanyShare", () => {
  beforeEach(() => {
    fake.source.shareWithCompany = false;
    fake.source.checkpoint = '{"v":1}';
    fake.source.backfillCompletedAt = new Date("2026-10-01T00:00:00Z");
    mocks.requireCompanyMembership.mockResolvedValue(membership);
  });

  it("is for employees only", async () => {
    const { TRPCError } = await import("@trpc/server");
    mocks.requireCompanyMembership.mockRejectedValue(
      new TRPCError({
        code: "NOT_FOUND",
        message: "The company brain is for HydraDB accounts.",
      }),
    );
    await expect(
      setSourceCompanyShare(
        { ...ana, email: "ana@gmail.com" },
        { sourceId: "src1", share: true },
        Date.now() + 60_000,
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(fake.source.shareWithCompany).toBe(false);
  });

  it("never shares mail", async () => {
    fake.source.kind = "gmail_mail";
    await expect(
      setSourceCompanyShare(
        ana,
        { sourceId: "src1", share: true },
        Date.now() + 60_000,
      ),
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(fake.source.shareWithCompany).toBe(false);
  });

  it("turns sharing on and rewinds the checkpoint so the next sync copies what is already indexed", async () => {
    const result = await setSourceCompanyShare(
      ana,
      { sourceId: "src1", share: true },
      Date.now() + 60_000,
    );
    expect(result).toEqual({ shared: true, remaining: 0, syncNow: true });
    expect(fake.source.shareWithCompany).toBe(true);
    expect(fake.source.backfillCompletedAt).toBeNull();
    expect(fake.source.syncLockedBy).toBeNull();
    expect(fake.sourceWrites.at(-1)!.checkpoint).toBeDefined();
    expect(mocks.logSpaceEvent).toHaveBeenCalledWith(
      "space1",
      expect.objectContaining({ kind: "sharing_on" }),
    );
  });

  it("turns sharing off and deletes everything the source put in the company brain", async () => {
    fake.source.shareWithCompany = true;
    fake.records = [
      record({ companyHydraId: copyId, companyHash: meetingHash }),
      record({ externalId: "ff_2", hydraId: "asrc_2" }),
    ];
    const result = await setSourceCompanyShare(
      ana,
      { sourceId: "src1", share: false },
      Date.now() + 60_000,
    );
    expect(result).toEqual({ shared: false, remaining: 0, syncNow: false });
    expect(fake.source.shareWithCompany).toBe(false);
    expect(mocks.hydraDelete).toHaveBeenCalledTimes(1);
    expect(mocks.hydraDelete).toHaveBeenCalledWith({
      collection: COMPANY,
      ids: [copyId],
    });
    expect(fake.records[0]).toMatchObject({
      status: "completed",
      companyHydraId: null,
      companyHash: null,
    });
    expect(mocks.forgetSpaceItems).toHaveBeenCalledWith("space1", [copyId]);
  });

  it("reports copies HydraDB hasn't released yet", async () => {
    const { HydraError } = await import("~/server/clients/hydradb");
    fake.source.shareWithCompany = true;
    fake.records = [
      record({ companyHydraId: copyId, companyHash: meetingHash }),
    ];
    mocks.hydraDelete.mockRejectedValue(new HydraError("still indexing", 409));
    const result = await setSourceCompanyShare(
      ana,
      { sourceId: "src1", share: false },
      Date.now() + 60_000,
    );
    expect(result).toEqual({ shared: false, remaining: 1, syncNow: false });
    expect(fake.source.shareWithCompany).toBe(false);
    expect(fake.records[0]).toMatchObject({ companyHydraId: copyId });
  });
});

describe("sweepCompanyCopies", () => {
  it("turns sharing off for a former employee's paused source and deletes its copies", async () => {
    fake.source.status = "paused";
    fake.records = [
      record({ companyHydraId: copyId, companyHash: meetingHash }),
    ];
    mocks.sourceFindMany.mockResolvedValue([
      {
        id: "src1",
        kind: "fireflies_transcripts",
        shareWithCompany: true,
        instance: {
          userId: "ana",
          user: { email: "ana@gmail.com", emailVerified: true },
        },
      },
    ]);
    const removed = await sweepCompanyCopies(
      Date.now() + 60_000,
      Date.now() + 120_000,
    );
    expect(removed).toBe(1);
    expect(fake.source.shareWithCompany).toBe(false);
    expect(mocks.hydraDelete).toHaveBeenCalledWith({
      collection: COMPANY,
      ids: [copyId],
    });
    expect(fake.records[0]).toMatchObject({ companyHydraId: null });
  });

  it("only removes deleted records' copies while an employee keeps sharing", async () => {
    fake.records = [
      record({ companyHydraId: copyId, companyHash: meetingHash }),
      record({
        externalId: "ff_2",
        hydraId: "asrc_2",
        deletedAt: new Date("2026-11-01T00:00:00Z"),
        status: "deleted",
        companyHydraId: "space_source_2",
        companyHash: "h2",
      }),
    ];
    mocks.sourceFindMany.mockResolvedValue([
      {
        id: "src1",
        kind: "fireflies_transcripts",
        shareWithCompany: true,
        instance: {
          userId: "ana",
          user: { email: "ana@hydradb.com", emailVerified: true },
        },
      },
    ]);
    await sweepCompanyCopies(Date.now() + 60_000, Date.now() + 120_000);
    expect(fake.source.shareWithCompany).toBe(true);
    expect(mocks.hydraDelete).toHaveBeenCalledWith({
      collection: COMPANY,
      ids: ["space_source_2"],
    });
    expect(fake.records[0]).toMatchObject({ companyHydraId: copyId });
  });
});

describe("purgeInstanceCompanyCopies", () => {
  it("takes an account's copies out of the company brain before its ledger goes", async () => {
    fake.records = [
      record({ companyHydraId: copyId, companyHash: meetingHash }),
    ];
    mocks.sourceFindMany.mockResolvedValue([{ id: "src1" }]);
    const remaining = await purgeInstanceCompanyCopies(
      "inst1",
      Date.now() + 60_000,
    );
    expect(remaining).toBe(0);
    expect(fake.source.shareWithCompany).toBe(false);
    expect(mocks.hydraDelete).toHaveBeenCalledWith({
      collection: COMPANY,
      ids: [copyId],
    });
  });
});
