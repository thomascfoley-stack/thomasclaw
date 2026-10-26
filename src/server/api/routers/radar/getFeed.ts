import { radarProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { TRACKED_ROLE_LABELS, actionLabel } from "~/server/radar/config";
import {
  EXCLUDED_REASONS,
  QUALITY_SOURCES,
  QUALITY_VERDICTS,
  REACTION_TARGETS,
  REACTION_TYPES,
  SIGNAL_KINDS,
  TIERS,
  TRACKED_ROLES,
} from "~/server/radar/types";
import { getFeedInput } from "./getFeed.schema";
import {
  clampFeedText,
  feedSignalWhere,
  getAsOf,
  member,
} from "./query-helpers";

function strengthOf(n: number | null): 1 | 2 | 3 | null {
  return n === 1 ? 1 : n === 2 ? 2 : n === 3 ? 3 : null;
}

// The signal feed: likes and comments judged "signal" by default, or the
// unjudged, noise or other excluded rows (input.filter, 4.9), newest action
// first. Cursor = signal id; the
// (actedAt desc, id desc) order makes paging stable. Only sanitised URL
// columns are returned, never raw item data.
export const getFeed = radarProcedure
  .input(getFeedInput)
  .query(async ({ input }) => {
    const asOfResult = await getAsOf();
    if (asOfResult.asOf === null) {
      return { asOf: null, items: [], nextCursor: undefined };
    }
    const asOf = asOfResult.asOf;

    const rows = await db.radarSignal.findMany({
      where: feedSignalWhere({
        ...asOfResult,
        window: input.window,
        icpOnly: input.icpOnly,
        companyId: input.companyId,
        competitorSlug: input.competitorSlug,
        categorySlug: input.categorySlug,
        filter: input.filter,
      }),
      orderBy: [{ actedAt: "desc" }, { id: "desc" }],
      take: input.limit + 1,
      ...(input.cursor ? { cursor: { id: input.cursor } } : {}),
      select: {
        id: true,
        actedAt: true,
        actedAtExact: true,
        kind: true,
        reactionType: true,
        reactionTarget: true,
        actionUrl: true,
        postUrl: true,
        isBaseline: true,
        status: true,
        excludedReason: true,
        qualityVerdict: true,
        qualityReason: true,
        qualityStrength: true,
        qualitySource: true,
        heldReleasedAt: true,
        publishedAt: true,
        postText: true,
        commentText: true,
        authorType: true,
        authorPersonId: true,
        authorName: true,
        authorHeadline: true,
        authorLinkedinUrl: true,
        company: {
          select: { id: true, name: true, tier: true, icpFit: true },
        },
        rep: {
          select: {
            id: true,
            name: true,
            role: true,
            linkedinUrl: true,
            vanityUrl: true,
          },
        },
        competitor: { select: { name: true } },
        author: {
          select: {
            id: true,
            name: true,
            title: true,
            headline: true,
            linkedinUrl: true,
            isIcpBuyer: true,
          },
        },
      },
    });

    let nextCursor: string | undefined;
    if (rows.length > input.limit) {
      // The extra row starts the next page (cursor is inclusive).
      nextCursor = rows.pop()?.id;
    }

    const items = rows.map((r) => {
      const kind = member(SIGNAL_KINDS, r.kind) ?? "reaction";
      const role = member(TRACKED_ROLES, r.rep.role);
      const status: "ready" | "excluded" =
        r.status === "excluded" ? "excluded" : "ready";
      return {
        id: r.id,
        actedAt: r.actedAt,
        actedAtExact: r.actedAtExact,
        kind,
        actionLabel: actionLabel(
          kind,
          member(REACTION_TYPES, r.reactionType),
          member(REACTION_TARGETS, r.reactionTarget),
        ),
        actionUrl: r.actionUrl,
        postUrl: r.postUrl,
        isBaseline: r.isBaseline,
        status,
        excludedReason:
          status === "excluded"
            ? member(EXCLUDED_REASONS, r.excludedReason)
            : null,
        // Signal quality (4.9): null = not checked yet (shown as unjudged).
        quality: {
          verdict: member(QUALITY_VERDICTS, r.qualityVerdict),
          reason: r.qualityReason,
          strength: strengthOf(r.qualityStrength),
          source: member(QUALITY_SOURCES, r.qualitySource),
        },
        held: r.isBaseline && !r.heldReleasedAt && !r.publishedAt,
        posted: r.publishedAt !== null,
        company: r.company
          ? {
              id: r.company.id,
              name: r.company.name,
              tier: member(TIERS, r.company.tier),
              icpFit: r.company.icpFit,
            }
          : null,
        rep: {
          id: r.rep.id,
          name: r.rep.name,
          roleLabel: role ? TRACKED_ROLE_LABELS[role] : null,
          competitorName: r.competitor.name,
          linkedinUrl: r.rep.vanityUrl ?? r.rep.linkedinUrl,
        },
        person: {
          id: r.authorPersonId,
          name: r.author?.name ?? r.authorName,
          title: r.author?.title ?? r.author?.headline ?? r.authorHeadline,
          linkedinUrl: r.authorLinkedinUrl ?? r.author?.linkedinUrl ?? null,
          isIcpBuyer: r.author?.isIcpBuyer ?? false,
          isCompanyPage: r.authorType === "company",
        },
        text: clampFeedText(r.commentText ?? r.postText),
      };
    });

    return { asOf, items, nextCursor };
  });
