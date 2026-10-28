import "server-only";

import type { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import {
  RadarSlackError,
  sendRadarSlackMessage,
  type RadarSlackSender,
  type SlackDelivery,
  type SlackMessage,
} from "~/server/clients/radar-slack";
import {
  RADAR_PUBLISH,
  RADAR_TIMING,
  TRACKED_ROLE_LABELS,
  actionLabel,
} from "./config";
import { isPlanLimitScanError } from "./plan-limit";
import { buildRosterDigestParts } from "./roster";
import { summarizeRosterTruncation } from "./roster-truncation";
import { errorMessage, hasTime, newToken, type Deadline } from "./runs";
import { radarDashboardUrl, radarQstashEnabled } from "./runtime";
import { activitySlot, nextScanShortLabel, rosterSlot } from "./scan-slots";
import { getRadarSettings, recordSlackOutcome, scanDaysOf } from "./settings";
import {
  buildCeoLeadMessages,
  buildDigestMessages,
  buildEscalationMessages,
  buildScanNoticeMessage,
  buildTestMessage,
  formatPtLabel,
  type DigestCompany,
  type DigestMeta,
  type CeoLeadItem,
  type DigestSignal,
  type EscalationItem,
} from "./slack-format";
import { escalationTarget, liveLeadWhere } from "./tiers";
import {
  ACTIVE_SCAN_STATUSES,
  ACTIVITY_PURPOSES,
  ANNOUNCED_CEO_LEAD_STATUSES,
  COUNTED_SIGNAL_WHERE,
  DIG_SKIP_REASONS,
  REACTION_TARGETS,
  REACTION_TYPES,
  SCAN_STATUSES,
  TIERS,
  trackedRoleSchema,
  type AnnouncedCeoLeadStatus,
  type ScanStatus,
  type Tier,
} from "./types";

// Slack publishing (docs/competitor-radar.md 3.9). The Composio call is not
// idempotent, so every message goes through claim -> sending marker -> send
// -> confirm | release. A send whose outcome is unknown is never repeated;
// a definite failure is released for a LATER run (never retried in this one).

export type PublishStepResult = {
  paused: boolean;
  claimed: number;
  published: number;
  released: number;
  unknown: number;
};

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;

// Section 3.8: a signal is a publish candidate when all of these hold.
// It must count (ready AND judged "signal", 4.9): noise and unjudged rows
// are never posted one by one. Baseline rows stay held unless the owner
// released them ("Post held signals", heldReleasedAt).
// Signals of a marked account (docs/radar-marks.md) are never posted.
const CANDIDATE = {
  ...COUNTED_SIGNAL_WHERE,
  company: { is: { markedAs: null } },
  OR: [{ isBaseline: false }, { heldReleasedAt: { not: null } }],
  publishableAt: { not: null },
  publishClaimToken: null,
  publishedAt: null,
} satisfies Prisma.RadarSignalWhereInput;

class LeaseLostError extends Error {
  constructor() {
    super("lease_lost");
    this.name = "LeaseLostError";
  }
}

function sleep(ms: number): Promise<void> {
  return ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve();
}

function parseTier(value: string | null): Tier | null {
  return TIERS.find((t) => t === value) ?? null;
}

function parseScanStatus(value: string): ScanStatus {
  return SCAN_STATUSES.find((s) => s === value) ?? "failed";
}

function failureOf(error: Error | null): {
  code: string;
  delivery: SlackDelivery;
} {
  if (error instanceof RadarSlackError) {
    return { code: error.code, delivery: error.delivery };
  }
  return { code: "error", delivery: "unknown" };
}

async function recordFailure(f: { code: string; delivery: SlackDelivery }) {
  await recordSlackOutcome({
    ok: false,
    code: f.delivery === "unknown" ? `unknown: ${f.code}` : f.code,
  });
}

// The confirm runs in its own try, retried (250 ms, 1 s, 4 s). On final
// failure the rows stay "sending": they look unknown and are never re-sent,
// which is correct because Slack did receive them.
async function confirmWithRetry(
  label: string,
  write: () => Promise<{ count: number }>,
): Promise<boolean> {
  const delays = [0, ...RADAR_PUBLISH.confirmRetryDelaysMs];
  for (const delay of delays) {
    await sleep(delay);
    try {
      await write();
      return true;
    } catch (error) {
      console.warn(
        `[radar] confirm ${label} failed: ${errorMessage(error instanceof Error ? error : null)}`,
      );
    }
  }
  console.error(`[radar] confirm ${label} gave up: delivered but not recorded`);
  return false;
}

export function scanLabelFor(scan: {
  kind: string;
  slotKey: string;
  startedAt: Date;
}): string {
  if (scan.kind === "roster") return rosterSlot(scan.startedAt).label;
  if (scan.slotKey.includes(":manual:")) {
    return `Manual scan, ${formatPtLabel(scan.startedAt)}`;
  }
  return activitySlot(scan.startedAt).label;
}

async function latestActivityScan() {
  return db.radarScan.findFirst({
    where: { kind: "activity", tiersAsOf: { not: null } },
    orderBy: { tiersAsOf: "desc" },
    select: { id: true, kind: true, slotKey: true, startedAt: true },
  });
}

function senderOf(settings: {
  slackSenderUserId: string | null;
  slackChannelId: string;
}): RadarSlackSender | null {
  return settings.slackSenderUserId
    ? {
        appUserId: settings.slackSenderUserId,
        channelId: settings.slackChannelId,
      }
    : null;
}

// ---- signal digest ----

const SIGNAL_SELECT = {
  id: true,
  repId: true,
  competitorId: true,
  companyId: true,
  kind: true,
  reactionType: true,
  reactionTarget: true,
  repIsCeo: true,
  actionUrl: true,
  authorType: true,
  authorPersonId: true,
  authorName: true,
  authorHeadline: true,
  postText: true,
  commentText: true,
  firstSeenScanId: true,
  qualityReason: true,
  qualityStrength: true,
} satisfies Prisma.RadarSignalSelect;

type CandidateSignal = Prisma.RadarSignalGetPayload<{
  select: typeof SIGNAL_SELECT;
}>;

type DigestContext = {
  reps: Map<string, { name: string; role: string | null }>;
  competitors: Map<string, string>;
  persons: Map<
    string,
    {
      name: string | null;
      title: string | null;
      headline: string | null;
      isIcpBuyer: boolean;
    }
  >;
  companies: Map<
    string,
    { name: string; tier: string | null; tierReason: string | null }
  >;
};

async function loadDigestContext(
  signals: readonly CandidateSignal[],
): Promise<DigestContext> {
  const ids = (pick: (s: CandidateSignal) => string | null) => [
    ...new Set(signals.map(pick).filter((v): v is string => v !== null)),
  ];
  const [reps, competitors, persons, companies] = await Promise.all([
    db.radarRep.findMany({
      where: { id: { in: ids((s) => s.repId) } },
      select: { id: true, name: true, role: true },
    }),
    db.radarCompetitor.findMany({ select: { id: true, name: true } }),
    db.radarPerson.findMany({
      where: { id: { in: ids((s) => s.authorPersonId) } },
      select: {
        id: true,
        name: true,
        title: true,
        headline: true,
        isIcpBuyer: true,
      },
    }),
    db.radarCompany.findMany({
      where: { id: { in: ids((s) => s.companyId) } },
      select: { id: true, name: true, tier: true, tierReason: true },
    }),
  ]);
  return {
    reps: new Map(reps.map((r) => [r.id, r])),
    competitors: new Map(competitors.map((c) => [c.id, c.name])),
    persons: new Map(persons.map((p) => [p.id, p])),
    companies: new Map(companies.map((c) => [c.id, c])),
  };
}

function digestSignal(s: CandidateSignal, ctx: DigestContext): DigestSignal {
  const rep = ctx.reps.get(s.repId);
  const role = trackedRoleSchema.safeParse(rep?.role);
  const person = s.authorPersonId
    ? ctx.persons.get(s.authorPersonId)
    : undefined;
  const reactionType = REACTION_TYPES.find((t) => t === s.reactionType) ?? null;
  const target = REACTION_TARGETS.find((t) => t === s.reactionTarget) ?? null;
  return {
    id: s.id,
    actionLabel: actionLabel(
      s.kind === "comment" ? "comment" : "reaction",
      reactionType,
      target,
    ),
    actionUrl: s.actionUrl,
    repName: rep?.name ?? "A rep",
    repRoleLabel: s.repIsCeo
      ? "CEO"
      : role.success
        ? TRACKED_ROLE_LABELS[role.data]
        : "rep",
    competitorName: ctx.competitors.get(s.competitorId) ?? "Competitor",
    personName: person?.name ?? s.authorName,
    personTitle: person?.title ?? person?.headline ?? s.authorHeadline,
    personIsIcpBuyer: person?.isIcpBuyer ?? false,
    authorIsCompany: s.authorType === "company",
    text: s.commentText ?? s.postText,
    quality: s.qualityReason
      ? {
          strength: qualityStrengthOf(s.qualityStrength),
          reason: s.qualityReason,
        }
      : null,
  };
}

function qualityStrengthOf(n: number | null): 1 | 2 | 3 {
  return n === 3 ? 3 : n === 2 ? 2 : 1;
}

function toDigestCompanies(
  signals: readonly CandidateSignal[],
  ctx: DigestContext,
): DigestCompany[] {
  const byCompany = new Map<string, DigestCompany>();
  for (const s of signals) {
    if (!s.companyId) continue;
    let entry = byCompany.get(s.companyId);
    if (!entry) {
      const company = ctx.companies.get(s.companyId);
      entry = {
        companyId: s.companyId,
        name: company?.name ?? "Unknown company",
        tier: parseTier(company?.tier ?? null) ?? "warm",
        tierReason: company?.tierReason ?? "",
        dashboardUrl: radarDashboardUrl({ company: s.companyId }),
        signals: [],
      };
      byCompany.set(s.companyId, entry);
    }
    entry.signals.push(digestSignal(s, ctx));
  }
  return [...byCompany.values()];
}

function tierCountsOf(
  companies: readonly DigestCompany[],
): DigestMeta["tierCounts"] {
  return {
    super: companies.filter((c) => c.tier === "super").length,
    hot: companies.filter((c) => c.tier === "hot").length,
    warm: companies.filter((c) => c.tier === "warm").length,
  };
}

async function creditPublished(
  ids: readonly string[],
  signals: readonly CandidateSignal[],
): Promise<void> {
  const wanted = new Set(ids);
  const perScan = new Map<string, number>();
  for (const s of signals) {
    if (wanted.has(s.id)) {
      perScan.set(s.firstSeenScanId, (perScan.get(s.firstSeenScanId) ?? 0) + 1);
    }
  }
  for (const [scanId, n] of perScan) {
    await db.radarScan.updateMany({
      where: { id: scanId },
      data: { signalsPublished: { increment: n } },
    });
  }
}

export async function publishPendingSignals(
  o: { now: Date } & Deadline,
): Promise<PublishStepResult & { skippedStale: number }> {
  const res = {
    paused: false,
    claimed: 0,
    published: 0,
    released: 0,
    unknown: 0,
    skippedStale: 0,
  };
  const settings = await getRadarSettings();
  const sender = senderOf(settings);
  if (!sender) return { ...res, paused: true };

  // Age-out guard: never flood the channel after a long outage.
  const staleBefore = new Date(
    o.now.getTime() - settings.publishMaxAgeHours * HOUR_MS,
  );
  res.skippedStale = (
    await db.radarSignal.updateMany({
      where: { ...CANDIDATE, publishableAt: { lt: staleBefore } },
      data: { publishClaimToken: "skipped:stale", publishClaimedAt: o.now },
    })
  ).count;

  const candidates = await db.radarSignal.findMany({
    where: CANDIDATE,
    orderBy: [{ publishableAt: "asc" }, { readyAt: "asc" }, { id: "asc" }],
    take: RADAR_PUBLISH.maxSignalsPerRun,
    select: SIGNAL_SELECT,
  });
  if (candidates.length === 0) return res;

  const [ctx, latest] = await Promise.all([
    loadDigestContext(candidates),
    latestActivityScan(),
  ]);
  const companies = toDigestCompanies(candidates, ctx);
  const meta: DigestMeta = {
    scanLabel: latest ? scanLabelFor(latest) : "Competitor Radar",
    dashboardUrl: radarDashboardUrl(),
    totalSignals: companies.reduce((n, c) => n + c.signals.length, 0),
    tierCounts: tierCountsOf(companies),
  };
  const planned = buildDigestMessages(companies, meta);

  let sent = 0;
  for (const msg of planned) {
    if (sent >= RADAR_PUBLISH.maxMessagesPerRun || !hasTime(o)) break;
    if (sent > 0) await sleep(RADAR_PUBLISH.minIntervalMs);

    // 1. Claim (one token per message). Rows another publisher holds are
    //    skipped by the conditional update.
    const token = newToken("pub_");
    // The verdict is re-checked here: a row judged noise since the
    // candidates were loaded (another tick, a re-check) is not claimed.
    const claimed = await db.radarSignal.updateManyAndReturn({
      where: {
        id: { in: msg.signalIds },
        publishClaimToken: null,
        publishedAt: null,
        ...COUNTED_SIGNAL_WHERE,
      },
      data: { publishClaimToken: token, publishClaimedAt: new Date() },
      select: { id: true },
    });
    if (claimed.length === 0) continue;
    res.claimed += claimed.length;
    let message: SlackMessage = msg.message;
    if (claimed.length < msg.signalIds.length) {
      const keep = new Set(claimed.map((c) => c.id));
      const subset = candidates.filter((c) => keep.has(c.id));
      const subsetCompanies = toDigestCompanies(subset, ctx);
      const rebuilt = buildDigestMessages(subsetCompanies, {
        ...meta,
        totalSignals: subset.length,
        tierCounts: tierCountsOf(subsetCompanies),
      })[0];
      if (!rebuilt) {
        await releaseSignals(token);
        continue;
      }
      message = rebuilt.message;
    }

    // 2. Durable sending marker, immediately before the call. A lease reset
    //    in between leaves the count short: roll back and do not send.
    if (!(await markSignalsSending(token, claimed.length))) continue;

    // 3. Send once.
    sent += 1;
    let ts: string | null;
    try {
      ({ ts } = await sendRadarSlackMessage(sender, message));
    } catch (error) {
      const failure = failureOf(error instanceof Error ? error : null);
      if (failure.delivery === "not_delivered") {
        await releaseSignals(token);
        res.released += claimed.length;
      } else {
        res.unknown += claimed.length;
        console.warn(
          `[radar] digest outcome unknown (${failure.code}): ${claimed.length} signals left unconfirmed, never re-sent`,
        );
      }
      await recordFailure(failure);
      break; // no further sends this run
    }

    // 4. Confirm.
    const publishedAt = new Date();
    await confirmWithRetry(`digest ${token}`, () =>
      db.radarSignal.updateMany({
        where: { publishClaimToken: token },
        data: { publishedAt, publishSlackTs: ts },
      }),
    );
    res.published += claimed.length;
    await recordSlackOutcome({ ok: true });
    await creditPublished(
      claimed.map((c) => c.id),
      candidates,
    );
  }
  return res;
}

async function markSignalsSending(
  token: string,
  expected: number,
): Promise<boolean> {
  try {
    await db.$transaction(async (tx) => {
      const n = await tx.radarSignal.updateMany({
        where: { publishClaimToken: token, publishSendingAt: null },
        data: { publishSendingAt: new Date() },
      });
      if (n.count !== expected) throw new LeaseLostError();
    });
    return true;
  } catch (error) {
    if (!(error instanceof LeaseLostError)) throw error;
    console.warn(`[radar] digest claim ${token} lost its lease: not sent`);
    await releaseSignals(token);
    return false;
  }
}

async function releaseSignals(token: string): Promise<void> {
  await db.radarSignal.updateMany({
    where: { publishClaimToken: token, publishedAt: null },
    data: {
      publishClaimToken: null,
      publishClaimedAt: null,
      publishSendingAt: null,
    },
  });
}

// ---- escalations ----

export async function publishEscalations(
  o: { now: Date } & Deadline,
): Promise<PublishStepResult> {
  const res: PublishStepResult = {
    paused: false,
    claimed: 0,
    published: 0,
    released: 0,
    unknown: 0,
  };
  const settings = await getRadarSettings();
  const sender = senderOf(settings);
  if (!sender) return { ...res, paused: true };

  const rows = await db.radarCompany.findMany({
    where: {
      excludedAs: null,
      markedAs: null,
      alertClaimToken: null,
      tier: { in: ["hot", "super"] },
    },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: {
      id: true,
      name: true,
      tier: true,
      previousTier: true,
      tierReason: true,
      people30d: true,
      signals30d: true,
      competitors30d: true,
      icpFit: true,
      alertedTier: true,
    },
  });
  const byId = new Map<
    string,
    (typeof rows)[number] & { target: "hot" | "super" }
  >();
  const items: EscalationItem[] = [];
  for (const c of rows) {
    const tier = parseTier(c.tier);
    const alerted = parseTier(c.alertedTier);
    const target = escalationTarget(tier, alerted);
    if (!target) continue;
    byId.set(c.id, { ...c, target });
    const previous = parseTier(c.previousTier);
    items.push({
      companyId: c.id,
      name: c.name,
      fromTier: previous !== tier ? previous : alerted,
      toTier: target,
      tierReason: c.tierReason ?? "",
      people30d: c.people30d,
      signals30d: c.signals30d,
      competitors30d: c.competitors30d,
      icpFit: c.icpFit,
      dashboardUrl: radarDashboardUrl({ company: c.id }),
    });
  }
  items.sort((a, b) =>
    a.toTier === b.toTier ? 0 : a.toTier === "super" ? -1 : 1,
  );
  const planned = buildEscalationMessages(items, {
    dashboardUrl: radarDashboardUrl(),
  });

  let sent = 0;
  for (const msg of planned) {
    if (sent >= RADAR_PUBLISH.maxMessagesPerRun || !hasTime(o)) break;
    if (sent > 0) await sleep(RADAR_PUBLISH.minIntervalMs);

    const token = newToken("esc_");
    const claimedIds: string[] = [];
    for (const companyId of msg.companyIds) {
      const c = byId.get(companyId);
      if (!c) continue;
      const r = await db.radarCompany.updateMany({
        where: {
          id: companyId,
          tier: c.target,
          alertClaimToken: null,
          alertedTier: c.alertedTier,
        },
        data: {
          alertPendingTier: c.target,
          alertClaimToken: token,
          alertClaimedAt: new Date(),
        },
      });
      if (r.count === 1) claimedIds.push(companyId);
    }
    if (claimedIds.length === 0) continue;
    res.claimed += claimedIds.length;
    let message = msg.message;
    if (claimedIds.length < msg.companyIds.length) {
      const rebuilt = buildEscalationMessages(
        items.filter((i) => claimedIds.includes(i.companyId)),
        { dashboardUrl: radarDashboardUrl() },
      )[0];
      if (!rebuilt) {
        await releaseEscalations(token);
        continue;
      }
      message = rebuilt.message;
    }

    try {
      await db.$transaction(async (tx) => {
        const n = await tx.radarCompany.updateMany({
          where: { alertClaimToken: token, alertSendingAt: null },
          data: { alertSendingAt: new Date() },
        });
        if (n.count !== claimedIds.length) throw new LeaseLostError();
      });
    } catch (error) {
      if (!(error instanceof LeaseLostError)) throw error;
      console.warn(
        `[radar] escalation claim ${token} lost its lease: not sent`,
      );
      await releaseEscalations(token);
      continue;
    }

    sent += 1;
    try {
      await sendRadarSlackMessage(sender, message);
    } catch (error) {
      const failure = failureOf(error instanceof Error ? error : null);
      if (failure.delivery === "not_delivered") {
        await releaseEscalations(token);
        res.released += claimedIds.length;
      } else {
        res.unknown += claimedIds.length;
        console.warn(`[radar] escalation outcome unknown (${failure.code})`);
      }
      await recordFailure(failure);
      break;
    }

    // alertedTier changes ONLY on confirmation.
    const alertedAt = new Date();
    for (const tier of ["hot", "super"] as const) {
      await confirmWithRetry(`escalation ${token} ${tier}`, () =>
        db.radarCompany.updateMany({
          where: { alertClaimToken: token, alertPendingTier: tier },
          data: {
            alertedTier: tier,
            alertedAt,
            alertPendingTier: null,
            alertClaimToken: null,
            alertClaimedAt: null,
            alertSendingAt: null,
          },
        }),
      );
    }
    res.published += claimedIds.length;
    await recordSlackOutcome({ ok: true });
    const latest = await latestActivityScan();
    if (latest) {
      await db.radarScan.updateMany({
        where: { id: latest.id },
        data: { escalations: { increment: claimedIds.length } },
      });
    }
  }
  return res;
}

async function releaseEscalations(token: string): Promise<void> {
  await db.radarCompany.updateMany({
    where: { alertClaimToken: token },
    data: {
      alertPendingTier: null,
      alertClaimToken: null,
      alertClaimedAt: null,
      alertSendingAt: null,
    },
  });
}

// ---- CEO leads (docs/competitor-radar.md 4.8) ----

function parseAnnounced(value: string): AnnouncedCeoLeadStatus | null {
  return ANNOUNCED_CEO_LEAD_STATUSES.find((s) => s === value) ?? null;
}

function signalActionLabel(s: {
  kind: string;
  reactionType: string | null;
  reactionTarget: string | null;
}): string {
  return actionLabel(
    s.kind === "comment" ? "comment" : "reaction",
    REACTION_TYPES.find((t) => t === s.reactionType) ?? null,
    REACTION_TARGETS.find((t) => t === s.reactionTarget) ?? null,
  );
}

// A lead is posted only when it reaches a RESULT (corroborated or
// none_found), never at queued/digging, and only while its triggering CEO
// engagement counts (judged "signal", 4.9).
const POSTED_CEO_LEAD_STATUSES = ["corroborated", "none_found"] as const;

async function loadCeoLeadItems(
  now: Date,
  corroborationWindowDays: number,
): Promise<CeoLeadItem[]> {
  const rows = await db.radarCeoLead.findMany({
    where: {
      status: { in: [...POSTED_CEO_LEAD_STATUSES] },
      company: { is: { markedAs: null } },
      announceClaimToken: null,
      triggeringSignalId: { not: null },
      ...liveLeadWhere(now),
    },
    orderBy: [{ firstSeenAt: "asc" }, { id: "asc" }],
    take: 100,
    select: {
      id: true,
      status: true,
      announcedStatus: true,
      competitorId: true,
      companyId: true,
      ceoRepId: true,
      triggeringSignalId: true,
      repsChecked: true,
      expiresAt: true,
      tierReason: true,
      digSkipReason: true,
      corroboratingSignalIds: true,
    },
  });
  const pending = rows.filter((r) => {
    const status = parseAnnounced(r.status);
    return status !== null && r.announcedStatus !== status;
  });
  if (pending.length === 0) return [];
  const countedTriggers = new Set(
    (
      await db.radarSignal.findMany({
        where: {
          id: {
            in: pending.flatMap((r) =>
              r.triggeringSignalId ? [r.triggeringSignalId] : [],
            ),
          },
          ...COUNTED_SIGNAL_WHERE,
        },
        select: { id: true },
      })
    ).map((s) => s.id),
  );
  const due = pending.filter(
    (r) => r.triggeringSignalId && countedTriggers.has(r.triggeringSignalId),
  );
  if (due.length === 0) return [];

  const signalIds = [
    ...new Set(
      due.flatMap((r) => [
        ...(r.triggeringSignalId ? [r.triggeringSignalId] : []),
        ...r.corroboratingSignalIds.slice(0, 3),
      ]),
    ),
  ];
  const signals = await db.radarSignal.findMany({
    where: { id: { in: signalIds } },
    select: {
      id: true,
      repId: true,
      kind: true,
      reactionType: true,
      reactionTarget: true,
      actionUrl: true,
      authorPersonId: true,
      authorName: true,
      authorHeadline: true,
    },
  });
  const signalById = new Map(signals.map((s) => [s.id, s]));
  const repIds = [
    ...new Set([...due.map((r) => r.ceoRepId), ...signals.map((s) => s.repId)]),
  ];
  const personIds = [
    ...new Set(
      signals
        .map((s) => s.authorPersonId)
        .filter((v): v is string => v !== null),
    ),
  ];
  const [reps, competitors, companies, persons] = await Promise.all([
    db.radarRep.findMany({
      where: { id: { in: repIds } },
      select: { id: true, name: true, role: true },
    }),
    db.radarCompetitor.findMany({ select: { id: true, name: true } }),
    db.radarCompany.findMany({
      where: { id: { in: [...new Set(due.map((r) => r.companyId))] } },
      select: { id: true, name: true },
    }),
    db.radarPerson.findMany({
      where: { id: { in: personIds } },
      select: { id: true, name: true, title: true, headline: true },
    }),
  ]);
  const repById = new Map(reps.map((r) => [r.id, r]));
  const competitorName = new Map(competitors.map((c) => [c.id, c.name]));
  const companyName = new Map(companies.map((c) => [c.id, c.name]));
  const personById = new Map(persons.map((p) => [p.id, p]));

  return due.flatMap((r): CeoLeadItem[] => {
    const status = parseAnnounced(r.status);
    if (!status) return [];
    const trigger = r.triggeringSignalId
      ? signalById.get(r.triggeringSignalId)
      : undefined;
    const author = trigger?.authorPersonId
      ? personById.get(trigger.authorPersonId)
      : undefined;
    return [
      {
        leadId: r.id,
        status,
        companyName: companyName.get(r.companyId) ?? "Unknown company",
        dashboardUrl: radarDashboardUrl({ company: r.companyId }),
        competitorName: competitorName.get(r.competitorId) ?? "Competitor",
        ceoName: repById.get(r.ceoRepId)?.name ?? "The CEO",
        ceoActionLabel: trigger ? signalActionLabel(trigger) : "Engaged",
        ceoActionUrl: trigger?.actionUrl ?? null,
        authorName: author?.name ?? trigger?.authorName ?? null,
        authorTitle:
          author?.title ?? author?.headline ?? trigger?.authorHeadline ?? null,
        repsChecked: r.repsChecked,
        corroborationWindowDays,
        watchUntil: r.expiresAt,
        tierReason: r.tierReason,
        skipReason: DIG_SKIP_REASONS.find((x) => x === r.digSkipReason) ?? null,
        engagements: r.corroboratingSignalIds.slice(0, 3).flatMap((id) => {
          const s = signalById.get(id);
          if (!s) return [];
          const rep = repById.get(s.repId);
          const role = trackedRoleSchema.safeParse(rep?.role);
          const person = s.authorPersonId
            ? personById.get(s.authorPersonId)
            : undefined;
          return [
            {
              actionLabel: signalActionLabel(s),
              actionUrl: s.actionUrl,
              repName: rep?.name ?? "A rep",
              repRoleLabel: role.success
                ? TRACKED_ROLE_LABELS[role.data]
                : "rep",
              personName: person?.name ?? s.authorName,
            },
          ];
        }),
      },
    ];
  });
}

// A lead's result (corroborated / none_found), once per status change.
// Same claim -> sending marker -> send -> confirm | release protocol as the
// escalations; announcedStatus changes ONLY on confirmation.
export async function publishCeoLeadUpdates(
  o: { now: Date } & Deadline,
): Promise<PublishStepResult> {
  const res: PublishStepResult = {
    paused: false,
    claimed: 0,
    published: 0,
    released: 0,
    unknown: 0,
  };
  const settings = await getRadarSettings();
  const sender = senderOf(settings);
  if (!sender) return { ...res, paused: true };

  const items = await loadCeoLeadItems(o.now, settings.corroborationWindowDays);
  if (items.length === 0) return res;
  const byId = new Map(items.map((i) => [i.leadId, i]));
  const planned = buildCeoLeadMessages(items, {
    dashboardUrl: radarDashboardUrl(),
  });

  let sent = 0;
  for (const msg of planned) {
    if (sent >= RADAR_PUBLISH.maxMessagesPerRun || !hasTime(o)) break;
    if (sent > 0) await sleep(RADAR_PUBLISH.minIntervalMs);

    const token = newToken("led_");
    const claimedIds: string[] = [];
    for (const leadId of msg.leadIds) {
      const item = byId.get(leadId);
      if (!item) continue;
      const r = await db.radarCeoLead.updateMany({
        where: { id: leadId, status: item.status, announceClaimToken: null },
        data: {
          announcePendingStatus: item.status,
          announceClaimToken: token,
          announceClaimedAt: new Date(),
        },
      });
      if (r.count === 1) claimedIds.push(leadId);
    }
    if (claimedIds.length === 0) continue;
    res.claimed += claimedIds.length;
    let message = msg.message;
    if (claimedIds.length < msg.leadIds.length) {
      const rebuilt = buildCeoLeadMessages(
        items.filter((i) => claimedIds.includes(i.leadId)),
        { dashboardUrl: radarDashboardUrl() },
      )[0];
      if (!rebuilt) {
        await releaseCeoLeads(token);
        continue;
      }
      message = rebuilt.message;
    }

    try {
      await db.$transaction(async (tx) => {
        const n = await tx.radarCeoLead.updateMany({
          where: { announceClaimToken: token, announceSendingAt: null },
          data: { announceSendingAt: new Date() },
        });
        if (n.count !== claimedIds.length) throw new LeaseLostError();
      });
    } catch (error) {
      if (!(error instanceof LeaseLostError)) throw error;
      console.warn(`[radar] CEO lead claim ${token} lost its lease: not sent`);
      await releaseCeoLeads(token);
      continue;
    }

    sent += 1;
    try {
      await sendRadarSlackMessage(sender, message);
    } catch (error) {
      const failure = failureOf(error instanceof Error ? error : null);
      if (failure.delivery === "not_delivered") {
        await releaseCeoLeads(token);
        res.released += claimedIds.length;
      } else {
        res.unknown += claimedIds.length;
        console.warn(
          `[radar] CEO lead update outcome unknown (${failure.code})`,
        );
      }
      await recordFailure(failure);
      break;
    }

    for (const status of ANNOUNCED_CEO_LEAD_STATUSES) {
      await confirmWithRetry(`CEO leads ${token} ${status}`, () =>
        db.radarCeoLead.updateMany({
          where: { announceClaimToken: token, announcePendingStatus: status },
          data: {
            announcedStatus: status,
            announcePendingStatus: null,
            announceClaimToken: null,
            announceClaimedAt: null,
            announceSendingAt: null,
          },
        }),
      );
    }
    res.published += claimedIds.length;
    await recordSlackOutcome({ ok: true });
  }
  return res;
}

async function releaseCeoLeads(token: string): Promise<void> {
  await db.radarCeoLead.updateMany({
    where: { announceClaimToken: token },
    data: {
      announcePendingStatus: null,
      announceClaimToken: null,
      announceClaimedAt: null,
      announceSendingAt: null,
    },
  });
}

// ---- scan notices ----

type NoticeScan = {
  id: string;
  kind: string;
  slotKey: string;
  status: string;
  startedAt: Date;
  completedAt: Date | null;
  runsTotal: number;
  baselineSignals: number;
  signalsExcluded: number;
  costUsd: number;
  error: string | null;
};

// Deterministic for a terminal scan, so a resumed part i is the same message.
async function buildNoticeParts(scan: NoticeScan): Promise<SlackMessage[]> {
  // A roster refresh that never ran (budget) gets the plain notice; every
  // other roster scan gets the roster digest (WP2b).
  // A plan-limit error (finalize.ts) marks refused runs, not a skipped
  // scan: it still gets the digest.
  if (
    scan.kind === "roster" &&
    (scan.error === null || isPlanLimitScanError(scan.error))
  ) {
    return buildRosterDigestParts(scan.id);
  }
  const runs = await db.radarApifyRun.findMany({
    where: { scanId: scan.id },
    orderBy: [{ purpose: "asc" }, { batchNo: "asc" }],
    select: {
      purpose: true,
      batchNo: true,
      status: true,
      apifyStatus: true,
      error: true,
      isBaseline: true,
      repIds: true,
      itemCount: true,
      maxItems: true,
      totalAvailable: true,
    },
  });
  const failed = runs.filter((r) => r.status === "failed");
  // Baseline = a rep's first activity run; CEO lead dig runs are also stored
  // as baseline rows but are not a baseline load.
  const activityPurposes: readonly string[] = ACTIVITY_PURPOSES;
  const baselineReps = new Set(
    runs
      .filter(
        (r) =>
          r.isBaseline &&
          r.status === "processed" &&
          activityPurposes.includes(r.purpose),
      )
      .flatMap((r) => r.repIds),
  ).size;
  const message = buildScanNoticeMessage({
    kind: scan.kind === "roster" ? "roster" : "activity",
    status: parseScanStatus(scan.status),
    scanLabel: scanLabelFor(scan),
    runsTotal: Math.max(scan.runsTotal, runs.length),
    runsFailed: failed.length,
    failedRuns: failed.map(
      (r) =>
        `${r.purpose} #${r.batchNo} ${r.apifyStatus ?? r.error ?? "failed"}`,
    ),
    // Refused runs only: a truncated roster run is processed with the same
    // code (roster-truncation.ts) and is reported by `truncation` below.
    planLimitRuns: runs.filter(
      (r) => r.status === "failed" && r.error === "apify_plan_limit",
    ).length,
    truncation: scan.kind === "roster" ? summarizeRosterTruncation(runs) : null,
    baselineSignals: scan.baselineSignals,
    baselineReps,
    signalsExcluded: scan.signalsExcluded,
    error: scan.error,
    nextScanLabel: nextScanShortLabel(scan.completedAt ?? scan.startedAt, {
      qstash: radarQstashEnabled(),
      scanDays: scanDaysOf(await getRadarSettings()),
    }),
    dashboardUrl: radarDashboardUrl(),
    costUsd: scan.costUsd,
  });
  return message ? [message] : [];
}

export async function publishScanNotice(
  scanId: string,
  o: Deadline,
): Promise<"sent" | "nothing" | "partial" | "not_claimable" | "paused"> {
  const settings = await getRadarSettings();
  const sender = senderOf(settings);
  if (!sender) return "paused";

  const scan = await db.radarScan.findUnique({ where: { id: scanId } });
  const active: readonly string[] = ACTIVE_SCAN_STATUSES;
  if (!scan) return "not_claimable";
  if (scan.noticeSentAt !== null || active.includes(scan.status)) {
    return "not_claimable";
  }
  const token = newToken("ntc_");
  const claim = await db.radarScan.updateMany({
    where: { id: scanId, noticeSentAt: null, noticeClaimToken: null },
    data: { noticeClaimToken: token, noticeClaimedAt: new Date() },
  });
  if (claim.count !== 1) return "not_claimable";

  const done = () =>
    db.radarScan.updateMany({
      where: { id: scanId, noticeClaimToken: token },
      data: {
        noticeSentAt: new Date(),
        noticeClaimToken: null,
        noticeClaimedAt: null,
        noticeSendingAt: null,
      },
    });
  const release = () =>
    db.radarScan.updateMany({
      where: { id: scanId, noticeClaimToken: token },
      data: {
        noticeClaimToken: null,
        noticeClaimedAt: null,
        noticeSendingAt: null,
      },
    });

  let parts: SlackMessage[];
  try {
    parts = await buildNoticeParts(scan);
  } catch (error) {
    await release();
    throw error;
  }
  if (parts.length === 0 || scan.noticeParts >= parts.length) {
    await done();
    return parts.length === 0 ? "nothing" : "sent";
  }

  for (let i = scan.noticeParts; i < parts.length; i++) {
    const part = parts[i];
    if (!part) break;
    if (!hasTime(o)) {
      await release();
      return "partial";
    }
    if (i > scan.noticeParts) await sleep(RADAR_PUBLISH.minIntervalMs);
    const marked = await db.radarScan.updateMany({
      where: { id: scanId, noticeClaimToken: token, noticeSendingAt: null },
      data: { noticeSendingAt: new Date() },
    });
    if (marked.count !== 1) return "not_claimable";
    try {
      await sendRadarSlackMessage(sender, part);
    } catch (error) {
      const failure = failureOf(error instanceof Error ? error : null);
      if (failure.delivery === "not_delivered") await release();
      else
        console.warn(
          `[radar] notice ${scanId} part ${i} outcome unknown (${failure.code})`,
        );
      await recordFailure(failure);
      return "partial";
    }
    await confirmWithRetry(`notice ${scanId} part ${i}`, () =>
      db.radarScan.updateMany({
        where: { id: scanId, noticeClaimToken: token },
        data: { noticeParts: i + 1, noticeSendingAt: null },
      }),
    );
    await recordSlackOutcome({ ok: true });
  }
  await done();
  return "sent";
}

// ---- counters and the test message ----

export async function countUnconfirmedSlack(now: Date): Promise<number> {
  return db.radarSignal.count({
    where: {
      publishSendingAt: {
        not: null,
        lt: new Date(now.getTime() - RADAR_PUBLISH.leaseMinutes * MINUTE_MS),
      },
      publishedAt: null,
    },
  });
}

export async function countWaitingSignals(): Promise<number> {
  return db.radarSignal.count({ where: CANDIDATE });
}

export async function sendSlackTestMessage(a: {
  email: string;
}): Promise<
  { ok: true } | { ok: false; code: string; delivery: SlackDelivery }
> {
  const settings = await getRadarSettings();
  const sender = senderOf(settings);
  if (!sender)
    return { ok: false, code: "no_sender", delivery: "not_delivered" };
  const message = buildTestMessage({
    email: a.email,
    atLabel: formatPtLabel(new Date()),
    dashboardUrl: radarDashboardUrl(),
  });
  try {
    await sendRadarSlackMessage(sender, message);
  } catch (error) {
    const failure = failureOf(error instanceof Error ? error : null);
    await recordFailure(failure);
    return { ok: false, ...failure };
  }
  await recordSlackOutcome({ ok: true });
  return { ok: true };
}

// Exposed for the tick's notice step (terminal scans, unsent, recent).
export function noticeCutoff(now: Date): Date {
  return new Date(now.getTime() - RADAR_TIMING.noticeMaxAgeHours * HOUR_MS);
}
