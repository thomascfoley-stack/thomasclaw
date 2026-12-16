import { db } from "~/server/clients/db";
import { cancelScheduledFire } from "~/server/clients/qstash";
import { SMOKE_BREAK_JOB_KIND } from "~/server/office/smoke-break/job";
import { SPACE_SMOKE_BREAK_JOB_KIND } from "~/server/office/spaces/smoke-break-job";

type SwitchedJob = {
  id: string;
  kind: string;
  instanceId: string;
  spaceId: string | null;
};

// Whether Nightly is off in the office for this smoke break. Every other kind
// of job is shown as on or off by the job itself, which the schedulers already
// check, so no screen can say off while it runs.
async function isSwitchedOff(job: SwitchedJob): Promise<boolean> {
  const select = { smokeBreakEnabled: true } as const;
  if (job.kind === SMOKE_BREAK_JOB_KIND) {
    const where = { id: job.instanceId };
    const owner = await db.composioClawInstance.findUnique({ where, select });
    return owner?.smokeBreakEnabled === false;
  }
  if (job.kind === SPACE_SMOKE_BREAK_JOB_KIND && job.spaceId) {
    const where = { id: job.spaceId };
    const space = await db.officeSpace.findUnique({ where, select });
    return space?.smokeBreakEnabled === false;
  }
  return false;
}

// A smoke break spends its owner's AI key, so a job left on while Nightly is
// off is turned off here instead of running. "Free time now" used to leave
// such jobs behind. Returns whether it stopped the job.
export async function stopIfSwitchedOff(
  job: SwitchedJob,
  invocationId: string,
): Promise<boolean> {
  if (!(await isSwitchedOff(job))) return false;
  await db.cronJob.updateMany({
    where: { id: job.id, lockedBy: invocationId },
    data: { enabled: false, nextRunAt: null, lockedAt: null, lockedBy: null },
  });
  await cancelScheduledFire(job.id).catch(() => undefined);
  return true;
}
