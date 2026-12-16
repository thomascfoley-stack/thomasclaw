import moment from "moment-timezone";
import { isYearly } from "~/lib/cron-format";
import { protectedProcedure } from "~/server/api/trpc";
import { db } from "~/server/clients/db";
import {
  STANDUP_JOB_KIND,
  WEEKLY_REVIEW_JOB_KIND,
} from "~/server/agents/schedule";
import { SMOKE_BREAK_JOB_KIND } from "~/server/office/smoke-break/job";
import { SPACE_SMOKE_BREAK_JOB_KIND } from "~/server/office/spaces/smoke-break-job";

// An account made from here on starts with all of these off (createInstance),
// so one that is on was turned on by the person. Must not be before the
// release, or the accounts made in between never hear of it: a few days late
// only repeats what someone already knows.
const OFF_BY_DEFAULT_SINCE = moment.utc("2026-12-25").toDate();

// In the order they are listed, named as in Scheduled tasks.
const NAMES: Record<string, string> = {
  [STANDUP_JOB_KIND]: "Morning standup",
  [WEEKLY_REVIEW_JOB_KIND]: "Weekly review",
  [SMOKE_BREAK_JOB_KIND]: "Smoke break",
};

const MAX_TASK_NAME_CHARS = 60;

type AutoRuns = {
  // What runs by itself on an older account, where these started switched on
  // and nothing recorded whether the person wanted them. Names only.
  names: string[];
  // Tasks for one date from before a task could run just once, the next one
  // first. They come back every year.
  yearly: { id: string; name: string }[];
};

// What an older account does that its owner may not know of.
export const getAutoRuns = protectedProcedure.query(
  async ({ ctx }): Promise<AutoRuns> => {
    const instance = await db.composioClawInstance.findUnique({
      where: { userId: ctx.session.user.id },
      select: { id: true, createdAt: true },
    });
    if (!instance || instance.createdAt >= OFF_BY_DEFAULT_SINCE) {
      return { names: [], yearly: [] };
    }

    const jobs = await db.cronJob.findMany({
      where: {
        instanceId: instance.id,
        enabled: true,
        OR: [
          { kind: { in: [...Object.keys(NAMES), SPACE_SMOKE_BREAK_JOB_KIND] } },
          { kind: "agent", createdAt: null },
        ],
      },
      select: {
        id: true,
        kind: true,
        spaceId: true,
        expression: true,
        prompt: true,
      },
      orderBy: { nextRunAt: "asc" },
    });
    const spaceIds = jobs.flatMap((job) => job.spaceId ?? []);
    const spaces = spaceIds.length
      ? await db.officeSpace.findMany({
          where: { id: { in: spaceIds } },
          select: { name: true },
          orderBy: { name: "asc" },
        })
      : [];

    return {
      names: [
        ...Object.keys(NAMES)
          .filter((kind) => jobs.some((job) => job.kind === kind))
          .map((kind) => NAMES[kind] ?? kind),
        ...spaces.map((space) => `Smoke break for the ${space.name} space`),
      ],
      yearly: jobs
        .filter((job) => job.kind === "agent" && isYearly(job.expression))
        .map(({ id, prompt }) => {
          const line = prompt.trim().split("\n", 1)[0] ?? "";
          return {
            id,
            name:
              line.length > MAX_TASK_NAME_CHARS
                ? `${line.slice(0, MAX_TASK_NAME_CHARS).trimEnd()}…`
                : line,
          };
        }),
    };
  },
);
