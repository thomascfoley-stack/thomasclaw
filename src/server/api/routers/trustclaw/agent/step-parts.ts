import type { StepResult, ToolSet } from "ai";
import { z } from "zod";
import { toPlainRecordSafe } from "./context/build-context";
import { stripToolResultEchoes } from "./strip-tool-echoes";

const toolImagesSchema = z
  .object({
    images: z.array(z.object({ mediaType: z.string(), data: z.string() })),
  })
  .passthrough();

// A tool's images (an MCP screenshot, server/clients/mcp.ts) reach the model
// live but are never persisted: the base64 would ride the Neon row and every
// later turn's context. Each image keeps its media type, so a replay still
// shows one was returned and the model takes a fresh one instead.
export function withoutImageData(
  output: Record<string, unknown>,
): Record<string, unknown> {
  const parsed = toolImagesSchema.safeParse(output);
  if (!parsed.success || parsed.data.images.length === 0) return output;
  return {
    ...output,
    images: parsed.data.images.map(({ mediaType }) => ({
      mediaType,
      omitted: true,
    })),
  };
}

// A tool result as it is persisted on its dynamic-tool part.
export function persistedToolOutput(output: unknown): Record<string, unknown> {
  return withoutImageData(toPlainRecordSafe(output));
}

// Persisted for a call that was still running when its segment was cut.
export const INTERRUPTED_TOOL_ERROR =
  "Interrupted: the run hit its time limit before this call returned. It may or may not have completed - check before repeating a write.";

const TOOL_ERROR_MAX_CHARS = 2_000;

export function toolErrorText(error: unknown): string {
  const text =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : JSON.stringify(error ?? "Tool call failed");
  return (text || "Tool call failed").slice(0, TOOL_ERROR_MAX_CHARS);
}

// A failed or interrupted call is FINISHED, as the UI's "output-error" state.
// Left "input-available" it renders as a tool still running, forever, and the
// model sees an empty result instead of the failure.
export function settleToolError(
  part: Record<string, unknown>,
  errorText: string,
): void {
  part.state = "output-error";
  part.errorText = errorText;
  delete part.output;
}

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
      const tcResult = tr ? persistedToolOutput(tr.output) : null;

      const part: Record<string, unknown> = {
        type: "dynamic-tool" as const,
        toolCallId: tc.toolCallId,
        toolName: tc.toolName,
        state: tcResult ? "output-available" : "input-available",
        input: toPlainRecordSafe(tc.input),
        output: tcResult ?? {},
      };
      if (!tcResult) {
        const failed = step.content.find(
          (c) => c.type === "tool-error" && c.toolCallId === tc.toolCallId,
        );
        settleToolError(
          part,
          failed?.type === "tool-error"
            ? toolErrorText(failed.error)
            : INTERRUPTED_TOOL_ERROR,
        );
      }
      parts.push(part);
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
