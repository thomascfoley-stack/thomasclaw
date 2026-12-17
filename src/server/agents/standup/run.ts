import "server-only";
import moment from "moment-timezone";
import { db } from "~/server/clients/db";
import { runPool } from "../bounded";
import {
  localDayLabel,
  safeTimezone,
  standupSince,
  STANDUP_JOB_KIND,
} from "../schedule";
import { raiseAgentFlag } from "~/server/api/routers/trustclaw/agent/agent-flags";
import { resolveAgentModel } from "~/server/api/routers/trustclaw/agent/resolve-model";
import { READ_SPACE } from "~/server/api/routers/trustclaw/agent/space-read-since";
import { listTeamAgents, mirrorTeamRecord, ownerFirstName } from "../team";
import { askForStandup } from "./ask";
import {
  buildStandupPrompt,
  needsStandupCall,
  parseStandupReply,
  renderStandupPost,
  standupFlags,
  type StandupSection,
} from "./prompt";
import { syncStandupRoom } from "./room";

// The morning standup, start to finish: bring the Standup room's members in
// step, ask every agent for its update (read-only, a few at a time), post
// one message in the room and raise what they need as flags.

export const MAX_STANDUP_AGENTS = 12;
const CONCURRENCY = 3;
// Room left after the last agent starts to post and flag.
const POST_RESERVE_MS = 80_000;

export type TeamJobResult = {
  summary: string;
  inputTokens: number;
  outputTokens: number;
};

export async function runStandup(params: {
  instanceId: string;
  deadlineAt: number;
  now?: Date;
}): Promise<TeamJobResult> {
  const now = params.now ?? new Date();
  const instance = await db.composioClawInstance.findUnique({
    where: { id: params.instanceId },
    select: {
      anthropicModel: true,
      user: { select: { name: true, timezone: true } },
    },
  });
  if (!instance) throw new Error("Instance not found");
  const timezone = safeTimezone(instance.user.timezone);
  const ownerName = ownerFirstName(instance.user.name);
  const dayLabel = localDayLabel(now, timezone);

  const team = await listTeamAgents(params.instanceId);
  if (team.length === 0) {
    return { summary: "No agents yet, so no standup.", inputTokens: 0, outputTokens: 0 };
  }
  // Without a key no agent can answer. This throws what to add and where, which
  // the team sheet shows, instead of a post in which nobody reported.
  await resolveAgentModel(params.instanceId, instance.anthropicModel);
  const room = await syncStandupRoom(params.instanceId, { create: true });
  if (!room) throw new Error("The Standup room couldn't be made.");

  const previous = await db.cronRun.findFirst({
    where: {
      instanceId: params.instanceId,
      status: "succeeded",
      job: { kind: STANDUP_JOB_KIND },
    },
    orderBy: { startedAt: "desc" },
    select: { startedAt: true },
  });
  const since = standupSince(previous?.startedAt ?? null, now, timezone);
  const sinceLabel = moment.tz(since, timezone).format("ddd h:mm A");

  const agents = team.slice(0, MAX_STANDUP_AGENTS);
  const ids = agents.map((agent) => agent.id);
  const [jobs, openFlags] = await Promise.all([
    db.cronJob.findMany({
      where: { instanceId: params.instanceId, conversationId: { in: ids } },
      select: { id: true, conversationId: true, enabled: true },
    }),
    db.agentFlag.findMany({
      where: { conversationId: { in: ids }, resolvedAt: null },
      select: { conversationId: true, title: true },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  const runs = jobs.length
    ? await db.cronRun.findMany({
        where: { jobId: { in: jobs.map((job) => job.id) }, startedAt: { gte: since } },
        select: { jobId: true, status: true },
      })
    : [];
  const jobOwner = new Map(jobs.map((job) => [job.id, job.conversationId]));

  const facts = (agentId: string) => {
    const mine = runs.filter((run) => jobOwner.get(run.jobId) === agentId);
    return {
      runs: mine.length,
      failed: mine.filter((run) => run.status === "failed").length,
      openFlags: openFlags
        .filter((flag) => flag.conversationId === agentId)
        .map((flag) => flag.title),
      enabledJobs: jobs.filter(
        (job) => job.conversationId === agentId && job.enabled,
      ).length,
    };
  };

  const asked = agents.filter((agent) => {
    const f = facts(agent.id);
    return needsStandupCall(
      {
        lastActivityAt: agent.lastMessageAt,
        enabledJobs: f.enabledJobs,
        openFlags: f.openFlags.length,
      },
      now,
    );
  });
  // An agent that finds the post later has this from a space as well.
  const space = { read: false };
  const answers = await runPool(
    asked,
    CONCURRENCY,
    (agent) =>
      askForStandup({
        instanceId: params.instanceId,
        agent,
        since,
        onSpaceRead: () => {
          space.read = true;
        },
        prompt: buildStandupPrompt({
          name: agent.title,
          role: agent.agentRole,
          ownerName,
          dayLabel,
          sinceLabel,
          facts: facts(agent.id),
        }),
      }),
    params.deadlineAt - POST_RESERVE_MS,
  );
  const answerOf = new Map(asked.map((agent, index) => [agent.id, answers[index]]));

  let inputTokens = 0;
  let outputTokens = 0;
  let flagsRaised = 0;
  const sections: StandupSection[] = [];
  for (const agent of team) {
    const who = { name: agent.title, role: agent.agentRole };
    if (!ids.includes(agent.id)) {
      sections.push({ ...who, kind: "skipped", reason: "too many agents for one standup" });
      continue;
    }
    const answer = answerOf.get(agent.id);
    if (!asked.includes(agent)) {
      sections.push({ ...who, kind: "nothing" });
    } else if (!answer || answer === "skipped") {
      sections.push({ ...who, kind: "skipped", reason: "ran out of time" });
    } else if (!answer.ok) {
      sections.push({ ...who, kind: "skipped", reason: shortError(answer.error) });
    } else if (answer.value.kind === "busy") {
      sections.push({ ...who, kind: "skipped", reason: "busy with another run" });
    } else if (answer.value.kind === "timeout") {
      sections.push({ ...who, kind: "skipped", reason: "it took too long" });
    } else if (!answer.value.text.trim()) {
      // Cut off by its step or token cap before it wrote anything.
      inputTokens += answer.value.inputTokens;
      outputTokens += answer.value.outputTokens;
      sections.push({ ...who, kind: "skipped", reason: "it ran out of budget before answering" });
    } else {
      inputTokens += answer.value.inputTokens;
      outputTokens += answer.value.outputTokens;
      const report = parseStandupReply(answer.value.text);
      if (report.kind === "nothing") {
        sections.push({ ...who, kind: "nothing" });
        continue;
      }
      sections.push({ ...who, ...report });
      for (const flag of standupFlags(report.needs, dayLabel)) {
        const raised = await raiseAgentFlag({
          instanceId: params.instanceId,
          conversationId: agent.id,
          title: flag.title,
          detail: flag.detail,
        }).catch(() => null);
        if (raised && !raised.alreadyOpen) flagsRaised++;
      }
    }
  }

  const text = renderStandupPost(dayLabel, sections);
  await db.message.create({
    data: {
      instanceId: params.instanceId,
      conversationId: room.id,
      role: "assistant",
      content: [{ type: "text", text, ...(space.read && READ_SPACE) }],
      source: "cron",
    },
  });
  await db.conversation.update({
    where: { id: room.id },
    data: { lastMessageAt: new Date() },
  });
  const dayKey = moment.tz(now, timezone).format("YYYY-MM-DD");
  if (!space.read) {
    mirrorTeamRecord(params.instanceId, {
      id: `standup_${room.id}_${dayKey}`,
      type: "agent_standup",
      title: `Standup ${dayKey}`,
      text,
      metadata: { entity: "agent_standup", day: dayKey },
    });
  }

  const count = (kind: StandupSection["kind"]) =>
    sections.filter((s) => s.kind === kind).length;
  return {
    summary: `Standup ${dayKey}: ${count("report")} reported, ${count("nothing")} had nothing, ${count("skipped")} didn't report, ${flagsRaised} new ${flagsRaised === 1 ? "flag" : "flags"}.`,
    inputTokens,
    outputTokens,
  };
}

function shortError(message: string): string {
  const line = message.split("\n")[0]?.trim() ?? "";
  return line.length > 120 ? `${line.slice(0, 119)}…` : line || "it failed";
}
