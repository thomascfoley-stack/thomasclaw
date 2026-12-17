import "server-only";
import { stepCountIs } from "ai";
import { db } from "~/server/clients/db";
import { prepareAgentRun } from "~/server/api/routers/trustclaw/agent/setup";
import { wrapAgentMessage } from "~/server/api/routers/trustclaw/agent/agent-directory";
import {
  markRunEnded,
  tryClaimRun,
} from "~/server/api/routers/trustclaw/agent/run-registry";
import { tokenCapReached } from "../bounded";
import { STANDUP_ROOM_TITLE } from "./room";

// One agent's part of the standup: a run in its own thread, with its own
// prompt, personality and memory, held read-only exactly like an ask_agent
// consult (every write tool held, no asking onward). It loads only the
// thread since the last standup, stops after a few steps or its token cap,
// and the exchange is hidden in the thread: the room carries the result.

const MAX_STEPS = 4;
export const STANDUP_TOKEN_CAP = 40_000;
const TIMEOUT_MS = 75_000;

export type StandupAnswer =
  | { kind: "answered"; text: string; inputTokens: number; outputTokens: number }
  | { kind: "busy" }
  | { kind: "timeout" };

export async function askForStandup(params: {
  instanceId: string;
  agent: { id: string; title: string; agentInstructions: string | null };
  prompt: string;
  since: Date;
  onSpaceRead: () => void;
}): Promise<StandupAnswer> {
  const claim = await tryClaimRun(params.agent.id);
  if (!claim) return { kind: "busy" };
  const timer = setTimeout(() => claim.controller.abort(), TIMEOUT_MS);
  let assistantMessageId: string | null = null;
  let closeMcp: () => Promise<void> = () => Promise.resolve();
  try {
    const prepared = await prepareAgentRun({
      instanceId: params.instanceId,
      conversationId: params.agent.id,
      source: "cron",
      userMessage: wrapAgentMessage(STANDUP_ROOM_TITLE, params.prompt),
      userMessageType: "hidden",
      consult: { from: STANDUP_ROOM_TITLE },
      historySince: params.since,
      onSpaceRead: params.onSpaceRead,
      recallQuery: `${params.agent.title}: my work and plans. ${params.agent.agentInstructions ?? ""}`.slice(
        0,
        1000,
      ),
      stopWhen: [stepCountIs(MAX_STEPS), tokenCapReached(STANDUP_TOKEN_CAP)],
    });
    const { agent, messages } = prepared.result;
    assistantMessageId = prepared.result.assistantMessageId;
    closeMcp = prepared.result.closeMcp;
    const result = await agent.generate({
      prompt: messages,
      abortSignal: claim.controller.signal,
    });
    return {
      kind: "answered",
      text: result.text,
      inputTokens: result.totalUsage.inputTokens ?? 0,
      outputTokens: result.totalUsage.outputTokens ?? 0,
    };
  } catch (error) {
    if (claim.controller.signal.aborted) return { kind: "timeout" };
    throw error;
  } finally {
    clearTimeout(timer);
    await closeMcp().catch(() => undefined);
    if (assistantMessageId) {
      await db.message
        .updateMany({
          where: { id: assistantMessageId },
          data: { messageType: "hidden" },
        })
        .catch(() => undefined);
    }
    await markRunEnded(params.agent.id, claim.claimedAt);
  }
}
