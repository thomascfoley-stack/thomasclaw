import type { FinishReason, StepResult, ToolLoopAgent, ToolSet } from "ai";
import { db } from "~/server/clients/db";
import { toPrismaJson } from "./context/build-context";
import { parseAgentError } from "./error-parser";
import {
  decideSegmentEnd,
  SEGMENT_HARD_MS,
  type SegmentEnd,
} from "./run-segments";
import { assistantPartsFromSteps } from "./step-parts";
import type { ReconstructedMessage } from "./types";

interface GenerateSegmentParams {
  agent: ToolLoopAgent;
  messages: ReconstructedMessage[];
  assistantMessageId: string;
  canResume: boolean;
  segment: number;
  invocationStartedAt: number;
  // Shared with the caller, which may abort the run itself (Telegram aborts a
  // run a newer message superseded).
  abortController: AbortController;
  onStepFinish?: (step: StepResult<ToolSet>) => Promise<void>;
  // Labels the log line when the run fails.
  logPrefix: string;
}

export interface GeneratedSegment {
  end: SegmentEnd;
  // The final step's text, as generate() reports it.
  text: string;
  inputTokens: number;
  outputTokens: number;
  // The caller aborted the run before it finished.
  stopped: boolean;
  // A provider/tool failure, parsed for the user. Null on success or abort.
  errorMessage: string | null;
}

// One segment of a long run on a surface that doesn't stream (cron,
// Telegram): the generate() twin of the web chat's driveRunSegment. The
// segment stops starting steps at the soft budget (the caller's stopWhen),
// and a step still running at SEGMENT_HARD_MS is aborted so there's time to
// persist and hand off before the 300s platform kill. The caller decides what
// a "continue" means for its surface.
export async function generateSegment(
  p: GenerateSegmentParams,
): Promise<GeneratedSegment> {
  const steps: Array<StepResult<ToolSet>> = [];
  let budgetExpired = false;
  let threw = false;
  let finishReason: FinishReason | null = null;
  let text = "";
  let errorMessage: string | null = null;
  let usage: { inputTokens: number; outputTokens: number } | null = null;

  const hardDeadline = setTimeout(
    () => {
      if (p.abortController.signal.aborted) return;
      budgetExpired = true;
      p.abortController.abort();
    },
    Math.max(0, p.invocationStartedAt + SEGMENT_HARD_MS - Date.now()),
  );
  try {
    const result = await p.agent.generate({
      prompt: p.messages,
      abortSignal: p.abortController.signal,
      onStepFinish: async (step) => {
        steps.push(step);
        await p.onStepFinish?.(step);
      },
    });
    finishReason = result.finishReason;
    text = result.text;
    usage = {
      inputTokens: result.totalUsage.inputTokens ?? 0,
      outputTokens: result.totalUsage.outputTokens ?? 0,
    };
  } catch (error) {
    threw = true;
    if (!p.abortController.signal.aborted) {
      console.error(`${p.logPrefix} failed:`, error);
      errorMessage = parseAgentError(error);
    }
  } finally {
    clearTimeout(hardDeadline);
  }

  const aborted = threw && p.abortController.signal.aborted;
  if (errorMessage !== null) {
    // The run failed before onFinish: say why in its reply row, like the web
    // chat's error bubble, instead of leaving it empty (empty rows are hidden,
    // so the turn looked like it never ran).
    await db.message
      .updateMany({
        where: { id: p.assistantMessageId, content: { equals: [] } },
        data: {
          content: toPrismaJson([
            ...assistantPartsFromSteps(steps),
            { type: "text", text: errorMessage },
          ]),
        },
      })
      .catch(() => undefined);
  } else if (aborted && steps.length > 0) {
    // onFinish never runs on an abort: keep the steps that did complete, so
    // the next segment (and the chat history) sees the work. The empty-row
    // filter makes this a no-op if onFinish already settled the row.
    await db.message
      .updateMany({
        where: { id: p.assistantMessageId, content: { equals: [] } },
        data: { content: toPrismaJson(assistantPartsFromSteps(steps)) },
      })
      .catch(() => undefined);
  }

  return {
    end: decideSegmentEnd({
      userStopped: aborted && !budgetExpired,
      budgetExpired: aborted && budgetExpired,
      hadError: errorMessage !== null,
      finishReason,
      completedSteps: steps.length,
      segment: p.segment,
      canResume: p.canResume,
    }),
    text,
    inputTokens:
      usage?.inputTokens ??
      steps.reduce((sum, step) => sum + (step.usage.inputTokens ?? 0), 0),
    outputTokens:
      usage?.outputTokens ??
      steps.reduce((sum, step) => sum + (step.usage.outputTokens ?? 0), 0),
    stopped: aborted && !budgetExpired,
    errorMessage,
  };
}
