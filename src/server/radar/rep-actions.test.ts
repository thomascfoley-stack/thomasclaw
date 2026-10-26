import { beforeEach, describe, expect, it, vi } from "vitest";

// Synthetic fixtures only: invented names, slugs, ids and URLs.

type RepFixture = {
  id: string;
  competitorId: string;
  status: string;
  role: string | null;
  isCeo: boolean;
  pinned: boolean;
};

const m = vi.hoisted(() => {
  class PrismaClientKnownRequestError extends Error {
    constructor(
      message: string,
      readonly code: string,
    ) {
      super(message);
    }
  }
  const db = {
    radarRep: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      updateMany: vi.fn(),
      create: vi.fn(),
    },
    radarRepEvent: { createMany: vi.fn() },
    radarRepMonitor: { updateMany: vi.fn() },
    radarCompetitor: { findUnique: vi.fn() },
    $transaction: vi.fn(),
  };
  return { PrismaClientKnownRequestError, db, seedCompetitors: vi.fn() };
});

vi.mock("~/generated/prisma/client", () => ({
  Prisma: { PrismaClientKnownRequestError: m.PrismaClientKnownRequestError },
}));
vi.mock("~/server/clients/db", () => ({ db: m.db }));
vi.mock("./competitors", () => ({ seedCompetitors: m.seedCompetitors }));
vi.mock("./ingest", () => ({ loadCompetitorMatchers: vi.fn() }));
vi.mock("./slack-format", () => ({ buildRosterMessages: vi.fn() }));
vi.mock("./runtime", () => ({
  radarDashboardUrl: () => "https://radar.example.com/dashboard/radar",
}));

import { applyManualRepAction, parseRepProfileUrl } from "./rep-actions";

const OWNER = "owner@example.com";

function rep(over: Partial<RepFixture> = {}): RepFixture {
  return {
    id: "rep_1",
    competitorId: "cmp_alpha",
    status: "active",
    role: "ae",
    isCeo: false,
    pinned: false,
    ...over,
  };
}

type EventRow = {
  repId: string;
  type: string;
  fromValue: string | null;
  toValue: string | null;
  source: string;
  actorEmail: string | null;
  scanId: string | null;
};

function eventsWritten(): EventRow[] {
  return m.db.radarRepEvent.createMany.mock.calls.flatMap(
    (c) => (c[0] as { data: EventRow[] }).data,
  );
}

type UpdateArg = {
  where: Record<string, string | boolean | null>;
  data: Record<string, string | number | boolean | Date | null>;
};

function updateArg(): UpdateArg {
  const arg = m.db.radarRep.updateMany.mock.calls[0]?.[0] as
    | UpdateArg
    | undefined;
  if (!arg) throw new Error("updateMany was not called");
  return arg;
}

beforeEach(() => {
  vi.clearAllMocks();
  m.db.$transaction.mockImplementation(
    async (fn: (tx: typeof m.db) => Promise<object>) => fn(m.db),
  );
  m.db.radarRep.updateMany.mockResolvedValue({ count: 1 });
  m.db.radarRepEvent.createMany.mockResolvedValue({ count: 1 });
  m.db.radarRep.findFirst.mockResolvedValue(null);
  m.db.radarCompetitor.findUnique.mockResolvedValue({ id: "cmp_alpha" });
  m.db.radarRep.create.mockResolvedValue({ id: "rep_new" });
});

describe("parseRepProfileUrl", () => {
  it("accepts /in/ profile URLs and canonicalises them", () => {
    expect(
      parseRepProfileUrl(
        "https://linkedin.com/in/jordan-example-0001/?trk=x#y",
      ),
    ).toBe("https://www.linkedin.com/in/jordan-example-0001");
  });

  it.each([
    "https://www.linkedin.com/company/example-ai",
    "http://www.linkedin.com/in/jordan-example-0001",
    "https://evil.example.com/in/jordan-example-0001",
    "javascript:alert(1)",
    "https://www.linkedin.com/in/",
    "https://www.linkedin.com/feed/update/urn:li:activity:1",
    `https://www.linkedin.com/in/${"x".repeat(101)}`,
    "not a url",
  ])("rejects %s", (raw) => {
    expect(parseRepProfileUrl(raw)).toBeNull();
  });
});

describe("exclude", () => {
  it("excludes an active rep with a manual event carrying the reason", async () => {
    m.db.radarRep.findUnique.mockResolvedValue(rep());
    const res = await applyManualRepAction(
      { kind: "exclude", repId: "rep_1", reason: "  not sales  " },
      OWNER,
    );
    expect(res).toEqual({ ok: true, repId: "rep_1", status: "excluded" });
    expect(updateArg().where).toEqual({
      id: "rep_1",
      status: "active",
      role: "ae",
      isCeo: false,
    });
    expect(updateArg().data).toMatchObject({ status: "excluded" });
    expect(updateArg().data.statusChangedAt).toBeInstanceOf(Date);
    expect(eventsWritten()).toEqual([
      expect.objectContaining({
        repId: "rep_1",
        type: "excluded",
        fromValue: "active",
        toValue: "not sales",
        source: "manual",
        actorEmail: OWNER,
        scanId: null,
      }),
    ]);
  });

  it("is idempotent for an already excluded rep", async () => {
    m.db.radarRep.findUnique.mockResolvedValue(rep({ status: "excluded" }));
    const res = await applyManualRepAction(
      { kind: "exclude", repId: "rep_1", reason: null },
      OWNER,
    );
    expect(res).toEqual({ ok: true, repId: "rep_1", status: "excluded" });
    expect(m.db.radarRep.updateMany).not.toHaveBeenCalled();
  });

  it("NOT_FOUND for an unknown rep", async () => {
    m.db.radarRep.findUnique.mockResolvedValue(null);
    const res = await applyManualRepAction(
      { kind: "exclude", repId: "rep_x", reason: null },
      OWNER,
    );
    expect(res).toMatchObject({ ok: false, code: "NOT_FOUND" });
  });

  it("CONFLICT and no event when the rep changed concurrently", async () => {
    m.db.radarRep.findUnique.mockResolvedValue(rep());
    m.db.radarRep.updateMany.mockResolvedValue({ count: 0 });
    const res = await applyManualRepAction(
      { kind: "exclude", repId: "rep_1", reason: null },
      OWNER,
    );
    expect(res).toMatchObject({ ok: false, code: "CONFLICT" });
    expect(m.db.radarRepEvent.createMany).not.toHaveBeenCalled();
  });
});

describe("restore", () => {
  it("restores an excluded rep without pinning it", async () => {
    m.db.radarRep.findUnique.mockResolvedValue(rep({ status: "excluded" }));
    const res = await applyManualRepAction(
      { kind: "restore", repId: "rep_1" },
      OWNER,
    );
    expect(res).toEqual({ ok: true, repId: "rep_1", status: "active" });
    expect(updateArg().data).toMatchObject({
      status: "active",
      departedAt: null,
      recheckMisses: 0,
    });
    expect(updateArg().data.pinned).toBeUndefined();
    expect(eventsWritten()).toEqual([
      expect.objectContaining({
        type: "restored",
        fromValue: "excluded",
        toValue: "active",
        source: "manual",
        actorEmail: OWNER,
        competitorId: "cmp_alpha",
      }),
    ]);
    // Monitored again: the backlog becomes a baseline, not a Slack flood.
    expect(m.db.radarRepMonitor.updateMany).toHaveBeenCalledWith({
      where: { repId: { in: ["rep_1"] } },
      data: { monitoredSince: null },
    });
  });

  it("excluding a rep does not touch its baseline state", async () => {
    m.db.radarRep.findUnique.mockResolvedValue(rep());
    await applyManualRepAction(
      { kind: "exclude", repId: "rep_1", reason: null },
      OWNER,
    );
    expect(m.db.radarRepMonitor.updateMany).not.toHaveBeenCalled();
  });

  it("restoring from out_of_scope pins the rep", async () => {
    m.db.radarRep.findUnique.mockResolvedValue(rep({ status: "out_of_scope" }));
    await applyManualRepAction({ kind: "restore", repId: "rep_1" }, OWNER);
    expect(updateArg().data).toMatchObject({ status: "active", pinned: true });
  });

  it("restoring a departed rep clears the departure", async () => {
    m.db.radarRep.findUnique.mockResolvedValue(rep({ status: "departed" }));
    await applyManualRepAction({ kind: "restore", repId: "rep_1" }, OWNER);
    expect(updateArg().data).toMatchObject({
      status: "active",
      departedAt: null,
      departedToCompany: null,
    });
    expect(updateArg().data.pinned).toBeUndefined();
  });

  it("an active rep is already restored (no write)", async () => {
    m.db.radarRep.findUnique.mockResolvedValue(rep());
    const res = await applyManualRepAction(
      { kind: "restore", repId: "rep_1" },
      OWNER,
    );
    expect(res).toEqual({ ok: true, repId: "rep_1", status: "active" });
    expect(m.db.radarRep.updateMany).not.toHaveBeenCalled();
  });
});

describe("add", () => {
  const ADD = {
    kind: "add" as const,
    linkedinUrl: "https://www.linkedin.com/in/max-example-0002?utm=x",
    competitorSlug: "pinecone",
    name: "Max Example",
    title: "Enterprise Account Executive",
  };

  it("creates an active, pinned rep with a manual joined event", async () => {
    const res = await applyManualRepAction(ADD, OWNER);
    expect(res).toEqual({ ok: true, repId: "rep_new", status: "active" });
    const lookup = m.db.radarRep.findFirst.mock.calls[0]?.[0] as {
      where: object;
    };
    expect(lookup.where).toEqual({
      OR: [
        { linkedinUrl: "https://www.linkedin.com/in/max-example-0002" },
        { vanityUrl: "https://www.linkedin.com/in/max-example-0002" },
      ],
    });
    const created = m.db.radarRep.create.mock.calls[0]?.[0] as {
      data: Record<string, string | boolean | Date | null>;
    };
    expect(created.data).toMatchObject({
      competitorId: "cmp_alpha",
      linkedinUrl: "https://www.linkedin.com/in/max-example-0002",
      vanityUrl: "https://www.linkedin.com/in/max-example-0002",
      name: "Max Example",
      role: "ae",
      isCeo: false,
      status: "active",
      pinned: true,
      addedByEmail: OWNER,
    });
    expect(eventsWritten()).toEqual([
      expect.objectContaining({
        repId: "rep_new",
        type: "joined",
        toValue: "ae",
        source: "manual",
        actorEmail: OWNER,
      }),
    ]);
  });

  it("uses the slug as the name and keeps a null role for an untracked title", async () => {
    await applyManualRepAction({ ...ADD, name: null, title: null }, OWNER);
    const created = m.db.radarRep.create.mock.calls[0]?.[0] as {
      data: Record<string, string | boolean | Date | null>;
    };
    expect(created.data).toMatchObject({
      name: "max-example-0002",
      role: null,
      pinned: true,
    });
  });

  it("BAD_REQUEST for a non-/in/ URL", async () => {
    const res = await applyManualRepAction(
      { ...ADD, linkedinUrl: "https://www.linkedin.com/company/example-ai" },
      OWNER,
    );
    expect(res).toMatchObject({ ok: false, code: "BAD_REQUEST" });
    expect(m.db.radarRep.create).not.toHaveBeenCalled();
  });

  it("BAD_REQUEST for a competitor slug the table does not have", async () => {
    m.db.radarCompetitor.findUnique.mockResolvedValue(null);
    const res = await applyManualRepAction(
      { ...ADD, competitorSlug: "nope" },
      OWNER,
    );
    expect(res).toMatchObject({ ok: false, code: "BAD_REQUEST" });
    expect(m.seedCompetitors).toHaveBeenCalledTimes(1);
  });

  it("seeds competitors on a fresh database", async () => {
    m.db.radarCompetitor.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "cmp_alpha" });
    const res = await applyManualRepAction(ADD, OWNER);
    expect(m.seedCompetitors).toHaveBeenCalledTimes(1);
    expect(res).toMatchObject({ ok: true });
  });

  it("CONFLICT for an existing active rep", async () => {
    m.db.radarRep.findFirst.mockResolvedValue(rep());
    const res = await applyManualRepAction(ADD, OWNER);
    expect(res).toMatchObject({ ok: false, code: "CONFLICT" });
    expect(m.db.radarRep.create).not.toHaveBeenCalled();
  });

  it("adding an existing excluded rep restores (and pins) it", async () => {
    m.db.radarRep.findFirst.mockResolvedValue(rep({ status: "excluded" }));
    const res = await applyManualRepAction(ADD, OWNER);
    expect(res).toEqual({ ok: true, repId: "rep_1", status: "active" });
    expect(updateArg().data).toMatchObject({ status: "active", pinned: true });
    expect(eventsWritten()).toEqual([
      expect.objectContaining({
        type: "restored",
        fromValue: "excluded",
        source: "manual",
      }),
    ]);
    expect(m.db.radarRep.create).not.toHaveBeenCalled();
  });

  it("CONFLICT on a unique violation race", async () => {
    m.db.radarRep.create.mockRejectedValue(
      new m.PrismaClientKnownRequestError("dup", "P2002"),
    );
    const res = await applyManualRepAction(ADD, OWNER);
    expect(res).toMatchObject({ ok: false, code: "CONFLICT" });
  });

  it("does not set vanityUrl for a URN-style member URL", async () => {
    await applyManualRepAction(
      {
        ...ADD,
        linkedinUrl: "https://www.linkedin.com/in/ACwAAExampleUrn0009",
      },
      OWNER,
    );
    const created = m.db.radarRep.create.mock.calls[0]?.[0] as {
      data: Record<string, string | boolean | Date | null>;
    };
    expect(created.data.vanityUrl).toBeNull();
  });
});
