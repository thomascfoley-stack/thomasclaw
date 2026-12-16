import type { Prisma } from "~/generated/prisma/client";
import { STANDUP_JOB_KIND, WEEKLY_REVIEW_JOB_KIND } from "~/server/agents/schedule";
import { SMOKE_BREAK_JOB_KIND } from "~/server/office/smoke-break/job";
import { SPACE_SMOKE_BREAK_JOB_KIND } from "~/server/office/spaces/smoke-break-job";

type SwitchedJob = { kind: string; instanceId: string; spaceId: string | null };

// The standup, the weekly review and the smoke breaks have a switch of their
// own as well as a row in Scheduled tasks. Turning the row on or off, or
// deleting it, moves that switch too: left behind, it would bring back a job
// that was stopped, or stop one that was started.
export async function syncJobSwitch(
  client: Prisma.TransactionClient,
  job: SwitchedJob,
  enabled: boolean,
): Promise<void> {
  if (job.kind === SPACE_SMOKE_BREAK_JOB_KIND) {
    if (!job.spaceId) return;
    await client.officeSpace.update({
      where: { id: job.spaceId },
      data: { smokeBreakEnabled: enabled },
    });
    return;
  }
  const data =
    job.kind === STANDUP_JOB_KIND
      ? { standupEnabled: enabled }
      : job.kind === WEEKLY_REVIEW_JOB_KIND
        ? { agentReviewEnabled: enabled }
        : job.kind === SMOKE_BREAK_JOB_KIND
          ? { smokeBreakEnabled: enabled }
          : null;
  if (!data) return;
  await client.composioClawInstance.update({
    where: { id: job.instanceId },
    data,
  });
}
