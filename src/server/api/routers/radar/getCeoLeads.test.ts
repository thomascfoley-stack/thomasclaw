import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Prisma } from "~/generated/prisma/client";

type ScanRow = { id: string; tiersAsOf: Date | null };
type LeadFindManyArgs = {
  where: Prisma.RadarCeoLeadWhereInput;
  orderBy: Array<Record<string, "asc" | "desc">>;
  take: number;
};
type LeadRow = {
  id: string;
  status: string;
  firstSeenAt: Date;
  expiresAt: Date;
  lastEvaluatedAt: Date | null;
  ceoActedAt: Date;
  repsChecked: number;
  digSkipReason: string | null;
  digStartedAt: Date | null;
  digCompletedAt: Date | null;
  corroboratedAt: Date | null;
  tierReason: string | null;
  corroboratingSignalIds: string[];
  competitor: { id: string; name: string };
  company: {
    id: string;
    name: string;
    linkedinUrl: string | null;
    tier: string | null;
  };
  ceoRep: { name: string; linkedinUrl: string; vanityUrl: string | null };
  triggeringSignal: null;
};

const dbMock = vi.hoisted(() => ({
  scanFindFirst: vi.fn<() => Promise<ScanRow | null>>(),
  settingsUpsert: vi.fn<() => Promise<{ corroborationWindowDays: number }>>(),
  leadFindMany: vi.fn<(args: LeadFindManyArgs) => Promise<LeadRow[]>>(),
  signalFindMany: vi.fn<() => Promise<never[]>>(),
}));
vi.mock("~/server/clients/db", () => ({
  db: {
    radarScan: { findFirst: dbMock.scanFindFirst },
    radarSettings: { upsert: dbMock.settingsUpsert },
    radarCeoLead: { findMany: dbMock.leadFindMany },
    radarSignal: { findMany: dbMock.signalFindMany },
  },
}));
// The caller never builds a context from headers, so Better Auth is unused.
vi.mock("~/server/auth", () => ({ auth: {} }));

import {
  createCallerFactory,
  router,
  type createTRPCContext,
} from "~/server/api/trpc";
import { getCeoLeads } from "./getCeoLeads";
import { ceoLeadWhere } from "./query-helpers";

type Ctx = Awaited<ReturnType<typeof createTRPCContext>>;

const AS_OF = new Date("2026-10-20T14:00:00.000Z");
const DAY = 86_400_000;

function radarUserCtx(): Ctx {
  const now = new Date("2026-10-21T10:00:00.000Z");
  return {
    headers: new Headers(),
    session: {
      user: {
        id: "user_radar_1",
        name: "Radar Tester",
        email: "radar.tester@hydradb.com",
        emailVerified: true,
        image: null,
        createdAt: now,
        updatedAt: now,
        username: "radartester",
        displayUsername: "radartester",
      },
      session: {
        id: "session_1",
        userId: "user_radar_1",
        token: "token_1",
        expiresAt: new Date(now.getTime() + DAY),
        createdAt: now,
        updatedAt: now,
        ipAddress: null,
        userAgent: null,
      },
    },
  };
}

const caller = createCallerFactory(router({ getCeoLeads }))(radarUserCtx());

function leadRow(
  id: string,
  status: string,
  daysAgo: number,
  tier: string | null,
): LeadRow {
  const at = new Date(AS_OF.getTime() - daysAgo * DAY);
  return {
    id,
    status,
    firstSeenAt: at,
    expiresAt: new Date(at.getTime() + 30 * DAY),
    lastEvaluatedAt: at,
    ceoActedAt: at,
    repsChecked: 3,
    digSkipReason: null,
    digStartedAt: null,
    digCompletedAt: null,
    corroboratedAt: status === "corroborated" ? at : null,
    tierReason: status === "corroborated" ? "Example CEO + AE engaged" : null,
    corroboratingSignalIds: [],
    competitor: { id: "comp_1", name: "Example Vector" },
    company: {
      id: `company_${id}`,
      name: `Account ${id}`,
      linkedinUrl: null,
      tier,
    },
    ceoRep: {
      name: "Example CEO",
      linkedinUrl: "https://www.linkedin.com/in/example-ceo",
      vanityUrl: null,
    },
    triggeringSignal: null,
  };
}

beforeEach(() => {
  dbMock.scanFindFirst.mockReset();
  dbMock.settingsUpsert.mockReset();
  dbMock.leadFindMany.mockReset();
  dbMock.signalFindMany.mockReset();
  dbMock.settingsUpsert.mockResolvedValue({ corroborationWindowDays: 90 });
  dbMock.signalFindMany.mockResolvedValue([]);
});

describe("getCeoLeads", () => {
  it("lists nothing before the first finalized scan", async () => {
    dbMock.scanFindFirst.mockResolvedValue(null);
    await expect(caller.getCeoLeads({})).resolves.toEqual({
      asOf: null,
      items: [],
      corroborationWindowDays: 90,
    });
    expect(dbMock.leadFindMany).not.toHaveBeenCalled();
  });

  it("scopes leads to the window and the ICP filter, like the tiles", async () => {
    dbMock.scanFindFirst.mockResolvedValue({ id: "scan_1", tiersAsOf: AS_OF });
    dbMock.leadFindMany.mockResolvedValue([
      leadRow("lead_a", "none_found", 2, "super"),
    ]);

    const res = await caller.getCeoLeads({ window: "7d", icpOnly: true });

    const args = dbMock.leadFindMany.mock.calls[0]?.[0];
    expect(args?.where).toEqual(
      ceoLeadWhere({
        asOf: AS_OF,
        window: "7d",
        icpOnly: true,
        includeExpired: false,
      }),
    );
    expect(args?.take).toBe(20);
    expect(res.asOf).toEqual(AS_OF);
    expect(res.items).toHaveLength(1);
    // The company tier and the lead status are two different things and
    // both reach the row (docs/radar-redesign-plan.md 2.2).
    expect(res.items[0]?.company.tier).toBe("super");
    expect(res.items[0]?.status).toBe("none_found");
  });

  it("defaults to the 7-day window and drops the time bound for all", async () => {
    dbMock.scanFindFirst.mockResolvedValue({ id: "scan_1", tiersAsOf: AS_OF });
    dbMock.leadFindMany.mockResolvedValue([]);

    await caller.getCeoLeads({});
    expect(dbMock.leadFindMany.mock.calls[0]?.[0]?.where).toEqual(
      ceoLeadWhere({
        asOf: AS_OF,
        window: "7d",
        icpOnly: false,
        includeExpired: false,
      }),
    );

    await caller.getCeoLeads({ window: "all", includeExpired: true });
    const where = dbMock.leadFindMany.mock.calls[1]?.[0]?.where;
    expect(where).not.toHaveProperty("OR");
    expect(where).not.toHaveProperty("status");
  });

  it("orders active leads before watched ones, newest first within a status", async () => {
    dbMock.scanFindFirst.mockResolvedValue({ id: "scan_1", tiersAsOf: AS_OF });
    dbMock.leadFindMany.mockResolvedValue([
      leadRow("lead_watch_new", "none_found", 1, "warm"),
      leadRow("lead_confirmed_old", "corroborated", 6, "super"),
      leadRow("lead_watch_old", "none_found", 5, "warm"),
    ]);

    const res = await caller.getCeoLeads({ window: "30d" });
    expect(res.items.map((i) => i.id)).toEqual([
      "lead_confirmed_old",
      "lead_watch_new",
      "lead_watch_old",
    ]);
  });
});
