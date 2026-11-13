import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import { requireSpaceMember } from "~/server/office/spaces/access";
import { shareToSpace } from "~/server/office/spaces/items";
import { shareTaskResultInput } from "./share.schema";

// Shares the latest result of one of the viewer's own scheduled tasks. An
// explicit act each time: task results never flow into a space on their own.
export const shareTaskResult = protectedProcedure
  .input(shareTaskResultInput)
  .mutation(async ({ ctx, input }) => {
    const membership = await requireSpaceMember(
      ctx.session.user.id,
      input.spaceId,
    );
    const job = await db.cronJob.findFirst({
      where: { id: input.jobId, instance: { userId: ctx.session.user.id } },
      select: {
        id: true,
        prompt: true,
        runs: {
          where: { status: "succeeded", resultText: { not: null } },
          orderBy: { startedAt: "desc" },
          take: 1,
          select: { id: true, resultText: true, finishedAt: true },
        },
      },
    });
    const run = job?.runs[0];
    if (!job || !run?.resultText) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "That task has no finished result to share yet.",
      });
    }
    const firstLine = job.prompt.split("\n")[0]?.trim().slice(0, 100);
    const title = firstLine === undefined || firstLine === "" ? "Task result" : firstLine;
    return shareToSpace({
      membership,
      kind: "task_result",
      id: `space_result_${run.id}`,
      botId: `app:cron:${job.id}`,
      bot: { name: title, via: "HydraSpace" },
      title: `${title} (result)`,
      text: `Task: ${job.prompt}\n\nResult:\n${run.resultText}`,
    });
  });
