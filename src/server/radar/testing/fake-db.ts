// In-memory stand-in for the Prisma client, for Radar unit tests only
// (vi.mock("~/server/clients/db") → { db: fakeDb }). It implements just the
// query vocabulary the radar_* modules use: scalar where filters with
// AND/OR/NOT, select projection, orderBy, take, distinct, increments, unique
// keys (P2002, incl. the partial "one active scan per kind" index),
// createMany skipDuplicates, *AndReturn, groupBy/aggregate, and interactive
// transactions that roll back on throw. Every call runs synchronously inside
// its promise, so each statement is atomic like a row-locked UPDATE, and an
// interactive transaction holds an exclusive lock: statements from outside it
// wait until it commits or rolls back, so they never see its partial writes.
import { AsyncLocalStorage } from "node:async_hooks";
import { Prisma } from "~/generated/prisma/client";

type Scalar = string | number | boolean | Date | null;
export type FakeValue = Scalar | undefined | FakeValue[] | FakeObject;
export type FakeObject = { [k: string]: FakeValue };
export type FakeRow = FakeObject;

export const FAKE_MODELS = [
  "radarSettings",
  "radarCompetitor",
  "radarRep",
  "radarRepEvent",
  "radarRepMonitor",
  "radarPerson",
  "radarCompany",
  "radarSignal",
  "radarScan",
  "radarApifyRun",
  "radarCeoLead",
  "radarPostVerdict",
  "radarJudgeCall",
  "radarAction",
  "radarCategory",
  "radarCompetitorCategory",
] as const;
export type FakeModel = (typeof FAKE_MODELS)[number];

const ACTIVE_SCAN = ["starting", "running", "enriching", "finalizing"];

function isActiveScan(row: FakeRow): boolean {
  return typeof row.status === "string" && ACTIVE_SCAN.includes(row.status);
}

const UNIQUES: Record<FakeModel, string[][]> = {
  radarSettings: [["id"]],
  radarCompetitor: [
    ["id"],
    ["slug"],
    ["linkedinUniversalName"],
    ["linkedinCompanyId"],
  ],
  radarRep: [["id"], ["linkedinUrl"], ["vanityUrl"], ["linkedinProfileId"]],
  radarRepEvent: [["id"]],
  radarRepMonitor: [["id"], ["repId", "kind"]],
  radarPerson: [["id"], ["personKey"], ["linkedinProfileId"]],
  radarCompany: [["id"], ["universalName"], ["linkedinCompanyId"], ["nameKey"]],
  radarSignal: [["id"], ["repId", "kind", "externalId"]],
  radarScan: [["id"], ["slotKey"]],
  radarApifyRun: [["id"], ["scanId", "purpose", "batchNo"], ["apifyRunId"]],
  radarCeoLead: [["id"], ["competitorId", "companyId"]],
  radarPostVerdict: [["id"], ["postKey", "authorPersonId"]],
  radarJudgeCall: [["id"]],
  radarAction: [["id"]],
  radarCategory: [["id"], ["slug"]],
  radarCompetitorCategory: [["competitorId", "categoryId"]],
};

const ALL_ROLES = [
  "ae",
  "sdr_bdr",
  "sales_leader",
  "account_manager",
  "partnerships",
  "solutions_engineer",
  "ceo_founder",
];

function defaults(model: FakeModel, now: Date): FakeRow {
  const base: FakeRow = { createdAt: now, updatedAt: now };
  switch (model) {
    case "radarSettings":
      return {
        ...base,
        id: "singleton",
        slackSenderUserId: null,
        slackSenderEmail: null,
        slackSenderSetAt: null,
        slackChannelId: "C0C8Y2MECM8",
        slackChannelLabel: "#competitor-radar",
        monitoredRoles: [...ALL_ROLES],
        scanDays: ["mon", "wed", "fri"],
        activityMaxItemsPerProfile: 10,
        activityBatchSize: 50,
        scanBudgetUsd: 8,
        rosterBudgetUsd: 60,
        monthlyBudgetUsd: 400,
        enrichMaxPersonsPerScan: 300,
        publishMaxAgeHours: 72,
        corroborationWindowDays: 90,
        digMaxItemsPerProfile: 50,
        digCooldownDays: 30,
        maxDigsPerScan: 5,
        digBudgetUsd: 3,
        lastSlackOkAt: null,
        lastSlackError: null,
        lastSlackErrorAt: null,
        qualityRecheckRequestedAt: null,
        qualityRecheckRequestedBy: null,
        qualityRecheckCompletedAt: null,
        heldSignalsReleasedAt: null,
        qualityJudgePausedUntil: null,
        hydraSyncCursors: {},
        hydraSyncLockedAt: null,
        hydraSyncLockedBy: null,
        hydraSyncedAt: null,
        hydraSyncError: null,
        hydraSyncErrorAt: null,
        updatedByEmail: null,
      };
    case "radarCompetitor":
      return {
        ...base,
        linkedinCompanyId: null,
        aliases: [],
        active: true,
        source: "seed",
        addedByEmail: null,
        notes: null,
        pausedAt: null,
        pausedByEmail: null,
        rosterRefreshedAt: null,
      };
    case "radarRep":
      return {
        ...base,
        vanityUrl: null,
        linkedinProfileId: null,
        title: null,
        role: null,
        isCeo: false,
        status: "active",
        statusChangedAt: now,
        pinned: false,
        location: null,
        firstSeenAt: now,
        lastSeenInRosterAt: null,
        recheckRequestedAt: null,
        recheckMisses: 0,
        departedAt: null,
        departedToCompany: null,
        signalsFromAt: null,
        lastScannedAt: null,
        lastSignalAt: null,
        addedByEmail: null,
      };
    case "radarRepEvent":
      return {
        ...base,
        fromValue: null,
        toValue: null,
        at: now,
        actorEmail: null,
        scanId: null,
      };
    case "radarRepMonitor":
      return { ...base, monitoredSince: null, lastSuccessAt: null };
    case "radarPerson":
      return {
        ...base,
        linkedinProfileId: null,
        publicIdentifier: null,
        linkedinUrl: null,
        name: null,
        headline: null,
        title: null,
        companyId: null,
        companyName: null,
        location: null,
        website: null,
        pastCompanies: [],
        pastCompaniesAt: null,
        isUsLocation: false,
        isTechnical: false,
        personaReason: null,
        isIcpBuyer: false,
        icpLevel: null,
        enrichStatus: "pending",
        enrichAttempts: 0,
        enrichRequestedAt: null,
        enrichedAt: null,
      };
    case "radarCompany":
      return {
        ...base,
        universalName: null,
        linkedinCompanyId: null,
        nameKey: null,
        linkedinUrl: null,
        domain: null,
        excludedAs: null,
        markedAs: null,
        markedAt: null,
        markedByEmail: null,
        markNote: null,
        markSource: null,
        crmRef: null,
        competitorId: null,
        icpFit: null,
        icpFitSource: null,
        icpFitUpdatedAt: null,
        tier: null,
        previousTier: null,
        tierReason: null,
        tierComputedAt: null,
        tierChangedAt: null,
        signals30d: 0,
        people30d: 0,
        competitors30d: [],
        icpBuyers30d: 0,
        hasIcpBuyer: false,
        firstSignalAt: null,
        lastSignalAt: null,
        alertedTier: null,
        alertedAt: null,
        alertPendingTier: null,
        alertClaimToken: null,
        alertClaimedAt: null,
        alertSendingAt: null,
        triageStatus: null,
        snoozedUntil: null,
        triageUpdatedAt: null,
        triageByEmail: null,
        ownerEmail: null,
      };
    case "radarSignal":
      return {
        ...base,
        reactionType: null,
        reactionTarget: null,
        repIsCeo: false,
        postId: null,
        postText: null,
        commentText: null,
        postedAt: null,
        actedAtExact: true,
        isBaseline: false,
        authorPersonId: null,
        authorName: null,
        authorHeadline: null,
        authorLinkedinUrl: null,
        companyId: null,
        excludedReason: null,
        readyAt: null,
        qualityVerdict: null,
        qualityReason: null,
        qualityStrength: null,
        qualitySource: null,
        qualityCheckedAt: null,
        qualityRetryAt: null,
        heldReleasedAt: null,
        publishableAt: null,
        firstSeenRunId: null,
        firstSeenAt: now,
        publishClaimToken: null,
        publishClaimedAt: null,
        publishSendingAt: null,
        publishedAt: null,
        publishSlackTs: null,
      };
    case "radarScan":
      return {
        ...base,
        competitorIds: [],
        status: "starting",
        statusChangedAt: now,
        requestedBy: null,
        lockedBy: null,
        lockedAt: null,
        startedAt: now,
        completedAt: null,
        tiersAsOf: null,
        repsPlanned: 0,
        repsSkipped: 0,
        runsTotal: 0,
        runsFailed: 0,
        itemsFetched: 0,
        signalsInserted: 0,
        baselineSignals: 0,
        signalsReady: 0,
        signalsExcluded: 0,
        personsEnriched: 0,
        digsStarted: 0,
        digSignals: 0,
        digPlannedAt: null,
        digEnrichAt: null,
        signalsPublished: 0,
        escalations: 0,
        repsJoined: 0,
        repsDeparted: 0,
        repsOutOfScope: 0,
        costUsd: 0,
        error: null,
        noticeClaimToken: null,
        noticeClaimedAt: null,
        noticeSendingAt: null,
        noticeParts: 0,
        noticeSentAt: null,
      };
    case "radarApifyRun":
      return {
        ...base,
        repIds: [],
        personIds: [],
        isBaseline: false,
        competitorId: null,
        maxItems: null,
        maxChargeUsd: null,
        apifyRunId: null,
        apifyActId: null,
        datasetId: null,
        status: "pending",
        apifyStatus: null,
        attempts: 0,
        lockedBy: null,
        lockedAt: null,
        lastPolledAt: null,
        startedAt: null,
        finishedAt: null,
        processedAt: null,
        processedOffset: 0,
        itemCount: 0,
        insertedCount: 0,
        totalAvailable: null,
        costUsd: null,
        error: null,
      };
    case "radarCeoLead":
      return {
        ...base,
        triggeringSignalId: null,
        status: "queued",
        statusChangedAt: now,
        firstSeenAt: now,
        firstSeenScanId: null,
        lastEvaluatedAt: null,
        digScanId: null,
        digRunIds: [],
        digStartedAt: null,
        digCompletedAt: null,
        lastDigAt: null,
        digAttempts: 0,
        digSkipReason: null,
        repsChecked: 0,
        corroboratingSignalIds: [],
        corroboratedAt: null,
        tierReason: null,
        announcedStatus: null,
        announcePendingStatus: null,
        announceClaimToken: null,
        announceClaimedAt: null,
        announceSendingAt: null,
      };
    case "radarPostVerdict":
      return {
        ...base,
        reason: "",
        strength: null,
        model: "",
        actions: "",
        attempts: 0,
        lastAttemptAt: null,
        claimToken: null,
        claimedAt: null,
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 0,
        judgedAt: now,
      };
    case "radarJudgeCall":
      return { ...base, costUsd: 0, finishedAt: null };
    case "radarAction":
      return {
        ...base,
        companyId: null,
        personId: null,
        leadId: null,
        previewHash: null,
        conversationId: null,
        draftedByRunId: null,
        supersedesId: null,
        approvedAt: null,
        claimToken: null,
        claimedAt: null,
        sendingAt: null,
        sentAt: null,
        externalId: null,
        error: null,
      };
    case "radarCategory":
      return {
        ...base,
        description: null,
        color: null,
        createdByEmail: null,
      };
    case "radarCompetitorCategory":
      return { createdAt: now };
  }
}

// ---- value helpers ----

function isObject(v: FakeValue): v is FakeObject {
  return (
    typeof v === "object" &&
    v !== null &&
    !(v instanceof Date) &&
    !Array.isArray(v)
  );
}

function eq(a: FakeValue, b: FakeValue): boolean {
  const x = a ?? null;
  const y = b ?? null;
  if (x instanceof Date && y instanceof Date)
    return x.getTime() === y.getTime();
  if (Array.isArray(x) || Array.isArray(y) || isObject(x) || isObject(y)) {
    return JSON.stringify(x) === JSON.stringify(y);
  }
  return x === y;
}

function cmp(a: FakeValue, b: FakeValue): number | null {
  if (a === null || a === undefined || b === null || b === undefined)
    return null;
  if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime();
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "string" && typeof b === "string")
    return a < b ? -1 : a > b ? 1 : 0;
  return null;
}

const FILTER_OPS = new Set([
  "isEmpty",
  "equals",
  "in",
  "notIn",
  "not",
  "lt",
  "lte",
  "gt",
  "gte",
  "startsWith",
  "contains",
  "has",
]);

function isFilter(v: FakeObject): boolean {
  const keys = Object.keys(v);
  return keys.length > 0 && keys.every((k) => FILTER_OPS.has(k));
}

function matchValue(value: FakeValue, cond: FakeValue): boolean {
  if (!isObject(cond) || !isFilter(cond)) return eq(value, cond);
  const v = value ?? null;
  for (const [op, arg] of Object.entries(cond)) {
    if (arg === undefined) continue;
    const c = cmp(v, arg);
    switch (op) {
      case "equals":
        if (!eq(v, arg)) return false;
        break;
      case "in":
        if (!Array.isArray(arg) || !arg.some((a) => eq(v, a))) return false;
        break;
      case "notIn":
        if (v === null || (Array.isArray(arg) && arg.some((a) => eq(v, a))))
          return false;
        break;
      case "not":
        if (arg === null) {
          if (v === null) return false;
        } else if (isObject(arg) && isFilter(arg)) {
          if (matchValue(v, arg)) return false;
        } else if (v === null || eq(v, arg)) {
          return false;
        }
        break;
      case "lt":
        if (c === null || !(c < 0)) return false;
        break;
      case "lte":
        if (c === null || !(c <= 0)) return false;
        break;
      case "gt":
        if (c === null || !(c > 0)) return false;
        break;
      case "gte":
        if (c === null || !(c >= 0)) return false;
        break;
      case "startsWith":
        if (
          typeof v !== "string" ||
          typeof arg !== "string" ||
          !v.startsWith(arg)
        )
          return false;
        break;
      case "contains":
        if (
          typeof v !== "string" ||
          typeof arg !== "string" ||
          !v.includes(arg)
        )
          return false;
        break;
      case "has":
        if (!Array.isArray(v) || !v.some((x) => eq(x, arg))) return false;
        break;
      case "isEmpty":
        if (!Array.isArray(v) || (v.length === 0) !== (arg === true))
          return false;
        break;
    }
  }
  return true;
}

// To-one relation filters ({ company: { is: {...} } }): the related row is
// looked up by foreign key in the live fake tables.
const TO_ONE_RELATIONS: Record<string, { model: FakeModel; fk: string }> = {
  company: { model: "radarCompany", fk: "companyId" },
};
let relationTables: Record<FakeModel, FakeRow[]> | null = null;

function matchesRelation(row: FakeRow, key: string, cond: FakeObject): boolean {
  const rel = TO_ONE_RELATIONS[key];
  if (!rel || !relationTables || !("is" in cond)) {
    throw new Error(`fake-db: unsupported nested filter on "${key}"`);
  }
  const fk = row[rel.fk];
  const target =
    typeof fk === "string"
      ? (relationTables[rel.model].find((r) => r.id === fk) ?? null)
      : null;
  if (cond.is === null) return target === null;
  return target !== null && matchesWhere(target, cond.is);
}

export function matchesWhere(row: FakeRow, where: FakeValue): boolean {
  if (where === undefined || where === null) return true;
  if (!isObject(where)) throw new Error("fake-db: where must be an object");
  for (const [key, cond] of Object.entries(where)) {
    if (cond === undefined) continue;
    if (key === "AND") {
      const list = Array.isArray(cond) ? cond : [cond];
      if (!list.every((w) => matchesWhere(row, w))) return false;
      continue;
    }
    if (key === "OR") {
      if (!Array.isArray(cond) || !cond.some((w) => matchesWhere(row, w)))
        return false;
      continue;
    }
    if (key === "NOT") {
      const list = Array.isArray(cond) ? cond : [cond];
      if (list.some((w) => matchesWhere(row, w))) return false;
      continue;
    }
    if (isObject(cond) && !isFilter(cond)) {
      if (!matchesRelation(row, key, cond)) return false;
      continue;
    }
    if (!matchValue(row[key], cond)) return false;
  }
  return true;
}

function clone<T extends FakeValue>(v: T): T {
  return structuredClone(v);
}

function project(row: FakeRow, select: FakeValue): FakeRow {
  if (!isObject(select)) return clone(row);
  const out: FakeRow = {};
  for (const [k, on] of Object.entries(select)) {
    if (on === true) out[k] = clone(row[k]);
    else if (on !== undefined && on !== false) {
      throw new Error(`fake-db: unsupported nested select "${k}"`);
    }
  }
  return out;
}

function sortRows(rows: FakeRow[], orderBy: FakeValue): FakeRow[] {
  if (!orderBy) return rows;
  const specs = (Array.isArray(orderBy) ? orderBy : [orderBy]).flatMap((o) =>
    isObject(o) ? Object.entries(o) : [],
  );
  return [...rows].sort((a, b) => {
    for (const [field, spec] of specs) {
      const dir = isObject(spec) ? spec.sort : spec;
      const desc = dir === "desc";
      const nulls = isObject(spec) ? spec.nulls : undefined;
      const av = a[field] ?? null;
      const bv = b[field] ?? null;
      if (av === null || bv === null) {
        if (av === bv) continue;
        // Postgres: ASC → NULLS LAST, DESC → NULLS FIRST.
        const nullsFirst = nulls ? nulls === "first" : desc;
        return (av === null) === nullsFirst ? -1 : 1;
      }
      const c = cmp(av, bv) ?? 0;
      if (c !== 0) return desc ? -c : c;
    }
    return 0;
  });
}

function applyData(row: FakeRow, data: FakeValue, now: Date): void {
  if (!isObject(data)) throw new Error("fake-db: data must be an object");
  for (const [k, v] of Object.entries(data)) {
    if (v === undefined) continue;
    if (isObject(v) && ("increment" in v || "decrement" in v || "set" in v)) {
      const current = typeof row[k] === "number" ? Number(row[k]) : 0;
      if (typeof v.increment === "number") row[k] = current + v.increment;
      else if (typeof v.decrement === "number") row[k] = current - v.decrement;
      else row[k] = clone(v.set);
      continue;
    }
    row[k] = clone(v);
  }
  row.updatedAt = now;
}

export function uniqueViolation(model: string): Error {
  return new Prisma.PrismaClientKnownRequestError(
    `Unique constraint failed on ${model}`,
    { code: "P2002", clientVersion: "fake" },
  );
}

// ---- the fake client ----

let idCounter = 0;
function newId(): string {
  idCounter += 1;
  return `c${String(idCounter).padStart(24, "0")}`;
}

type Args = FakeObject | undefined;

export function createFakeDb() {
  const tables = Object.fromEntries(
    FAKE_MODELS.map((m) => [m, [] as FakeRow[]]),
  ) as Record<FakeModel, FakeRow[]>;
  relationTables = tables;

  const conflicts = (
    model: FakeModel,
    row: FakeRow,
    except?: FakeRow,
  ): boolean => {
    const table = tables[model];
    for (const key of UNIQUES[model]) {
      if (!key.every((f) => row[f] !== null && row[f] !== undefined)) continue;
      if (table.some((r) => r !== except && key.every((f) => eq(r[f], row[f]))))
        return true;
    }
    if (
      model === "radarScan" &&
      isActiveScan(row) &&
      table.some((r) => r !== except && r.kind === row.kind && isActiveScan(r))
    ) {
      return true;
    }
    return false;
  };

  const insert = (
    model: FakeModel,
    data: FakeValue,
    skipDuplicates: boolean,
  ): FakeRow | null => {
    if (!isObject(data))
      throw new Error("fake-db: create data must be an object");
    const now = new Date();
    const row: FakeRow = {
      ...defaults(model, now),
      id: model === "radarSettings" ? "singleton" : newId(),
    };
    applyData(row, data, now);
    if (conflicts(model, row)) {
      if (skipDuplicates) return null;
      throw uniqueViolation(model);
    }
    tables[model].push(row);
    return row;
  };

  const select = (model: FakeModel, args: Args): FakeRow[] => {
    let rows = tables[model].filter((r) => matchesWhere(r, args?.where));
    rows = sortRows(rows, args?.orderBy);
    if (Array.isArray(args?.distinct)) {
      const fields = args.distinct.map(String);
      const seen = new Set<string>();
      rows = rows.filter((r) => {
        const key = JSON.stringify(fields.map((f) => r[f] ?? null));
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }
    if (typeof args?.skip === "number") rows = rows.slice(args.skip);
    if (typeof args?.take === "number") rows = rows.slice(0, args.take);
    return rows;
  };

  const update = (model: FakeModel, row: FakeRow, data: FakeValue): void => {
    const next = structuredClone(row);
    applyData(next, data, new Date());
    if (conflicts(model, next, row)) throw uniqueViolation(model);
    Object.assign(row, next);
  };

  // Exclusive transaction lock; statements issued inside the running
  // transaction (tracked with AsyncLocalStorage) pass through.
  const inTx = new AsyncLocalStorage<boolean>();
  let lock: Promise<void> | null = null;
  const gate = async () => {
    while (lock && !inTx.getStore()) await lock;
  };

  const delegate = (model: FakeModel) =>
    gated({
      findMany: async (args?: Args) =>
        select(model, args).map((r) => project(r, args?.select)),
      findFirst: async (args?: Args) => {
        const row = select(model, args)[0];
        return row ? project(row, args?.select) : null;
      },
      findUnique: async (args: Args) => {
        const row = tables[model].find((r) => matchesWhere(r, args?.where));
        return row ? project(row, args?.select) : null;
      },
      count: async (args?: Args) => select(model, args).length,
      aggregate: async (args: Args) => {
        const rows = select(model, args);
        const sum: FakeObject = {};
        if (isObject(args?._sum)) {
          for (const field of Object.keys(args._sum)) {
            const values = rows
              .map((r) => r[field])
              .filter((v): v is number => typeof v === "number");
            sum[field] = values.length
              ? values.reduce((s, n) => s + n, 0)
              : null;
          }
        }
        return { _sum: sum };
      },
      groupBy: async (args: Args) => {
        const by = Array.isArray(args?.by) ? args.by.map(String) : [];
        const groups = new Map<string, FakeRow[]>();
        for (const r of select(model, args)) {
          const key = JSON.stringify(by.map((f) => r[f] ?? null));
          groups.set(key, [...(groups.get(key) ?? []), r]);
        }
        return [...groups.values()].map((rows) => {
          const first = rows[0] ?? {};
          const out: FakeObject = {};
          for (const f of by) out[f] = clone(first[f] ?? null);
          for (const agg of ["_max", "_min"] as const) {
            const spec = args?.[agg];
            if (!isObject(spec)) continue;
            const values: FakeObject = {};
            for (const field of Object.keys(spec)) {
              let best: FakeValue = null;
              for (const r of rows) {
                const c = cmp(r[field], best);
                if (
                  best === null ||
                  (c !== null && (agg === "_max" ? c > 0 : c < 0))
                ) {
                  best = r[field] ?? best;
                }
              }
              values[field] = clone(best);
            }
            out[agg] = values;
          }
          if (args?._count) out._count = { _all: rows.length };
          return out;
        });
      },
      create: async (args: Args) => {
        const row = insert(model, args?.data, false);
        if (!row) throw uniqueViolation(model);
        return project(row, args?.select);
      },
      createMany: async (args: Args) => {
        const list = Array.isArray(args?.data) ? args.data : [args?.data];
        let count = 0;
        for (const d of list)
          if (insert(model, d, args?.skipDuplicates === true)) count += 1;
        return { count };
      },
      createManyAndReturn: async (args: Args) => {
        const list = Array.isArray(args?.data) ? args.data : [args?.data];
        const out: FakeRow[] = [];
        for (const d of list) {
          const row = insert(model, d, args?.skipDuplicates === true);
          if (row) out.push(project(row, args?.select));
        }
        return out;
      },
      update: async (args: Args) => {
        const row = tables[model].find((r) => matchesWhere(r, args?.where));
        if (!row) {
          throw new Prisma.PrismaClientKnownRequestError("Record not found", {
            code: "P2025",
            clientVersion: "fake",
          });
        }
        update(model, row, args?.data);
        return project(row, args?.select);
      },
      updateMany: async (args: Args) => {
        const rows = tables[model].filter((r) => matchesWhere(r, args?.where));
        for (const row of rows) update(model, row, args?.data);
        return { count: rows.length };
      },
      updateManyAndReturn: async (args: Args) => {
        const rows = tables[model].filter((r) => matchesWhere(r, args?.where));
        for (const row of rows) update(model, row, args?.data);
        return rows.map((r) => project(r, args?.select));
      },
      upsert: async (args: Args) => {
        const row = tables[model].find((r) => matchesWhere(r, args?.where));
        if (row) {
          update(model, row, args?.update);
          return project(row, args?.select);
        }
        const where = isObject(args?.where) ? args.where : {};
        const created = insert(
          model,
          { ...where, ...(isObject(args?.create) ? args.create : {}) },
          false,
        );
        if (!created) throw uniqueViolation(model);
        return project(created, args?.select);
      },
      delete: async (args: Args) => {
        const index = tables[model].findIndex((r) =>
          matchesWhere(r, args?.where),
        );
        const [row] = index >= 0 ? tables[model].splice(index, 1) : [];
        if (!row) throw new Error(`fake-db: ${model} delete found no row`);
        return project(row, args?.select);
      },
      deleteMany: async (args?: Args) => {
        const keep = tables[model].filter((r) => !matchesWhere(r, args?.where));
        const count = tables[model].length - keep.length;
        tables[model] = keep;
        return { count };
      },
    });

  function gated<
    T extends Record<
      string,
      (args: Args) => Promise<FakeValue | FakeRow[] | FakeRow | number | null>
    >,
  >(methods: T): T {
    const out: Record<
      string,
      (args: Args) => Promise<FakeValue | FakeRow[] | FakeRow | number | null>
    > = {};
    for (const [name, fn] of Object.entries(methods)) {
      out[name] = async (args: Args) => {
        await gate();
        return fn(args);
      };
    }
    return out as T;
  }

  const models = {
    radarSettings: delegate("radarSettings"),
    radarCompetitor: delegate("radarCompetitor"),
    radarRep: delegate("radarRep"),
    radarRepEvent: delegate("radarRepEvent"),
    radarRepMonitor: delegate("radarRepMonitor"),
    radarPerson: delegate("radarPerson"),
    radarCompany: delegate("radarCompany"),
    radarSignal: delegate("radarSignal"),
    radarScan: delegate("radarScan"),
    radarApifyRun: delegate("radarApifyRun"),
    radarCeoLead: delegate("radarCeoLead"),
    radarPostVerdict: delegate("radarPostVerdict"),
    radarJudgeCall: delegate("radarJudgeCall"),
    radarAction: delegate("radarAction"),
    radarCategory: delegate("radarCategory"),
    radarCompetitorCategory: delegate("radarCompetitorCategory"),
  };

  const client = {
    tables,
    ...models,
    // The transaction client shares the model delegates (and their spies).
    $transaction: async <T>(
      arg: Promise<T>[] | ((tx: typeof models) => Promise<T>),
    ) => {
      if (Array.isArray(arg)) return Promise.all(arg);
      if (inTx.getStore()) return arg(models);
      await gate();
      let release: () => void = () => undefined;
      lock = new Promise<void>((resolve) => {
        release = resolve;
      });
      const snapshot = structuredClone(tables);
      try {
        return await inTx.run(true, () => arg(models));
      } catch (error) {
        for (const model of FAKE_MODELS) tables[model] = snapshot[model];
        throw error;
      } finally {
        lock = null;
        release();
      }
    },
    reset: () => {
      for (const model of FAKE_MODELS) tables[model] = [];
    },
    seed: (model: FakeModel, data: FakeObject): FakeRow => {
      const row = insert(model, data, false);
      if (!row) throw uniqueViolation(model);
      return row;
    },
  };
  return client;
}

export type FakeDb = ReturnType<typeof createFakeDb>;

// One shared instance: tests mock ~/server/clients/db with it and import it
// for seeding and assertions.
export const fakeDb = createFakeDb();
