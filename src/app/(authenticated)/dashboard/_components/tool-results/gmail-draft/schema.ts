import { getToolName, type DynamicToolUIPart, type ToolUIPart } from "ai";
import { z } from "zod";

// Draft ids the agent created with GMAIL_CREATE_EMAIL_DRAFT in one tool
// call, read from its persisted output: either the tool called directly, or
// one entry of a Tool Router multi-execute batch (both result shapes the
// multi-exec renderer knows). Lenient by design: anything unrecognised
// yields no id, so no Send button.
const CREATE_DRAFT_SLUG = "GMAIL_CREATE_EMAIL_DRAFT";
const draftId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);

const draftData = z
  .object({
    id: z.string().optional(),
    draft_id: z.string().optional(),
    response_data: z
      .object({ id: z.string().optional() })
      .passthrough()
      .optional(),
  })
  .passthrough();

const toolResponse = z
  .object({
    successful: z.boolean().optional(),
    data: draftData.optional(),
  })
  .passthrough();
type ToolResponse = z.infer<typeof toolResponse>;

const batchInput = z
  .object({
    tools: z.array(
      z.object({ tool_slug: z.string().optional() }).passthrough(),
    ),
  })
  .passthrough();

const batchItem = z
  .object({
    tool_slug: z.string().optional(),
    response: toolResponse.optional(),
  })
  .passthrough();

const batchOutput = z.union([
  z
    .object({
      data: z.object({ results: z.array(batchItem) }).passthrough(),
    })
    .passthrough()
    .transform((output) => output.data.results),
  z
    .object({ response_data: z.array(toolResponse) })
    .passthrough()
    .transform((output) =>
      output.response_data.map((response) => ({
        tool_slug: undefined,
        response,
      })),
    ),
]);

function draftIdOf(response: ToolResponse | undefined): string | null {
  if (!response || response.successful === false) return null;
  const data = response.data;
  const candidate =
    data?.response_data?.id ?? data?.id ?? data?.draft_id ?? null;
  return draftId.safeParse(candidate).success ? candidate : null;
}

export function getCreatedDraftIds(
  toolCall: DynamicToolUIPart | ToolUIPart,
): string[] {
  if (toolCall.state !== "output-available") return [];
  const name = getToolName(toolCall).toUpperCase();

  if (name === CREATE_DRAFT_SLUG) {
    const parsed = toolResponse.safeParse(toolCall.output);
    const id = parsed.success ? draftIdOf(parsed.data) : null;
    return id ? [id] : [];
  }
  if (!name.endsWith("MULTI_EXECUTE_TOOL")) return [];

  const input = batchInput.safeParse(toolCall.input);
  const output = batchOutput.safeParse(toolCall.output);
  if (!output.success) return [];
  const ids: string[] = [];
  output.data.forEach((item, index) => {
    const slug =
      item.tool_slug ??
      (input.success ? input.data.tools[index]?.tool_slug : undefined) ??
      "";
    if (slug.toUpperCase() !== CREATE_DRAFT_SLUG) return;
    const id = draftIdOf(item.response);
    if (id && !ids.includes(id)) ids.push(id);
  });
  return ids;
}
