import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  HydraAppItem,
  HydraKnowledgeWriteResult,
} from "~/server/clients/hydradb";
import type { SourceAdapter, SourcePage } from "./adapters/types";

type SourceUpdate = {
  where: { id?: string; status?: string; syncLockedBy?: string };
  data: {
    checkpoint?: object;
    backfillCompletedAt?: Date;
    lastSyncedAt?: Date;
    lastError?: string | null;
    recordCount?: number;
    syncLockedBy?: string | null;
    status?: string;
  };
};
type RecordUpdate = {
  where: object;
  data: { deletePending?: boolean; deletedAt?: Date; status?: string };
};
type RecordUpsert = {
  where: { sourceId_externalId: { sourceId: string; externalId: string } };
  create: { status: string; contentHash: string };
};
type RecordQuery = { where: { deletePending?: boolean } };
type RunUpdate = {
  where: { id: string };
  data: { status: string; error: string | null; ingested?: number };
};
type ExistingRecord = {
  externalId?: string;
  contentHash?: string;
  status?: string;
  deletedAt?: Date | null;
  id?: string;
  hydraId?: string;
};

const mocks = vi.hoisted(() => ({
  source: {
    updateMany: vi.fn<(args: SourceUpdate) => Promise<{ count: number }>>(),
    findUnique: vi.fn(),
  },
  run: {
    updateMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn<(args: RunUpdate) => Promise<object>>(),
  },
  record: {
    findMany: vi.fn<(args: RecordQuery) => Promise<ExistingRecord[]>>(),
    upsert: vi.fn<(args: RecordUpsert) => Promise<object>>(),
    updateMany: vi.fn<(args: RecordUpdate) => Promise<{ count: number }>>(),
    count: vi.fn(),
  },
  user: { findUnique: vi.fn() },
  composio: vi.fn(),
  accountsList: vi.fn(),
  hydraBatch:
    vi.fn<
      (params: {
        collection: string;
        items: HydraAppItem[];
      }) => Promise<HydraKnowledgeWriteResult[]>
    >(),
  hydraDelete: vi.fn(),
  hydraStatus: vi.fn(),
  hydraConfigured: vi.fn(),
  fetchPage: vi.fn<(input: object) => Promise<SourcePage>>(),
}));

vi.mock("~/server/clients/db", () => ({
  db: {
    assistantSource: mocks.source,
    assistantSyncRun: mocks.run,
    assistantSourceRecord: mocks.record,
    user: mocks.user,
  },
}));
vi.mock("~/server/clients/composio", () => ({
  getComposioForInstance: mocks.composio,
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
  hydraCollectionFor: (instanceId: string) => `col_${instanceId}`,
  hydraIngestAppKnowledgeBatch: mocks.hydraBatch,
  hydraDeleteKnowledge: mocks.hydraDelete,
  hydraKnowledgeStatus: mocks.hydraStatus,
  isHydraConfigured: mocks.hydraConfigured,
}));
vi.mock("./adapters", () => ({
  adapterFor: (): SourceAdapter => ({
    kind: "gmail_mail",
    toolkitSlug: "gmail",
    readSlugs: ["GMAIL_FETCH_EMAILS"],
    fetchPage: mocks.fetchPage,
  }),
}));

import { contentHash } from "./ids";
import { REVOKED_MESSAGE, syncSource } from "./sync-runner";

const sourceRow = {
  id: "src1",
  instanceId: "inst1",
  toolkitSlug: "gmail",
  connectedAccountId: "ca1",
  kind: "gmail_mail",
  status: "active",
  backfillDays: 7,
  exclusions: null,
  checkpoint: null,
  backfillCompletedAt: null,
  recordCount: 0,
  instance: { id: "inst1", userId: "user1" },
};

function page(partial: Partial<SourcePage>): SourcePage {
  return {
    items: [],
    deletedExternalIds: [],
    checkpoint: { v: 1 },
    hasMore: false,
    passCompleted: true,
    notices: [],
    ...partial,
  };
}

const item = {
  externalId: "m1",
  version: "v1",
  title: "Hello",
  text: "body",
  url: "https://mail.google.com/mail/u/0/#all/m1",
  occurredAt: new Date("2026-10-20T00:00:00Z"),
  metadata: { from: "a@example.com" },
};

// The runner looks records up twice: pending deletes first, then the page's
// ids. Keyed answers keep each test honest about which lookup it stubs.
function records(options: {
  pending?: ExistingRecord[];
  existing?: ExistingRecord[];
}) {
  mocks.record.findMany.mockImplementation(async ({ where }) =>
    where.deletePending ? (options.pending ?? []) : (options.existing ?? []),
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.hydraConfigured.mockReturnValue(true);
  mocks.source.updateMany.mockResolvedValue({ count: 1 });
  mocks.source.findUnique.mockResolvedValue(sourceRow);
  mocks.run.updateMany.mockResolvedValue({ count: 0 });
  mocks.run.create.mockResolvedValue({ id: "run1" });
  mocks.run.update.mockResolvedValue({});
  records({});
  mocks.record.upsert.mockResolvedValue({});
  mocks.record.updateMany.mockResolvedValue({ count: 0 });
  mocks.record.count.mockResolvedValue(0);
  mocks.user.findUnique.mockResolvedValue({ timezone: "UTC" });
  mocks.accountsList.mockResolvedValue({
    items: [{ id: "ca1", status: "ACTIVE", isDisabled: false }],
  });
  mocks.composio.mockResolvedValue({
    client: {
      connectedAccounts: { list: mocks.accountsList },
      tools: { execute: vi.fn() },
    },
    composioUserId: "user1",
    instanceId: "inst1",
  });
  mocks.hydraBatch.mockImplementation(async ({ items }) =>
    items.map((source) => ({ id: source.id, status: "queued" as const })),
  );
  mocks.hydraDelete.mockResolvedValue(1);
  mocks.hydraStatus.mockResolvedValue({ status: "completed", found: true });
});

const deadline = () => Date.now() + 60_000;

function lastSourceUpdate(): SourceUpdate {
  return mocks.source.updateMany.mock.calls.at(-1)![0];
}

describe("syncSource", () => {
  it("skips when the claim is not won", async () => {
    mocks.source.updateMany.mockResolvedValueOnce({ count: 0 });
    const outcome = await syncSource({
      sourceId: "src1",
      trigger: "manual",
      deadlineAt: deadline(),
    });
    expect(outcome).toEqual({ status: "skipped", reason: "not_claimable" });
    expect(mocks.run.create).not.toHaveBeenCalled();
  });

  it("ingests a page, records it, then advances the checkpoint and marks success", async () => {
    mocks.fetchPage.mockResolvedValueOnce(
      page({ items: [item], checkpoint: { v: 1, since: 42 } }),
    );
    mocks.record.count.mockResolvedValue(1);
    const outcome = await syncSource({
      sourceId: "src1",
      trigger: "manual",
      deadlineAt: deadline(),
    });

    expect(mocks.hydraBatch).toHaveBeenCalledTimes(1);
    const batch = mocks.hydraBatch.mock.calls[0]![0];
    expect(batch.collection).toBe("col_inst1");
    expect(batch.items[0]!.id).toMatch(/^asrc_[a-f0-9]{32}$/);
    expect(batch.items[0]!.provider).toBe("gmail");
    expect(batch.items[0]!.externalId).toBe("m1");
    expect(batch.items[0]!.fields).toMatchObject({
      kind: "email",
      subject: batch.items[0]!.title,
    });
    expect(batch.items[0]!.additionalMetadata).toMatchObject({
      bucket: "assistant",
      source: "gmail_mail",
      from: "a@example.com",
    });

    const upsert = mocks.record.upsert.mock.calls[0]![0];
    expect(upsert.where.sourceId_externalId).toEqual({
      sourceId: "src1",
      externalId: "m1",
    });
    expect(upsert.create.status).toBe("queued");

    const checkpointWrite = mocks.source.updateMany.mock.calls.find(
      ([call]) => call.data.checkpoint !== undefined,
    )![0];
    expect(checkpointWrite.where.status).toBe("active");
    expect(checkpointWrite.where.syncLockedBy).toMatch(/^sync_/);
    expect(checkpointWrite.data.checkpoint).toEqual({ v: 1, since: 42 });
    expect(checkpointWrite.data.backfillCompletedAt).toBeInstanceOf(Date);
    // The HydraDB write landed before the checkpoint was persisted.
    expect(mocks.hydraBatch.mock.invocationCallOrder[0]!).toBeLessThan(
      mocks.source.updateMany.mock.invocationCallOrder.at(-2)!,
    );

    expect(outcome).toMatchObject({
      status: "succeeded",
      fetched: 1,
      ingested: 1,
      more: false,
    });
    const release = lastSourceUpdate();
    expect(release.data.lastSyncedAt).toBeInstanceOf(Date);
    expect(release.data.recordCount).toBe(1);
    expect(release.data.syncLockedBy).toBeNull();
    const runUpdate = mocks.run.update.mock.calls.at(-1)![0];
    expect(runUpdate.data).toMatchObject({ status: "succeeded", ingested: 1 });
  });

  it("does not rewrite an item whose hash is unchanged", async () => {
    mocks.fetchPage.mockResolvedValueOnce(page({ items: [item] }));
    records({
      existing: [
        {
          externalId: "m1",
          contentHash: contentHash([
            item.version,
            item.title,
            item.text,
            item.url,
          ]),
          status: "completed",
          deletedAt: null,
        },
      ],
    });
    const outcome = await syncSource({
      sourceId: "src1",
      trigger: "cron",
      deadlineAt: deadline(),
    });
    expect(mocks.hydraBatch).not.toHaveBeenCalled();
    expect(outcome).toMatchObject({
      status: "succeeded",
      unchanged: 1,
      ingested: 0,
    });
  });

  it("stops without touching the source when the lease is lost at the checkpoint write", async () => {
    mocks.fetchPage.mockResolvedValueOnce(
      page({ items: [item], hasMore: true, passCompleted: false }),
    );
    mocks.source.updateMany
      .mockResolvedValueOnce({ count: 1 }) // claim
      .mockResolvedValueOnce({ count: 0 }); // checkpoint write (paused meanwhile)
    const outcome = await syncSource({
      sourceId: "src1",
      trigger: "manual",
      deadlineAt: deadline(),
    });
    expect(mocks.fetchPage).toHaveBeenCalledTimes(1);
    expect(outcome.status).toBe("succeeded");
    expect(lastSourceUpdate().where.syncLockedBy).toMatch(/^sync_/);
  });

  it("revokes the source and flags its records for removal when the account is gone", async () => {
    mocks.accountsList.mockResolvedValueOnce({
      items: [{ id: "other", status: "ACTIVE", isDisabled: false }],
    });
    mocks.record.findMany
      .mockResolvedValueOnce([{ id: "r1", hydraId: "asrc_1" }])
      .mockResolvedValue([]);
    const outcome = await syncSource({
      sourceId: "src1",
      trigger: "cron",
      deadlineAt: deadline(),
    });
    expect(mocks.fetchPage).not.toHaveBeenCalled();
    expect(mocks.record.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { deletePending: true } }),
    );
    expect(
      mocks.source.updateMany.mock.calls.some(
        ([call]) =>
          call.data.status === "revoked" &&
          call.data.lastError === REVOKED_MESSAGE,
      ),
    ).toBe(true);
    expect(mocks.hydraDelete).toHaveBeenCalledWith({
      collection: "col_inst1",
      ids: ["asrc_1"],
    });
    expect(outcome).toMatchObject({
      status: "failed",
      error: REVOKED_MESSAGE,
      deleted: 1,
    });
  });

  it("keeps a still-indexing deletion pending on a strict 409", async () => {
    const { HydraError } = await import("~/server/clients/hydradb");
    mocks.fetchPage.mockResolvedValueOnce(page({ deletedExternalIds: ["m9"] }));
    records({ pending: [{ id: "r9", hydraId: "asrc_9" }] });
    mocks.record.count.mockResolvedValue(1);
    mocks.hydraDelete.mockRejectedValue(new HydraError("still indexing", 409));
    const outcome = await syncSource({
      sourceId: "src1",
      trigger: "manual",
      deadlineAt: deadline(),
    });
    expect(outcome.status).toBe("succeeded");
    const settled = mocks.record.updateMany.mock.calls.filter(
      ([call]) => call.data.deletedAt !== undefined,
    );
    expect(settled).toHaveLength(0);
    const runUpdate = mocks.run.update.mock.calls.at(-1)![0];
    expect(runUpdate.data.error).toContain("Removal pending");
  });

  it("reports a partial run when the time budget ends mid-pass", async () => {
    const outcome = await syncSource({
      sourceId: "src1",
      trigger: "cron",
      deadlineAt: Date.now() + 1_000,
    });
    expect(mocks.fetchPage).not.toHaveBeenCalled();
    expect(outcome).toMatchObject({
      status: "partial",
      more: true,
      error: null,
    });
    const release = lastSourceUpdate();
    expect(release.data.lastSyncedAt).toBeUndefined();
    expect(release.data.lastError).toBeUndefined();
  });

  it("records a failed run and keeps the error on the source when the provider fails", async () => {
    mocks.fetchPage.mockRejectedValueOnce(new Error("Gmail said no"));
    const outcome = await syncSource({
      sourceId: "src1",
      trigger: "manual",
      deadlineAt: deadline(),
    });
    expect(outcome).toMatchObject({ status: "failed", error: "Gmail said no" });
    const release = lastSourceUpdate();
    expect(release.data.lastError).toBe("Gmail said no");
    expect(release.data.lastSyncedAt).toBeUndefined();
  });
});
