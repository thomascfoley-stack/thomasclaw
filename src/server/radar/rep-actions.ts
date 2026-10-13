import "server-only";

import { Prisma } from "~/generated/prisma/client";
import { db } from "~/server/clients/db";
import { RADAR_COMPETITORS, REP_STATUS_LABELS } from "./config";
import { observeTitle, type PlannedRepEvent } from "./lifecycle";
import {
  normalizeProfileUrl,
  profileSlugFromUrl,
  safeLinkedinUrl,
} from "./linkedin";
import { rebaselineReps, repFence, writeRepEvents } from "./roster";
import { syncCompetitors } from "./scan";
import { REP_STATUSES, type RepStatus } from "./types";

// Manual rep overrides from the Reps view (docs/competitor-radar.md 3.12):
// Remove (excluded, never auto-reactivated), Restore, Add by LinkedIn URL
// (active + pinned). Every change writes a RadarRepEvent with
// source "manual" and the actor's email, in the same transaction.

export type ManualRepAction =
  | { kind: "exclude"; repId: string; reason: string | null }
  | { kind: "restore"; repId: string }
  | {
      kind: "add";
      linkedinUrl: string;
      competitorSlug: string;
      name: string | null;
      title: string | null;
    };

export type ManualRepResult =
  | { ok: true; repId: string; status: RepStatus }
  | {
      ok: false;
      code: "NOT_FOUND" | "CONFLICT" | "BAD_REQUEST";
      message: string;
    };

const RESTORABLE: readonly RepStatus[] = [
  "excluded",
  "out_of_scope",
  "departed",
];
const REASON_MAX = 200;
const NAME_MAX = 120;
const TITLE_MAX = 200;
const TX_TIMEOUT_MS = 15_000;

const REP_SELECT = {
  id: true,
  competitorId: true,
  status: true,
  role: true,
  isCeo: true,
  pinned: true,
} satisfies Prisma.RadarRepSelect;

type ActionRep = Prisma.RadarRepGetPayload<{ select: typeof REP_SELECT }>;

function statusOf(value: string): RepStatus {
  return REP_STATUSES.find((s) => s === value) ?? "active";
}

function cleanText(s: string | null | undefined, max: number): string | null {
  const t = s?.trim();
  return t ? t.slice(0, max) : null;
}

function isUniqueViolation(error: Error): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

const CHANGED: ManualRepResult = {
  ok: false,
  code: "CONFLICT",
  message: "This rep was changed by someone else. Refresh and try again.",
};

// Accepts only https://(www.)linkedin.com/in/<safe slug> profile URLs and
// returns the canonical https://www.linkedin.com/in/<slug> form.
export function parseRepProfileUrl(raw: string): string | null {
  const safe = safeLinkedinUrl(raw.trim());
  if (!safe || !profileSlugFromUrl(safe)) return null;
  return normalizeProfileUrl(safe);
}

// URN-style slugs (ACwAA…/ACoAA…) are member ids, not vanity names.
function isVanitySlug(slug: string): boolean {
  return !/^AC[ow]AA/.test(slug);
}

async function transition(
  rep: ActionRep,
  data: Prisma.RadarRepUncheckedUpdateManyInput,
  events: readonly PlannedRepEvent[],
  actorEmail: string,
): Promise<boolean> {
  const now = new Date();
  return db.$transaction(
    async (tx) => {
      const res = await tx.radarRep.updateMany({
        where: repFence(rep),
        data: { ...data, statusChangedAt: now },
      });
      if (res.count !== 1) return false;
      // Monitored again (restore): the next run is a baseline, so the backlog
      // from while the rep was not monitored is never posted one by one.
      if (data.status === "active") await rebaselineReps(tx, [rep.id]);
      await writeRepEvents(tx, rep, events, {
        source: "manual",
        actorEmail,
        scanId: null,
        at: now,
      });
      return true;
    },
    { timeout: TX_TIMEOUT_MS },
  );
}

async function excludeRep(
  repId: string,
  reason: string | null,
  actorEmail: string,
): Promise<ManualRepResult> {
  const rep = await db.radarRep.findUnique({
    where: { id: repId },
    select: REP_SELECT,
  });
  if (!rep) return { ok: false, code: "NOT_FOUND", message: "Rep not found." };
  const from = statusOf(rep.status);
  if (from === "excluded") return { ok: true, repId, status: "excluded" };
  const ok = await transition(
    rep,
    { status: "excluded" },
    [
      {
        type: "excluded",
        fromValue: from,
        toValue: cleanText(reason, REASON_MAX),
      },
    ],
    actorEmail,
  );
  return ok ? { ok: true, repId, status: "excluded" } : CHANGED;
}

async function restoreRep(
  rep: ActionRep,
  actorEmail: string,
  o: { pin: boolean },
): Promise<ManualRepResult> {
  const from = statusOf(rep.status);
  if (from === "active") return { ok: true, repId: rep.id, status: "active" };
  if (!RESTORABLE.includes(from)) {
    return {
      ok: false,
      code: "BAD_REQUEST",
      message: "This rep cannot be restored.",
    };
  }
  const data: Prisma.RadarRepUncheckedUpdateManyInput = {
    status: "active",
    departedAt: null,
    departedToCompany: null,
    recheckRequestedAt: null,
    recheckMisses: 0,
  };
  // Restoring an out-of-scope rep pins it, or the next roster refresh would
  // remove it again. A restored departed rep is still re-checked weekly.
  if (o.pin || from === "out_of_scope") data.pinned = true;
  const ok = await transition(
    rep,
    data,
    [{ type: "restored", fromValue: from, toValue: "active" }],
    actorEmail,
  );
  return ok ? { ok: true, repId: rep.id, status: "active" } : CHANGED;
}

async function findCompetitorId(slug: string): Promise<string | null> {
  if (!RADAR_COMPETITORS.some((c) => c.slug === slug)) return null;
  const found = await db.radarCompetitor.findUnique({
    where: { slug },
    select: { id: true },
  });
  if (found) return found.id;
  // Fresh database: the config sync normally runs at the start of a scan.
  await syncCompetitors();
  const synced = await db.radarCompetitor.findUnique({
    where: { slug },
    select: { id: true },
  });
  return synced?.id ?? null;
}

async function addRep(
  a: Extract<ManualRepAction, { kind: "add" }>,
  actorEmail: string,
): Promise<ManualRepResult> {
  const url = parseRepProfileUrl(a.linkedinUrl);
  const slug = profileSlugFromUrl(url);
  if (!url || !slug) {
    return {
      ok: false,
      code: "BAD_REQUEST",
      message:
        "Use a LinkedIn profile URL like https://www.linkedin.com/in/<name>.",
    };
  }

  const existing = await db.radarRep.findFirst({
    where: { OR: [{ linkedinUrl: url }, { vanityUrl: url }] },
    select: REP_SELECT,
  });
  if (existing) {
    const status = statusOf(existing.status);
    if (status === "excluded")
      return restoreRep(existing, actorEmail, { pin: true });
    return {
      ok: false,
      code: "CONFLICT",
      message: `This rep is already tracked (${REP_STATUS_LABELS[status]}).`,
    };
  }

  const competitorId = await findCompetitorId(a.competitorSlug);
  if (!competitorId) {
    return { ok: false, code: "BAD_REQUEST", message: "Unknown competitor." };
  }

  const title = cleanText(a.title, TITLE_MAX);
  const observed = observeTitle(title);
  const now = new Date();
  try {
    const repId = await db.$transaction(
      async (tx) => {
        const rep = await tx.radarRep.create({
          data: {
            competitorId,
            linkedinUrl: url,
            vanityUrl: isVanitySlug(slug) ? url : null,
            name: cleanText(a.name, NAME_MAX) ?? slug,
            title,
            role: observed.role,
            isCeo: observed.isCeo,
            status: "active",
            statusChangedAt: now,
            pinned: true,
            addedByEmail: actorEmail,
            firstSeenAt: now,
          },
          select: { id: true, competitorId: true },
        });
        await writeRepEvents(
          tx,
          rep,
          [{ type: "joined", fromValue: null, toValue: observed.role }],
          { source: "manual", actorEmail, scanId: null, at: now },
        );
        return rep.id;
      },
      { timeout: TX_TIMEOUT_MS },
    );
    return { ok: true, repId, status: "active" };
  } catch (error) {
    if (error instanceof Error && isUniqueViolation(error)) {
      return {
        ok: false,
        code: "CONFLICT",
        message: "This rep is already tracked.",
      };
    }
    throw error;
  }
}

export async function applyManualRepAction(
  a: ManualRepAction,
  actorEmail: string,
): Promise<ManualRepResult> {
  switch (a.kind) {
    case "exclude":
      return excludeRep(a.repId, a.reason, actorEmail);
    case "restore": {
      const rep = await db.radarRep.findUnique({
        where: { id: a.repId },
        select: REP_SELECT,
      });
      if (!rep)
        return { ok: false, code: "NOT_FOUND", message: "Rep not found." };
      return restoreRep(rep, actorEmail, { pin: false });
    }
    case "add":
      return addRep(a, actorEmail);
  }
}
