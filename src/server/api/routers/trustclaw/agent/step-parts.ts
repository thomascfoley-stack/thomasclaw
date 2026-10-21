import type { StepResult, ToolSet } from "ai";
import { toPlainRecordSafe } from "./context/build-context";
import { stripToolResultEchoes } from "./strip-tool-echoes";

// A run's steps in persisted-message shape (the cockpit's source of truth):
// [tool parts] + [the agent's FULL text]. TEXT CHAT IS SINGLE-AGENT - no
// Agent A narration/condensing. The two-agent split exists only on the voice
// plane (the realtime worker narrates aloud; /api/voice-turn returns this
// same full text for it to speak from).
export function assistantPartsFromSteps(
  steps: ReadonlyArray<StepResult<ToolSet>>,
): Array<Record<string, unknown>> {
  const parts: Array<Record<string, unknown>> = [];
  let text = "";

  for (const step of steps) {
    for (const tc of step.toolCalls) {
      // Match by toolCallId, never by index: toolResults excludes tool-ERROR
      // parts, so with calls [A, B] where A errored, index pairing would
      // persist A with B's output - and that corrupted transcript feeds back
      // into the model on every later turn.
      const tr = step.toolResults.find((r) => r.toolCallId === tc.toolCallId);
      const tcResult = tr ? toPlainRecordSafe(tr.output) : null;

      parts.push({
        type: "dynamic-tool" as const,
        toolCallId: tc.toolCallId,
        toolName: tc.toolName,
        state: tcResult ? "output-available" : "input-available",
        input: toPlainRecordSafe(tc.input),
        output: tcResult ?? {},
      });
    }

    const stepText = stripToolResultEchoes(step.text);
    if (stepText) {
      text += (text ? "\n\n" : "") + stepText;
    }
  }

  if (text.trim()) {
    parts.push({ type: "text" as const, text });
  }
  return parts;
}
