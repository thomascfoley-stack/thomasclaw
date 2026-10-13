import { radarProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { TRACKED_ROLE_LABELS, actionLabel } from "~/server/radar/config";
import {
  EXCLUDED_REASONS,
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

// The signal feed: every like and comment on a technical author's post (plus
// excluded rows when asked), newest action first. Cursor = signal id; the
// (actedAt desc, id desc) order makes paging stable. Only sanitised URL
// columns are returned, never raw item data.
export const getFeed = radarProcedure
  .input(getFeedInput)
  .query(async ({ input }) => {
    const { asOf } = await getAsOf();
    if (!asOf) {
      return { asOf: null, items: [], nextCursor: undefined };
    }

    const rows = await db.radarSignal.findMany({
      where: feedSignalWhere({
        asOf,
        window: input.window,
        icpOnly: input.icpOnly,
        companyId: input.companyId,
        competitorSlug: input.competitorSlug,
        includeExcluded: input.includeExcluded,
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
