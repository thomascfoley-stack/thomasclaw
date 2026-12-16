import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { requireSpaceMember } from "~/server/office/spaces/access";
import { firstName } from "~/server/office/spaces/log";
import { smokeBreakRow } from "~/server/office/smoke-break/rows";
import { SPACE_SMOKE_BREAK_JOB_KIND } from "~/server/office/spaces/smoke-break-job";
import { claudeKeySourceFor } from "~/server/api/routers/trustclaw/agent/resolve-model";
import { spaceIdInput } from "./space-id.schema";

const RECENT = 7;

// The space's last week of smoke breaks, the latest with its transcript.
export const getSmokeBreaks = protectedProcedure
  .input(spaceIdInput)
  .query(async ({ ctx, input }) => {
    const membership = await requireSpaceMember(
      ctx.session.user.id,
      input.spaceId,
    );
    const [rows, job, owner] = await Promise.all([
      db.officeSmokeBreak.findMany({
        where: { spaceId: input.spaceId },
        orderBy: { startedAt: "desc" },
        take: RECENT,
      }),
      db.cronJob.findFirst({
        where: { spaceId: input.spaceId, kind: SPACE_SMOKE_BREAK_JOB_KIND },
        select: { enabled: true, nextRunAt: true },
      }),
      db.composioClawInstance.findUnique({
        where: { userId: membership.space.ownerUserId },
        select: {
          anthropicApiKey: true,
          user: {
            select: {
              name: true,
              timezone: true,
              email: true,
              emailVerified: true,
            },
          },
        },
      }),
    ]);
    return {
      enabled: membership.space.smokeBreakEnabled,
      email: membership.emailIdeas,
      emailTo: ctx.session.user.email,
      timezone: owner?.user.timezone ?? "UTC",
      nextRunAt: job?.enabled ? (job.nextRunAt?.toISOString() ?? null) : null,
      // The space's smoke break runs on the owner's instance and keys.
      hasClaude: !!claudeKeySourceFor(owner?.user, !!owner?.anthropicApiKey),
      breaks: rows.map((row, index) => {
        const night = smokeBreakRow(row, index === 0);
        // Every member's address; the card only says how many it went to.
        const shown = { ...night, emailTo: null };
        if (membership.role === "owner") return shown;
        // Why it failed is about the owner's keys and bills.
        return {
          ...shown,
          error:
            night.error && `only ${firstName(owner?.user.name)} can see why.`,
          quiet: Object.fromEntries(
            Object.keys(night.quiet).map((id) => [id, "no answer"]),
          ),
        };
      }),
    };
  });
