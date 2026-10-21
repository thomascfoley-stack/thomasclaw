import { describe, expect, it, vi } from "vitest";

vi.mock("~/server/clients/db", () => ({ db: {} }));

import { groupDays, groupPeople } from "./account-loader";
import type { LeadSummary } from "./lead-summary";
import {
  assembleQueue,
  countBands,
  type QueueCompanyRow,
} from "./queue-loader";
import type { SignalLine } from "./signal-line";

// Queue assembly (docs/radar-redesign-plan.md 5.5) over synthetic rows: the
// band and the order come from triage, the lead and the newest signal ride
// along, and an account Super through a lead alone is still listed.

const SCAN = "scan_latest";
const T0 = new Date("2026-10-20T14:00:00.000Z");
const DAY = 86_400_000;

function company(
  o: Partial<QueueCompanyRow> & { id: string },
): QueueCompanyRow {
  return {
    name: `Account ${o.id}`,
    linkedinUrl: null,
    tier: "warm",
    tierReason: "Example Vector reached 1 person",
    previousTier: null,
    tierChangedAt: null,
    icpFit: null,
    hasIcpBuyer: false,
    competitors30d: ["Example Vector"],
    people30d: 1,
    signals30d: 1,
    lastSignalAt: new Date(T0.getTime() - DAY),
    triageStatus: null,
    snoozedUntil: null,
    triageUpdatedAt: null,
    ownerEmail: null,
    ...o,
  };
}

function line(
  o: Partial<SignalLine> & { id: string; companyId: string },
): SignalLine {
  return {
    actedAt: new Date(T0.getTime() - DAY),
    actedAtExact: true,
    scanId: SCAN,
    kind: "reaction",
    actionLabel: "Liked",
    actionUrl: "https://www.linkedin.com/feed/update/1",
    postUrl: "https://www.linkedin.com/feed/update/1",
    text: null,
    quality: {
      verdict: "signal",
      reason: "Buyer post",
      strength: 2,
      source: "rule",
    },
    rep: {
      id: "rep_1",
      name: "Jordan Example",
      roleLabel: "AE",
      isCeo: false,
      competitorName: "Example Vector",
      competitorSlug: "example-vector",
      linkedinUrl: "https://www.linkedin.com/in/jordan-example",
    },
    person: {
      id: "person_1",
      name: "Priya Example",
      title: "VP Engineering",
      linkedinUrl: "https://www.linkedin.com/in/priya-example",
      isIcpBuyer: false,
      icpLevel: null,
      isCompanyPage: false,
    },
    ...o,
  };
}

function lead(o: Partial<LeadSummary> & { companyId: string }): LeadSummary {
  return {
    id: `lead_${o.companyId}`,
    status: "none_found",
    competitorName: "Example Graph",
    competitorSlug: "example-graph",
    ceo: {
      name: "Example CEO",
      linkedinUrl: "https://www.linkedin.com/in/ceo",
    },
    ceoAction: null,
    author: null,
    ceoActedAt: new Date(T0.getTime() - 3 * DAY),
    firstSeenAt: new Date(T0.getTime() - 3 * DAY),
    statusChangedAt: new Date(T0.getTime() - 2 * DAY),
    expiresAt: new Date(T0.getTime() + 27 * DAY),
    repsChecked: 4,
    skipReason: null,
    tierReason: null,
    corroboratedAt: null,
    corroboratingSignalIds: [],
    ...o,
  };
}

const SCOPE = {
  kind: "since",
  start: new Date(T0.getTime() - 7 * DAY),
} as const;

describe("assembleQueue", () => {
  it("ranks act before look before watch and keeps the newest signal and lead per row", () => {
    const rows = assembleQueue({
      companies: [
        company({ id: "w" }),
        company({
          id: "s",
          tier: "super",
          competitors30d: ["Example Vector", "Example Graph"],
          people30d: 3,
        }),
        company({ id: "l", tier: "hot", people30d: 2 }),
      ],
      leads: [
        lead({
          companyId: "w",
          status: "corroborated",
          tierReason: "CEO + AE",
        }),
      ],
      signals: [
        line({ id: "sig_s_new", companyId: "s" }),
        line({
          id: "sig_s_old",
          companyId: "s",
          actedAt: new Date(T0.getTime() - 2 * DAY),
          scanId: "scan_older",
        }),
        line({
          id: "sig_l",
          companyId: "l",
          kind: "comment",
          actionLabel: "Commented",
        }),
        line({ id: "sig_w", companyId: "w", scanId: "scan_older" }),
      ],
      latestScanId: SCAN,
      scope: SCOPE,
    });

    expect(rows.map((r) => [r.company.id, r.band])).toEqual([
      ["s", "act"],
      ["w", "act"],
      ["l", "look"],
    ]);
    const s = rows[0];
    expect(s?.latest?.id).toBe("sig_s_new");
    expect(s?.counts).toEqual({
      newInWindow: 2,
      newThisScan: 1,
      signals30d: 1,
      people30d: 3,
      competitors30d: ["Example Vector", "Example Graph"],
    });
    expect(s?.reasons.map((c) => c.key)).toEqual(["multi_competitor", "new"]);
    expect(s?.competitorSlugs).toEqual(["example-vector"]);
    const w = rows[1];
    expect(w?.lead?.status).toBe("corroborated");
    expect(w?.reasons[0]).toEqual({ key: "ceo_confirmed", text: "CEO + AE" });
    expect(w?.competitorSlugs).toEqual(["example-vector", "example-graph"]);
    expect(countBands(rows)).toEqual({ act: 2, look: 1, watch: 0 });
  });

  it("lists an account that only a lead brings in, with no signals", () => {
    const rows = assembleQueue({
      companies: [company({ id: "lead_only", tier: null, lastSignalAt: null })],
      leads: [lead({ companyId: "lead_only", status: "digging" })],
      signals: [],
      latestScanId: SCAN,
      scope: SCOPE,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.band).toBe("look");
    expect(rows[0]?.latest).toBeNull();
    expect(rows[0]?.reasons[0]?.key).toBe("ceo_checking");
  });

  it("counts new per scan under the all-time scope", () => {
    const rows = assembleQueue({
      companies: [company({ id: "a" })],
      leads: [],
      signals: [
        line({ id: "1", companyId: "a" }),
        line({ id: "2", companyId: "a", scanId: "scan_older" }),
      ],
      latestScanId: SCAN,
      scope: { kind: "all" },
    });
    expect(rows[0]?.counts.newInWindow).toBe(1);
  });
});

describe("triage state in the queue", () => {
  it("sorts snoozed rows last in their band and hides done rows until newer activity", () => {
    const later = new Date(T0.getTime() + DAY);
    const rows = assembleQueue({
      companies: [
        company({
          id: "snoozed",
          tier: "super",
          triageStatus: "snoozed",
          snoozedUntil: later,
          people30d: 9,
        }),
        company({ id: "plain", tier: "super" }),
        company({
          id: "done_old",
          tier: "super",
          triageStatus: "done",
          triageUpdatedAt: new Date(T0.getTime() - DAY / 2),
          lastSignalAt: new Date(T0.getTime() - DAY),
        }),
        company({
          id: "done_new",
          tier: "super",
          triageStatus: "done",
          triageUpdatedAt: new Date(T0.getTime() - 2 * DAY),
          lastSignalAt: new Date(T0.getTime() - DAY),
        }),
      ],
      leads: [],
      signals: [],
      latestScanId: SCAN,
      scope: SCOPE,
      now: T0,
      lastActions: new Map([
        [
          "plain",
          { summary: "Marked done", actorEmail: "t@example.com", at: T0 },
        ],
      ]),
    });
    expect(rows.map((r) => r.company.id)).toEqual([
      "done_new",
      "plain",
      "snoozed",
    ]);
    expect(rows[2]?.reasons.at(-1)?.text).toBe("Snoozed until Oct 21");
    expect(rows[1]?.reasons.at(-1)?.text).toBe("t: Marked done · Oct 20");
    expect(rows[1]?.lastAction?.summary).toBe("Marked done");
  });
});

describe("account grouping", () => {
  it("groups signals by person, ICP buyers first, and by PT day newest first", () => {
    const signals = [
      line({
        id: "1",
        companyId: "a",
        actedAt: new Date("2026-10-20T03:00:00.000Z"),
      }),
      line({
        id: "2",
        companyId: "a",
        actedAt: new Date("2026-10-19T20:00:00.000Z"),
        person: {
          id: "person_2",
          name: "Sam Example",
          title: "CTO",
          linkedinUrl: null,
          isIcpBuyer: true,
          icpLevel: "c_level",
          isCompanyPage: false,
        },
      }),
      line({
        id: "3",
        companyId: "a",
        actedAt: new Date("2026-10-18T20:00:00.000Z"),
      }),
    ];
    const people = groupPeople(signals);
    expect(people.map((p) => [p.id, p.engagements.length])).toEqual([
      ["person_2", 1],
      ["person_1", 2],
    ]);
    // 03:00 UTC on Oct 20 is still Oct 19 in PT.
    expect(groupDays(signals).map((d) => [d.day, d.signals.length])).toEqual([
      ["2026-10-19", 2],
      ["2026-10-18", 1],
    ]);
  });
});
