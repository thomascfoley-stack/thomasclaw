import { env } from "~/env";
import { publishSelfPost } from "~/server/clients/qstash";
import { selfUrl } from "~/server/clients/self-url";

// Starts (or continues) a delegated run in its own invocation, so it
// outlives the run that delegated and gets a full time budget per segment.

export const HANDOFF_RUN_PATH = "/api/agents/handoff/run";

// The route answers as soon as it holds the receiving agent's run slot.
const REQUEST_TIMEOUT_MS = 20_000;

export type HandoffRunRequest = {
  handoffId: string;
  segment: number;
  // The previous segment's claim on the receiving agent's run slot.
  claimedAt?: string;
  // The request it came from had memory turned off; so does the work.
  memoryOff?: boolean;
};

export type HandoffDispatch = "dispatched" | "refused" | "failed";

export async function requestHandoffRun(
  body: HandoffRunRequest,
): Promise<HandoffDispatch> {
  // Through QStash when it is on, so segments don't form one chain of
  // self-invocations. The route takes each segment once, so a repeated
  // delivery is refused.
  if (
    await publishSelfPost({
      path: HANDOFF_RUN_PATH,
      body,
      deduplicationId: `handoff:${body.handoffId}:${body.segment}`,
    })
  ) {
    return "dispatched";
  }
  if (!env.CRON_SECRET) return "failed";
  try {
    const res = await fetch(selfUrl(HANDOFF_RUN_PATH), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.CRON_SECRET}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (res.status === 202) return "dispatched";
    // 200 / 409: the handoff was closed, or this segment already started.
    if (res.status === 200 || res.status === 409) return "refused";
    console.error(
      `[handoff] run request for ${body.handoffId} refused: ${res.status}`,
    );
  } catch (error) {
    console.error(
      `[handoff] run request for ${body.handoffId} failed:`,
      error instanceof Error ? error.message : error,
    );
  }
  return "failed";
}
