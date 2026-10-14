import "server-only";

import { createHash } from "node:crypto";
import type { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import {
  RADAR_QUALITY,
  RADAR_TIMING,
  TRACKED_ROLE_LABELS,
  actionLabel,
} from "./config";
import {
  buildJudgePrompt,
  runJudge,
  worstCaseCallUsd,
  type JudgeItem,
  type JudgeModel,
  type JudgeOutcome,
} from "./quality-judge";
import { getQualityJudgeModel } from "./quality-model";
import { applyQualityRules, type QualityRuleResult } from "./quality-rules";
import { newToken, type Deadline } from "./runs";
import { getRadarSettings } from "./settings";
import {
  ACTIVE_SCAN_STATUSES,
  REACTION_TARGETS,
  REACTION_TYPES,
  trackedRoleSchema,
  type NoiseReason,
  type QualitySource,
} from "./types";

// Signal quality, the DB stage (docs/competitor-radar.md 4.9). Runs on
// ready signals between author resolution and tiering/publishing:
//   - finalizeActivityScan and the CEO-lead dig phase judge new rows
//     (qualityVerdict null) before leads, tiers and the publish stamp;
//   - the tick retries "unjudged" rows that are due (judge unavailable, over
//     budget, out of time, backoff after a failed call) and runs "Re-check
//     signals" (every ready or noise row checked before the request), then
//     refreshes CEO leads, recomputes tiers and makes newly judged signals
//     publishable.
// Rules first (quality-rules.ts). The undecided rows of one post+author are
// judged once by the LLM (quality-judge.ts) with every undecided action on
// the post (across chunks), cached in radar_post_verdict with a fingerprint
// of the comments and CEO actions it saw: a later one gets the post
// re-judged once. A pass claims the cache row before calling, so concurrent
// passes never judge the same post twice, and every call is recorded in the
// spend ledger (radar_judge_call) with its worst case before it starts.
// Writes are guarded to ready or noise rows, so a final exclusion is never
// overwritten, and an unavailable judge never replaces a judge's verdict.

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

export type QualityScope =
  // New rows, plus due "unjudged" ones when a judge model is available.
  | { kind: "pending"; excludeScanIds?: readonly string[] }
  // "Re-check signals": ready or noise rows checked before requestedAt.
  | {
      kind: "recheck";
      requestedAt: Date;
      excludeScanIds?: readonly string[];
    };

export type JudgeStop =
  | "done"
  | "max_calls"
  | "budget"
  | "deadline"
  | "failures"
  | "no_model";

export type QualityPassResult = {
  checked: number;
  signal: number;
  noise: number;
  unjudged: number;
  llmCalls: number;
  cacheHits: number;
  spentUsd: number;
  // Rows whose "counts" status (ready + signal) flipped either way.
  countedChanged: number;
  // Rows that now count and did not before (publish candidates).
  newlyCounted: string[];
  // Work is left that a continuation should pick up now: the pass stopped
  // on its deadline or its call cap.
  remaining: boolean;
  judgeStopped: JudgeStop;
  // Sanitized judge errors this pass ("APICallError 401" → count).
  errors: Record<string, number>;
};

// The caller's deadline minus the usual reserve and the pass reserve
// (in-flight judge calls, then leads, tiers and publishing).
function hasTimeLeft(o: Deadline): boolean {
  return (
    Date.now() <
    o.deadlineAt - RADAR_TIMING.deadlineReserveMs - RADAR_QUALITY.passReserveMs
  );
}

const NOISE_OR_READY: Prisma.RadarSignalWhereInput = {
  OR: [
    { status: "ready" },
    { status: "excluded", excludedReason: { startsWith: "noise_" } },
  ],
};

export function postKeyOf(s: { postId: string | null; postUrl: string }) {
  return s.postId ? `post:${s.postId}` : `url:${s.postUrl}`;
}

function authorKeyOf(s: {
  authorPersonId: string | null;
  companyId: string | null;
}): string | null {
  if (s.authorPersonId) return s.authorPersonId;
  return s.companyId ? `company:${s.companyId}` : null;
}

// Rows the pending scope picks up: never checked, or unjudged and due.
export function pendingQualityWhere(
  now: Date,
  withModel: boolean,
): Prisma.RadarSignalWhereInput {
  return {
    status: "ready",
    ...(withModel
      ? {
          OR: [
            { qualityVerdict: null },
            {
              qualityVerdict: "unjudged",
              OR: [{ qualityRetryAt: null }, { qualityRetryAt: { lte: now } }],
            },
          ],
        }
      : { qualityVerdict: null }),
  };
}

function scopeWhere(
  scope: QualityScope,
  now: Date,
  withModel: boolean,
): Prisma.RadarSignalWhereInput {
  const exclude =
    scope.excludeScanIds && scope.excludeScanIds.length > 0
      ? { firstSeenScanId: { notIn: [...scope.excludeScanIds] } }
      : {};
  if (scope.kind === "recheck") {
    return {
      ...exclude,
      AND: [
        NOISE_OR_READY,
        {
          OR: [
            { qualityCheckedAt: null },
            { qualityCheckedAt: { lt: scope.requestedAt } },
          ],
        },
      ],
    };
  }
  // Each row is visited at most once per pass (keyset paging by id).
  return { ...exclude, ...pendingQualityWhere(now, withModel) };
}

const ROW_SELECT = {
  id: true,
  repId: true,
  competitorId: true,
  kind: true,
  reactionType: true,
  reactionTarget: true,
  repIsCeo: true,
  postId: true,
  postUrl: true,
  postText: true,
  commentText: true,
  authorPersonId: true,
  authorName: true,
  authorHeadline: true,
  companyId: true,
  actedAt: true,
  status: true,
  excludedReason: true,
  qualityVerdict: true,
  qualitySource: true,
} satisfies Prisma.RadarSignalSelect;
type Row = Prisma.RadarSignalGetPayload<{ select: typeof ROW_SELECT }>;

type FinalDecision = {
  kind: "final";
  verdict: "signal" | "noise";
  reason: string;
  strength: number | null;
  source: QualitySource;
  noiseReason: NoiseReason | null;
};
type Decision =
  | FinalDecision
  // The judge could not decide now: retried at retryAt (null = next pass).
  // Never replaces a judge's earlier verdict on the row.
  | { kind: "unjudged"; reason: string; retryAt: Date | null }
  // Not reached in this pass (deadline, call cap, another pass is judging
  // the post): rows keep what they have and the scope picks them up again.
  // resume: a continuation should run now (deadline, call cap).
  | { kind: "deferred"; reason: string; resume: boolean };

function counted(status: string, verdict: string | null): boolean {
  return status === "ready" && verdict === "signal";
}

function fromRule(r: QualityRuleResult): FinalDecision | null {
  if (r.decision === "noise") {
    return {
      kind: "final",
      verdict: "noise",
      reason: r.detail,
      strength: null,
      source: "rule",
      noiseReason: r.reason,
    };
  }
  if (r.decision === "signal") {
    return {
      kind: "final",
      verdict: "signal",
      reason: r.detail,
      strength: r.strength,
      source: "rule",
      noiseReason: null,
    };
  }
  return null;
}

function fromJudge(v: {
  verdict: string;
  reason: string;
  strength: number | null;
}): FinalDecision {
  return v.verdict === "signal"
    ? {
        kind: "final",
        verdict: "signal",
        reason: v.reason,
        strength: v.strength ?? 1,
        source: "llm",
        noiseReason: null,
      }
    : {
        kind: "final",
        verdict: "noise",
        reason: v.reason,
        strength: null,
        source: "llm",
        noiseReason: "noise_llm",
      };
}

// Judge spend in the trailing window (the per-scan cap, see config): every
// call in the ledger, whatever its outcome, including the worst case of
// calls still in flight in any pass.
export async function judgeSpendUsd(now: Date): Promise<number> {
  const agg = await db.radarJudgeCall.aggregate({
    where: {
      createdAt: {
        gt: new Date(now.getTime() - RADAR_QUALITY.costWindowHours * HOUR_MS),
      },
    },
    _sum: { costUsd: true },
  });
  return agg._sum.costUsd ?? 0;
}

// ---- action fingerprints (the cache's "made from") ----

// Comments and CEO actions change what a post means for the judge; one
// more like by a rep does not.
function actionToken(row: Row): string | null {
  if (row.kind !== "comment" && !row.repIsCeo) return null;
  const comment = createHash("sha1")
    .update(row.commentText ?? "")
    .digest("hex")
    .slice(0, 10);
  return `${row.competitorId}:${row.repIsCeo ? "ceo" : "rep"}:${row.kind}:${comment}`;
}

function fingerprint(rows: readonly Row[]): string {
  const tokens = rows.map(actionToken).filter((t): t is string => t !== null);
  return [...new Set(tokens)].sort().join(" ");
}

function covers(stored: string, current: string): boolean {
  if (current === "") return true;
  const have = new Set(stored.split(" ").filter(Boolean));
  return current.split(" ").every((t) => have.has(t));
}

// ---- context ----

type ChunkContext = {
  persons: Map<
    string,
    {
      name: string | null;
      title: string | null;
      headline: string | null;
      companyName: string | null;
      location: string | null;
      pastCompanies: string[];
      companyId: string | null;
    }
  >;
  companies: Map<string, { name: string; universalName: string | null }>;
  competitors: Map<
    string,
    {
      name: string;
      universalName: string;
      linkedinCompanyId: string | null;
      aliases: string[];
    }
  >;
  repRoles: Map<string, string | null>;
};

async function loadContext(rows: readonly Row[]): Promise<ChunkContext> {
  const ids = (pick: (r: Row) => string | null) => [
    ...new Set(rows.map(pick).filter((v): v is string => v !== null)),
  ];
  const [persons, competitors, reps] = await Promise.all([
    db.radarPerson.findMany({
      where: { id: { in: ids((r) => r.authorPersonId) } },
      select: {
        id: true,
        name: true,
        title: true,
        headline: true,
        companyName: true,
        location: true,
        pastCompanies: true,
        companyId: true,
      },
    }),
    db.radarCompetitor.findMany({
      select: {
        id: true,
        name: true,
        linkedinUniversalName: true,
        linkedinCompanyId: true,
        aliases: true,
      },
    }),
    db.radarRep.findMany({
      where: { id: { in: ids((r) => r.repId) } },
      select: { id: true, role: true },
    }),
  ]);
  const companyIds = [
    ...new Set([
      ...ids((r) => r.companyId),
      ...persons.map((p) => p.companyId).filter((v): v is string => !!v),
    ]),
  ];
  const companies = await db.radarCompany.findMany({
    where: { id: { in: companyIds } },
    select: { id: true, name: true, universalName: true },
  });
  return {
    persons: new Map(persons.map((p) => [p.id, p])),
    companies: new Map(companies.map((c) => [c.id, c])),
    competitors: new Map(
      competitors.map((c) => [
        c.id,
        {
          name: c.name,
          universalName: c.linkedinUniversalName,
          linkedinCompanyId: c.linkedinCompanyId,
          aliases: c.aliases,
        },
      ]),
    ),
    repRoles: new Map(reps.map((r) => [r.id, r.role])),
  };
}

function repRoleLabel(row: Row, ctx: ChunkContext): string {
  if (row.repIsCeo) return "CEO";
  const role = trackedRoleSchema.safeParse(ctx.repRoles.get(row.repId));
  return role.success ? TRACKED_ROLE_LABELS[role.data] : "rep";
}

function rowActionLabel(row: Row): string {
  return actionLabel(
    row.kind === "comment" ? "comment" : "reaction",
    REACTION_TYPES.find((t) => t === row.reactionType) ?? null,
    REACTION_TARGETS.find((t) => t === row.reactionTarget) ?? null,
  );
}

function rulesFor(row: Row, ctx: ChunkContext): QualityRuleResult {
  const person = row.authorPersonId
    ? ctx.persons.get(row.authorPersonId)
    : undefined;
  const company = row.companyId ? ctx.companies.get(row.companyId) : undefined;
  const competitor = ctx.competitors.get(row.competitorId) ?? {
    name: "Competitor",
    universalName: "",
    linkedinCompanyId: null,
    aliases: [],
  };
  return applyQualityRules({
    kind: row.kind === "comment" ? "comment" : "reaction",
    commentText: row.commentText,
    postText: row.postText,
    competitor,
    author: {
      title: person?.title ?? null,
      headline: person?.headline ?? row.authorHeadline,
      companyName: company?.name ?? person?.companyName ?? null,
      companyUniversalName: company?.universalName ?? null,
      pastCompanies: person?.pastCompanies ?? [],
    },
  });
}

// Every other ready-or-noise row on the same post by the same author, so
// the judge sees all actions on a post, whichever chunk they fall in.
async function loadSiblings(rows: readonly Row[]): Promise<Row[]> {
  if (rows.length === 0) return [];
  const postIds = [
    ...new Set(rows.map((r) => r.postId).filter((v): v is string => !!v)),
  ];
  const urls = [
    ...new Set(rows.filter((r) => !r.postId).map((r) => r.postUrl)),
  ];
  const personIds = [
    ...new Set(
      rows.map((r) => r.authorPersonId).filter((v): v is string => !!v),
    ),
  ];
  const companyIds = [
    ...new Set(
      rows
        .filter((r) => !r.authorPersonId)
        .map((r) => r.companyId)
        .filter((v): v is string => !!v),
    ),
  ];
  const keys = new Set(
    rows.map((r) => `${postKeyOf(r)}|${authorKeyOf(r) ?? ""}`),
  );
  const found = await db.radarSignal.findMany({
    where: {
      AND: [
        NOISE_OR_READY,
        { id: { notIn: rows.map((r) => r.id) } },
        {
          OR: [
            ...(postIds.length > 0 ? [{ postId: { in: postIds } }] : []),
            ...(urls.length > 0
              ? [{ postId: null, postUrl: { in: urls } }]
              : []),
          ],
        },
        {
          OR: [
            ...(personIds.length > 0
              ? [{ authorPersonId: { in: personIds } }]
              : []),
            ...(companyIds.length > 0
              ? [{ authorPersonId: null, companyId: { in: companyIds } }]
              : []),
          ],
        },
      ],
    },
    orderBy: { id: "asc" },
    select: ROW_SELECT,
  });
  return found.filter((r) =>
    keys.has(`${postKeyOf(r)}|${authorKeyOf(r) ?? ""}`),
  );
}

// ---- one chunk ----

type PassState = {
  now: Date;
  deadline: Deadline;
  scope: QualityScope;
  model: JudgeModel | null;
  pausedUntil: Date | null;
  passToken: string;
  consecutiveFailures: number;
};

type Pending = {
  key: string;
  postKey: string;
  authorKey: string;
  item: JudgeItem;
  fingerprint: string;
  // Rows that take the post's verdict: this chunk's undecided rows and
  // their undecided siblings.
  rows: Row[];
};

type Cached = {
  id: string;
  postKey: string;
  authorPersonId: string;
  verdict: string;
  reason: string;
  strength: number | null;
  actions: string;
  attempts: number;
  lastAttemptAt: Date | null;
  claimToken: string | null;
  claimedAt: Date | null;
};

function backoffMs(attempts: number): number {
  const steps = RADAR_QUALITY.retryBackoffMinutes;
  const i = Math.min(Math.max(attempts, 1), steps.length) - 1;
  return (steps[i] ?? 60) * MINUTE_MS;
}

function giveUpAt(now: Date): Date {
  return new Date(now.getTime() + RADAR_QUALITY.giveUpRetryDays * DAY_MS);
}

function stopDecision(stop: JudgeStop, s: PassState): Decision {
  switch (stop) {
    case "no_model":
      return {
        kind: "unjudged",
        reason: "No judge model configured",
        retryAt: null,
      };
    case "budget":
      return {
        kind: "unjudged",
        reason: "Judge budget reached",
        retryAt: null,
      };
    case "failures":
      return {
        kind: "unjudged",
        reason: "Judge unavailable",
        retryAt: s.pausedUntil,
      };
    case "deadline":
    case "max_calls":
    case "done":
      return {
        kind: "deferred",
        reason: "Waiting for the judge",
        resume: true,
      };
  }
}

// A stop that holds for the rest of the pass: no more calls.
function stickyStop(out: QualityPassResult): boolean {
  return (
    out.judgeStopped === "failures" ||
    out.judgeStopped === "budget" ||
    out.judgeStopped === "max_calls" ||
    out.judgeStopped === "no_model" ||
    out.judgeStopped === "deadline"
  );
}

async function processChunk(
  rows: readonly Row[],
  s: PassState,
  out: QualityPassResult,
): Promise<void> {
  const decisions = new Map<string, Decision>();
  const rowById = new Map<string, Row>(rows.map((r) => [r.id, r]));

  // 1. Rules on the chunk; the undecided rows' siblings join their post.
  let ctx = await loadContext(rows);
  const undecidedRows: Array<{ row: Row; rule: QualityRuleResult }> = [];
  for (const row of rows) {
    const rule = rulesFor(row, ctx);
    const decided = fromRule(rule);
    if (decided) {
      decisions.set(row.id, decided);
      continue;
    }
    if (!authorKeyOf(row)) {
      // Nothing to judge, ever: a final decision instead of a retry loop.
      decisions.set(row.id, {
        kind: "final",
        verdict: "noise",
        reason: "No author to judge",
        strength: null,
        source: "rule",
        noiseReason: "noise_no_author",
      });
      continue;
    }
    undecidedRows.push({ row, rule });
  }
  if (undecidedRows.length === 0) {
    await writeDecisions(decisions, rowById, s, out);
    return;
  }
  const siblings = await loadSiblings(undecidedRows.map((u) => u.row));
  if (siblings.length > 0) {
    ctx = await loadContext([...rows, ...siblings]);
    for (const sib of siblings) rowById.set(sib.id, sib);
  }
  const pending = new Map<string, Pending>();
  const add = (row: Row, rule: QualityRuleResult) => {
    const authorKey = authorKeyOf(row);
    if (!authorKey) return;
    const postKey = postKeyOf(row);
    const key = `${postKey}|${authorKey}`;
    let p = pending.get(key);
    if (!p) {
      const person = row.authorPersonId
        ? ctx.persons.get(row.authorPersonId)
        : undefined;
      const company = row.companyId
        ? ctx.companies.get(row.companyId)
        : undefined;
      p = {
        key,
        postKey,
        authorKey,
        fingerprint: "",
        rows: [],
        item: {
          key,
          author: {
            name: person?.name ?? row.authorName,
            title: person?.title ?? null,
            headline: person?.headline ?? row.authorHeadline,
            companyName: company?.name ?? person?.companyName ?? null,
            location: person?.location ?? null,
          },
          postText: row.postText,
          actions: [],
          hints: rule.decision === "undecided" ? rule.hints : [],
        },
      };
      pending.set(key, p);
    }
    p.rows.push(row);
  };
  for (const u of undecidedRows) add(u.row, u.rule);
  for (const sib of siblings) {
    const key = `${postKeyOf(sib)}|${authorKeyOf(sib) ?? ""}`;
    if (!pending.has(key)) continue;
    const rule = rulesFor(sib, ctx);
    if (rule.decision === "undecided") add(sib, rule);
  }
  for (const p of pending.values()) {
    p.rows.sort(
      (a, b) =>
        a.actedAt.getTime() - b.actedAt.getTime() || (a.id < b.id ? -1 : 1),
    );
    p.item.actions = p.rows.map((row) => ({
      competitorName:
        ctx.competitors.get(row.competitorId)?.name ?? "Competitor",
      repRole: repRoleLabel(row, ctx),
      action: rowActionLabel(row),
      commentText: row.kind === "comment" ? row.commentText : null,
    }));
    p.fingerprint = fingerprint(p.rows);
  }
  const decide = (p: Pending, d: Decision) => {
    // A post's fresh verdict applies to every row of the post; anything
    // else only to this chunk's rows (siblings keep what they have).
    for (const row of p.rows) {
      if (d.kind === "final" || rows.some((r) => r.id === row.id)) {
        decisions.set(row.id, d);
      }
    }
  };

  // 2. The cache.
  const cachedRows: Cached[] = await db.radarPostVerdict.findMany({
    where: {
      postKey: {
        in: [...new Set([...pending.values()].map((p) => p.postKey))],
      },
      authorPersonId: {
        in: [...new Set([...pending.values()].map((p) => p.authorKey))],
      },
    },
    select: {
      id: true,
      postKey: true,
      authorPersonId: true,
      verdict: true,
      reason: true,
      strength: true,
      actions: true,
      attempts: true,
      lastAttemptAt: true,
      claimToken: true,
      claimedAt: true,
    },
  });
  const cache = new Map(
    cachedRows.map((c) => [`${c.postKey}|${c.authorPersonId}`, c]),
  );
  const staleClaim = s.now.getTime() - RADAR_QUALITY.claimStaleMs;
  const toCall: Array<{ p: Pending; cached: Cached | null; attempts: number }> =
    [];
  for (const p of pending.values()) {
    const c = cache.get(p.key) ?? null;
    if (!c) {
      toCall.push({ p, cached: null, attempts: 0 });
      continue;
    }
    const sameActions = covers(c.actions, p.fingerprint);
    if ((c.verdict === "signal" || c.verdict === "noise") && sameActions) {
      out.cacheHits += 1;
      decide(p, fromJudge(c));
      continue;
    }
    if (c.claimToken && c.claimedAt && c.claimedAt.getTime() > staleClaim) {
      decide(p, { kind: "deferred", reason: "Being judged", resume: false });
      continue;
    }
    if (c.verdict === "error" && sameActions) {
      if (c.attempts >= RADAR_QUALITY.maxJudgeAttempts) {
        decide(p, {
          kind: "unjudged",
          reason: "Judge could not decide",
          retryAt: giveUpAt(s.now),
        });
        continue;
      }
      const due = (c.lastAttemptAt?.getTime() ?? 0) + backoffMs(c.attempts);
      if (c.attempts > 0 && due > s.now.getTime()) {
        decide(p, {
          kind: "unjudged",
          reason: "Judge retry scheduled",
          retryAt: new Date(due),
        });
        continue;
      }
      toCall.push({ p, cached: c, attempts: c.attempts });
      continue;
    }
    // No definite verdict yet (stale claim), or new actions since it.
    toCall.push({ p, cached: c, attempts: 0 });
  }

  // 3. The judge, for what the cache could not answer.
  if (toCall.length > 0) {
    await callJudge(toCall, s, out, decide);
  }
  await writeDecisions(decisions, rowById, s, out);
}

async function callJudge(
  toCall: Array<{ p: Pending; cached: Cached | null; attempts: number }>,
  s: PassState,
  out: QualityPassResult,
  decide: (p: Pending, d: Decision) => void,
): Promise<void> {
  const stopAll = (stop: JudgeStop) => {
    for (const t of toCall) decide(t.p, stopDecision(stop, s));
  };
  if (!s.model) {
    out.judgeStopped = "no_model";
    stopAll("no_model");
    return;
  }
  if (s.pausedUntil && s.pausedUntil.getTime() > s.now.getTime()) {
    out.judgeStopped = "failures";
    stopAll("failures");
    return;
  }
  if (stickyStop(out)) {
    stopAll(out.judgeStopped);
    return;
  }
  if (!hasTimeLeft(s.deadline)) {
    out.judgeStopped = "deadline";
    stopAll("deadline");
    return;
  }

  // Select within the call cap and the spend left (the ledger includes the
  // reservations of passes running right now).
  const budgetLeft =
    RADAR_QUALITY.maxCostUsdPerScan - (await judgeSpendUsd(s.now));
  const callsLeft = RADAR_QUALITY.maxCallsPerPass - out.llmCalls;
  const selected: Array<(typeof toCall)[number] & { worst: number }> = [];
  let reserved = 0;
  for (const t of toCall) {
    if (selected.length >= callsLeft) {
      out.judgeStopped = "max_calls";
      decide(t.p, stopDecision("max_calls", s));
      continue;
    }
    const worst = worstCaseCallUsd(buildJudgePrompt(t.p.item));
    if (out.judgeStopped === "budget" || reserved + worst > budgetLeft) {
      out.judgeStopped = "budget";
      decide(t.p, stopDecision("budget", s));
      continue;
    }
    reserved += worst;
    selected.push({ ...t, worst });
  }
  if (selected.length === 0) return;

  // Claim the posts: only this pass calls the judge for them.
  const staleBefore = new Date(s.now.getTime() - RADAR_QUALITY.claimStaleMs);
  const fresh = selected.filter((t) => !t.cached);
  if (fresh.length > 0) {
    await db.radarPostVerdict.createMany({
      data: fresh.map((t) => ({
        postKey: t.p.postKey,
        authorPersonId: t.p.authorKey,
        verdict: "pending",
        claimToken: s.passToken,
        claimedAt: s.now,
      })),
      skipDuplicates: true,
    });
  }
  for (const t of selected) {
    if (!t.cached) continue;
    await db.radarPostVerdict.updateMany({
      where: {
        id: t.cached.id,
        OR: [{ claimToken: null }, { claimedAt: { lt: staleBefore } }],
      },
      data: { claimToken: s.passToken, claimedAt: s.now },
    });
  }
  const mine = await db.radarPostVerdict.findMany({
    where: {
      claimToken: s.passToken,
      postKey: { in: [...new Set(selected.map((t) => t.p.postKey))] },
    },
    select: { id: true, postKey: true, authorPersonId: true },
  });
  const claimedId = new Map(
    mine.map((m) => [`${m.postKey}|${m.authorPersonId}`, m.id]),
  );
  const claimed = selected.filter((t) => {
    if (claimedId.has(t.p.key)) return true;
    decide(t.p, { kind: "deferred", reason: "Being judged", resume: false });
    return false;
  });
  if (claimed.length === 0) return;

  // Reserve the worst case in the ledger before calling.
  const ledger = await db.radarJudgeCall.createManyAndReturn({
    data: claimed.map((t) => ({
      postKey: t.p.postKey,
      authorKey: t.p.authorKey,
      passToken: s.passToken,
      outcome: "reserved",
      costUsd: t.worst,
    })),
    select: { id: true, postKey: true, authorKey: true },
  });
  const ledgerId = new Map(
    ledger.map((l) => [`${l.postKey}|${l.authorKey}`, l.id]),
  );

  const run = await runJudge(
    s.model,
    claimed.map((t) => t.p.item),
    {
      concurrency: RADAR_QUALITY.concurrency,
      maxCalls: claimed.length,
      // Already reserved above; the runner's own cap is the same sum.
      budgetUsd: reserved + 1e-9,
      maxConsecutiveFailures: RADAR_QUALITY.maxConsecutiveFailures,
      consecutiveFailures: s.consecutiveFailures,
      hasTime: () => hasTimeLeft(s.deadline),
    },
  );
  s.consecutiveFailures = run.consecutiveFailures;
  out.llmCalls += run.calls;
  out.spentUsd += run.spentUsd;
  if (run.stoppedBy !== "done") out.judgeStopped = run.stoppedBy;
  if (run.stoppedBy === "failures") {
    s.pausedUntil = new Date(
      s.now.getTime() + RADAR_QUALITY.judgePauseMinutes * MINUTE_MS,
    );
    await getRadarSettings();
    await db.radarSettings.updateMany({
      where: { id: "singleton" },
      data: { qualityJudgePausedUntil: s.pausedUntil },
    });
  }

  // Settle the ledger, the cache rows and the rows' decisions.
  const finishedAt = new Date();
  for (const t of claimed) {
    const outcome: JudgeOutcome | undefined = run.outcomes.get(t.p.key);
    const id = claimedId.get(t.p.key);
    const lid = ledgerId.get(t.p.key);
    if (lid) {
      await db.radarJudgeCall.updateMany({
        where: { id: lid },
        data: outcome
          ? {
              outcome: outcome.ok ? "ok" : outcome.error,
              costUsd: outcome.costUsd,
              finishedAt,
            }
          : { outcome: "skipped", costUsd: 0, finishedAt },
      });
    }
    if (!id) continue;
    if (!outcome) {
      // Not called (deadline or breaker): release the claim.
      if (t.cached) {
        await db.radarPostVerdict.updateMany({
          where: { id, claimToken: s.passToken },
          data: { claimToken: null, claimedAt: null },
        });
      } else {
        await db.radarPostVerdict.deleteMany({
          where: { id, claimToken: s.passToken, verdict: "pending" },
        });
      }
      decide(t.p, stopDecision(run.stoppedBy, s));
      continue;
    }
    if (outcome.ok) {
      const v = outcome.verdict;
      await db.radarPostVerdict.updateMany({
        where: { id, claimToken: s.passToken },
        data: {
          verdict: v.verdict,
          reason: v.reason,
          strength: v.verdict === "signal" ? v.strength : null,
          model: s.model.id,
          actions: t.p.fingerprint,
          attempts: 0,
          lastAttemptAt: finishedAt,
          claimToken: null,
          claimedAt: null,
          inputTokens: { increment: outcome.inputTokens },
          outputTokens: { increment: outcome.outputTokens },
          costUsd: { increment: outcome.costUsd },
          judgedAt: finishedAt,
        },
      });
      decide(t.p, fromJudge(v));
      continue;
    }
    out.errors[outcome.errorClass] = (out.errors[outcome.errorClass] ?? 0) + 1;
    const attempts = t.attempts + 1;
    const gaveUp = attempts >= RADAR_QUALITY.maxJudgeAttempts;
    await db.radarPostVerdict.updateMany({
      where: { id, claimToken: s.passToken },
      data: {
        verdict: "error",
        reason:
          outcome.error === "bad_output"
            ? "Judge answer unreadable"
            : "Judge call failed",
        strength: null,
        model: s.model.id,
        actions: t.p.fingerprint,
        attempts,
        lastAttemptAt: finishedAt,
        claimToken: null,
        claimedAt: null,
        costUsd: { increment: outcome.costUsd },
      },
    });
    decide(
      t.p,
      gaveUp
        ? {
            kind: "unjudged",
            reason: "Judge could not decide",
            retryAt: giveUpAt(s.now),
          }
        : {
            kind: "unjudged",
            reason:
              outcome.error === "bad_output"
                ? "Judge answer unreadable"
                : "Judge call failed",
            retryAt: new Date(finishedAt.getTime() + backoffMs(attempts)),
          },
    );
  }
}

// Writes, grouped by identical data.
async function writeDecisions(
  decisions: ReadonlyMap<string, Decision>,
  rowById: ReadonlyMap<string, Row>,
  s: PassState,
  out: QualityPassResult,
): Promise<void> {
  const groups = new Map<string, { d: Decision; ids: string[] }>();
  for (const [id, d] of decisions) {
    const row = rowById.get(id);
    if (!row) continue;
    const key = JSON.stringify(d);
    const g = groups.get(key) ?? { d, ids: [] };
    g.ids.push(id);
    groups.set(key, g);
    if (d.kind === "deferred") {
      if (row.qualityVerdict === null) out.unjudged += 1;
      // A re-check row keeps its verdict and stays in scope
      // (qualityCheckedAt untouched); a continuation picks it up.
      if (d.resume) out.remaining = true;
      continue;
    }
    out.checked += 1;
    if (d.kind === "final") {
      if (d.verdict === "signal") out.signal += 1;
      else out.noise += 1;
      const before = counted(row.status, row.qualityVerdict);
      const after = d.verdict === "signal";
      if (before !== after) out.countedChanged += 1;
      if (after && !before) out.newlyCounted.push(id);
    } else {
      out.unjudged += 1;
      // Only rows without a judge's verdict become unjudged (see below).
      if (
        counted(row.status, row.qualityVerdict) &&
        row.qualitySource !== "llm"
      ) {
        out.countedChanged += 1;
      }
    }
  }
  const checkedAt = new Date();
  for (const { d, ids } of groups.values()) {
    if (d.kind === "final") {
      await db.radarSignal.updateMany({
        where: { id: { in: ids }, ...NOISE_OR_READY },
        data: {
          status: d.verdict === "noise" ? "excluded" : "ready",
          excludedReason: d.noiseReason,
          qualityVerdict: d.verdict,
          qualityReason: d.reason.slice(0, RADAR_QUALITY.reasonMaxChars),
          qualityStrength: d.strength,
          qualitySource: d.source,
          qualityCheckedAt: checkedAt,
          qualityRetryAt: null,
        },
      });
      continue;
    }
    const unjudgedData = {
      status: "ready",
      excludedReason: null,
      qualityVerdict: "unjudged",
      qualityReason: d.reason.slice(0, RADAR_QUALITY.reasonMaxChars),
      qualityStrength: null,
      qualitySource: null,
    } as const;
    if (d.kind === "deferred") {
      // Never-checked rows become visible as unjudged; nothing else moves.
      await db.radarSignal.updateMany({
        where: { id: { in: ids }, status: "ready", qualityVerdict: null },
        data: {
          ...unjudgedData,
          qualityRetryAt: null,
          ...(s.scope.kind === "pending"
            ? { qualityCheckedAt: checkedAt }
            : {}),
        },
      });
      continue;
    }
    // Unjudged: a judge's earlier verdict on the row (llm) is kept, stale
    // but real, and only marked checked; rule verdicts and unchecked rows
    // become unjudged.
    await db.radarSignal.updateMany({
      where: {
        id: { in: ids },
        AND: [
          NOISE_OR_READY,
          {
            OR: [
              { qualityVerdict: null },
              { qualityVerdict: "unjudged" },
              { qualitySource: { not: "llm" } },
            ],
          },
        ],
      },
      data: {
        ...unjudgedData,
        qualityCheckedAt: checkedAt,
        qualityRetryAt: d.retryAt,
      },
    });
    await db.radarSignal.updateMany({
      where: {
        id: { in: ids },
        qualitySource: "llm",
        qualityVerdict: { in: ["signal", "noise"] },
        ...NOISE_OR_READY,
      },
      data: { qualityCheckedAt: checkedAt },
    });
  }
}

// One quality pass over `scope`, chunked, until it is done or out of time.
export async function runQualityStage(o: {
  now: Date;
  deadline: Deadline;
  scope: QualityScope;
  // Defaults to the house model (null when no key is configured).
  model?: JudgeModel | null;
}): Promise<QualityPassResult> {
  const model = o.model === undefined ? getQualityJudgeModel() : o.model;
  const out: QualityPassResult = {
    checked: 0,
    signal: 0,
    noise: 0,
    unjudged: 0,
    llmCalls: 0,
    cacheHits: 0,
    spentUsd: 0,
    countedChanged: 0,
    newlyCounted: [],
    remaining: false,
    judgeStopped: "done",
    errors: {},
  };
  const settings = model ? await getRadarSettings() : null;
  const state: PassState = {
    now: o.now,
    deadline: o.deadline,
    scope: o.scope,
    model,
    pausedUntil: settings?.qualityJudgePausedUntil ?? null,
    passToken: newToken("jdg_"),
    consecutiveFailures: 0,
  };
  const where = scopeWhere(o.scope, o.now, model !== null);
  // Keyset paging by id: a row whose guarded write did not apply (it was
  // excluded concurrently) is not picked up again in this pass.
  let afterId: string | null = null;
  for (;;) {
    if (!hasTimeLeft(o.deadline)) {
      if (
        (await db.radarSignal.count({
          where: afterId ? { AND: [where, { id: { gt: afterId } }] } : where,
        })) > 0
      ) {
        out.remaining = true;
      }
      break;
    }
    const rows: Row[] = await db.radarSignal.findMany({
      where: afterId ? { AND: [where, { id: { gt: afterId } }] } : where,
      orderBy: { id: "asc" },
      take: RADAR_QUALITY.chunkSize,
      select: ROW_SELECT,
    });
    const last = rows[rows.length - 1];
    if (!last) break;
    afterId = last.id;
    await processChunk(rows, state, out);
  }
  if (out.checked > 0 || out.llmCalls > 0) {
    const errors = Object.entries(out.errors)
      .map(([k, n]) => `${k} x${n}`)
      .join(", ");
    console.warn(
      `[radar] quality ${o.scope.kind}: ${out.checked} checked, ${out.signal} signal, ${out.noise} noise, ${out.unjudged} unjudged, ${out.llmCalls} judge calls (~$${out.spentUsd.toFixed(4)}), ${out.cacheHits} cached, stop: ${out.judgeStopped}${errors ? `, judge errors: ${errors}` : ""}`,
    );
  }
  return out;
}

// Never-posted rows that just started to count become publishable now (a
// late verdict or a re-check), through the publisher's normal rules: only
// rows never made publishable before (the publisher's "skipped:stale" and
// any earlier publishableAt are kept) and only when they became ready
// within the publisher's age-out window (publishMaxAgeHours). Baseline rows
// stay held (Post held signals); rows of a scan that has not finalized yet
// are stamped by its finalize.
export async function stampNewlyCounted(
  ids: readonly string[],
  now: Date,
): Promise<number> {
  if (ids.length === 0) return 0;
  const [active, settings] = await Promise.all([
    db.radarScan.findMany({
      where: { status: { in: [...ACTIVE_SCAN_STATUSES] } },
      select: { id: true },
    }),
    getRadarSettings(),
  ]);
  const res = await db.radarSignal.updateMany({
    where: {
      id: { in: [...ids] },
      status: "ready",
      qualityVerdict: "signal",
      isBaseline: false,
      publishableAt: null,
      publishClaimToken: null,
      publishedAt: null,
      publishSendingAt: null,
      readyAt: {
        gte: new Date(now.getTime() - settings.publishMaxAgeHours * HOUR_MS),
      },
      ...(active.length > 0
        ? { firstSeenScanId: { notIn: active.map((s) => s.id) } }
        : {}),
    },
    data: { publishableAt: now },
  });
  return res.count;
}

export function isQualityRecheckActive(s: {
  qualityRecheckRequestedAt: Date | null;
  qualityRecheckCompletedAt: Date | null;
}): boolean {
  const req = s.qualityRecheckRequestedAt;
  if (!req) return false;
  const done = s.qualityRecheckCompletedAt;
  return !done || done.getTime() < req.getTime();
}
