import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";

type ScanRow = { id: string; tiersAsOf: Date | null };
type FindFirstArgs = {
  where: { kind: string; tiersAsOf: { not: null } };
  orderBy: { tiersAsOf: "desc" };
  select: { id: true; tiersAsOf: true };
};

const dbMock = vi.hoisted(() => ({
  findFirst: vi.fn<(args: FindFirstArgs) => Promise<ScanRow | null>>(),
}));
vi.mock("~/server/clients/db", () => ({
  db: { radarScan: { findFirst: dbMock.findFirst } },
}));
vi.mock("~/server/radar/settings", () => ({
  monitoredRolesOf: (s: { monitoredRoles: string[] }) =>
    s.monitoredRoles.filter((r) => r !== "bogus"),
}));

import {
  accountTiersFor,
  accountWhere,
  ceoLeadWhere,
  clampFeedText,
  feedSignalWhere,
  formatPtLabel,
  getAsOf,
  icpCompanyWhere,
  member,
  monitoredRepWhere,
  monthStartPt,
  slackStatusOf,
  unwrapManualRepResult,
  windowStart,
} from "./query-helpers";

const AS_OF = new Date("2026-10-13T14:30:00.000Z");
const HOUR = 3_600_000;

beforeEach(() => {
  dbMock.findFirst.mockReset();
});

describe("getAsOf", () => {
  it("returns the latest tiersAsOf of an activity scan (any finalized status)", async () => {
    dbMock.findFirst.mockResolvedValue({
      id: "scan_failed_1",
      tiersAsOf: AS_OF,
    });
    await expect(getAsOf()).resolves.toEqual({
      asOf: AS_OF,
      scanId: "scan_failed_1",
    });
    const args = dbMock.findFirst.mock.calls[0]?.[0];
    expect(args?.where).toEqual({
      kind: "activity",
      tiersAsOf: { not: null },
    });
    expect(args?.orderBy).toEqual({ tiersAsOf: "desc" });
    // No status filter: a failed scan's finalize still records tiersAsOf.
    expect(args?.where).not.toHaveProperty("status");
  });

  it("is null before the first finalized scan", async () => {
    dbMock.findFirst.mockResolvedValue(null);
    await expect(getAsOf()).resolves.toEqual({ asOf: null, scanId: null });
  });
});

describe("windowStart", () => {
  it.each([
    ["24h", 24],
    ["7d", 168],
    ["30d", 720],
  ] as const)("%s counts back %i hours from asOf", (window, hours) => {
    expect(windowStart(AS_OF, window)?.getTime()).toBe(
      AS_OF.getTime() - hours * HOUR,
    );
  });

  it("is null for all", () => {
    expect(windowStart(AS_OF, "all")).toBeNull();
  });
});

describe("icpCompanyWhere", () => {
  it("is empty when not filtering", () => {
    expect(icpCompanyWhere(false)).toEqual({});
  });

  it("is fit >= 60, or no score with an ICP buyer engaged", () => {
    expect(icpCompanyWhere(true)).toEqual({
      OR: [{ icpFit: { gte: 60 } }, { icpFit: null, hasIcpBuyer: true }],
    });
  });
});

describe("feedSignalWhere", () => {
  it("filters ready signals by actedAt in the window and firstSeenAt <= asOf", () => {
    expect(
      feedSignalWhere({ asOf: AS_OF, window: "24h", icpOnly: false }),
    ).toEqual({
      firstSeenAt: { lte: AS_OF },
      actedAt: { gt: new Date(AS_OF.getTime() - 24 * HOUR) },
      status: "ready",
      qualityVerdict: "signal",
      company: { is: { excludedAs: null } },
    });
  });

  it("has no actedAt bound for all", () => {
    const w = feedSignalWhere({ asOf: AS_OF, window: "all", icpOnly: false });
    expect(w).not.toHaveProperty("actedAt");
    expect(w).not.toHaveProperty("occurredAt");
  });

  it("applies the ICP filter to the company of ready rows", () => {
    expect(
      feedSignalWhere({ asOf: AS_OF, window: "7d", icpOnly: true }).company,
    ).toEqual({
      is: {
        excludedAs: null,
        OR: [{ icpFit: { gte: 60 } }, { icpFit: null, hasIcpBuyer: true }],
      },
    });
  });

  it("filters: unjudged ready rows, noise rows, other exclusions", () => {
    const at = { asOf: AS_OF, window: "30d", icpOnly: false } as const;
    const unjudged = feedSignalWhere({ ...at, filter: "unjudged" });
    expect(unjudged.status).toBe("ready");
    expect(unjudged.OR).toEqual([
      { qualityVerdict: null },
      { qualityVerdict: "unjudged" },
    ]);
    expect(unjudged.company).toEqual({ is: { excludedAs: null } });
    const noise = feedSignalWhere({ ...at, filter: "noise" });
    expect(noise).toMatchObject({
      status: "excluded",
      excludedReason: { startsWith: "noise_" },
    });
    expect(noise).not.toHaveProperty("company");
    const excluded = feedSignalWhere({ ...at, filter: "excluded" });
    expect(excluded.status).toBe("excluded");
    expect(excluded.NOT).toEqual([
      { excludedReason: { startsWith: "noise_" } },
    ]);
    expect(excluded.actedAt).toEqual({
      gt: new Date(AS_OF.getTime() - 720 * HOUR),
    });
  });

  it("adds the company and competitor filters", () => {
    const w = feedSignalWhere({
      asOf: AS_OF,
      window: "24h",
      icpOnly: false,
      companyId: "company_example_1",
      competitorSlug: "pinecone",
    });
    expect(w.companyId).toBe("company_example_1");
    expect(w.competitor).toEqual({ slug: "pinecone" });
  });
});

describe("accountWhere / accountTiersFor", () => {
  it("excludes cooled and bounds lastSignalAt for windowed views", () => {
    expect(accountWhere({ asOf: AS_OF, window: "7d", icpOnly: false })).toEqual(
      {
        excludedAs: null,
        tier: { in: ["super", "hot", "warm"] },
        lastSignalAt: { gt: new Date(AS_OF.getTime() - 168 * HOUR) },
      },
    );
    expect(accountTiersFor("7d")).toEqual(["super", "hot", "warm"]);
  });

  it("includes cooled and has no time bound for all", () => {
    expect(accountWhere({ asOf: AS_OF, window: "all", icpOnly: true })).toEqual(
      {
        excludedAs: null,
        tier: { not: null },
        OR: [{ icpFit: { gte: 60 } }, { icpFit: null, hasIcpBuyer: true }],
      },
    );
    expect(accountTiersFor("all")).toEqual(["super", "hot", "warm", "cooled"]);
  });
});

describe("ceoLeadWhere", () => {
  it("keeps live leads whose engagement, confirmation or status change is in the window", () => {
    const start = new Date(AS_OF.getTime() - 168 * HOUR);
    expect(
      ceoLeadWhere({
        asOf: AS_OF,
        window: "7d",
        icpOnly: false,
        includeExpired: false,
      }),
    ).toEqual({
      status: { not: "expired" },
      OR: [
        { ceoActedAt: { gt: start } },
        { corroboratedAt: { gt: start } },
        { statusChangedAt: { gt: start } },
      ],
      company: { is: { excludedAs: null } },
    });
  });

  it("has no time bound for all and no status filter with includeExpired", () => {
    expect(
      ceoLeadWhere({
        asOf: AS_OF,
        window: "all",
        icpOnly: false,
        includeExpired: true,
      }),
    ).toEqual({ company: { is: { excludedAs: null } } });
  });

  it("applies the ICP filter to the lead's company", () => {
    expect(
      ceoLeadWhere({
        asOf: AS_OF,
        window: "24h",
        icpOnly: true,
        includeExpired: false,
      }).company,
    ).toEqual({
      is: {
        excludedAs: null,
        OR: [{ icpFit: { gte: 60 } }, { icpFit: null, hasIcpBuyer: true }],
      },
    });
  });
});

describe("monitoredRepWhere", () => {
  it("is active and (pinned or a monitored role)", () => {
    expect(monitoredRepWhere(["ae", "ceo_founder"])).toEqual({
      status: "active",
      OR: [{ pinned: true }, { role: { in: ["ae", "ceo_founder"] } }],
    });
  });
});

describe("member", () => {
  it("narrows known values and rejects others", () => {
    const tiers = ["super", "hot", "warm", "cooled"] as const;
    expect(member(tiers, "hot")).toBe("hot");
    expect(member(tiers, "lukewarm")).toBeNull();
    expect(member(tiers, null)).toBeNull();
    expect(member(tiers, undefined)).toBeNull();
  });
});

describe("clampFeedText", () => {
  it("keeps short text and clamps long text to 280 chars", () => {
    expect(clampFeedText(null)).toBeNull();
    expect(clampFeedText("   ")).toBeNull();
    expect(clampFeedText(" hello ")).toBe("hello");
    const long = clampFeedText("x".repeat(500));
    expect(long).toHaveLength(280);
    expect(long?.endsWith("…")).toBe(true);
  });
});

describe("time labels", () => {
  it("formats asOf in PT", () => {
    expect(formatPtLabel(new Date("2026-10-13T14:00:00.000Z"))).toBe(
      "Oct 13, 7:00 AM PT",
    );
    expect(formatPtLabel(new Date("2026-12-01T22:30:00.000Z"))).toBe(
      "Dec 1, 2:30 PM PT",
    );
  });

  it("month start is midnight PT on the 1st", () => {
    expect(
      monthStartPt(new Date("2026-10-13T14:00:00.000Z")).toISOString(),
    ).toBe("2026-10-01T07:00:00.000Z");
    // 2026-11-01 03:00 UTC is still October 31 in PT.
    expect(
      monthStartPt(new Date("2026-11-01T03:00:00.000Z")).toISOString(),
    ).toBe("2026-10-01T07:00:00.000Z");
  });
});

describe("slackStatusOf", () => {
  const ok = new Date("2026-10-13T10:00:00.000Z");
  const later = new Date("2026-10-13T11:00:00.000Z");

  it("no_sender without a sender", () => {
    expect(
      slackStatusOf({
        slackSenderUserId: null,
        lastSlackOkAt: ok,
        lastSlackErrorAt: null,
      }),
    ).toBe("no_sender");
  });

  it("error when the last error is newer than the last success", () => {
    expect(
      slackStatusOf({
        slackSenderUserId: "user_1",
        lastSlackOkAt: ok,
        lastSlackErrorAt: later,
      }),
    ).toBe("error");
    expect(
      slackStatusOf({
        slackSenderUserId: "user_1",
        lastSlackOkAt: null,
        lastSlackErrorAt: ok,
      }),
    ).toBe("error");
  });

  it("ok otherwise", () => {
    expect(
      slackStatusOf({
        slackSenderUserId: "user_1",
        lastSlackOkAt: later,
        lastSlackErrorAt: ok,
      }),
    ).toBe("ok");
    expect(
      slackStatusOf({
        slackSenderUserId: "user_1",
        lastSlackOkAt: null,
        lastSlackErrorAt: null,
      }),
    ).toBe("ok");
  });
});

describe("unwrapManualRepResult", () => {
  it("returns repId and status on success", () => {
    expect(
      unwrapManualRepResult({ ok: true, repId: "rep_1", status: "excluded" }),
    ).toEqual({ repId: "rep_1", status: "excluded" });
  });

  it.each(["NOT_FOUND", "CONFLICT", "BAD_REQUEST"] as const)(
    "maps %s to a TRPCError with the same code",
    (code) => {
      let thrown: TRPCError | null = null;
      try {
        unwrapManualRepResult({ ok: false, code, message: "nope" });
      } catch (e) {
        if (e instanceof TRPCError) thrown = e;
      }
      expect(thrown?.code).toBe(code);
      expect(thrown?.message).toBe("nope");
    },
  );
});
