import type { ToolSet } from "ai";
import {
  collectToolSlugs,
  isAssistantAllowedSlug,
} from "~/server/assistant/thread/policy";

// The send check (docs/bot-office.md, Spaces): once a run has read a
// space's shared memory, nothing in that run may send, schedule or save
// without the user's OK. Enforced here, not in the prompt: after the
// space_search tool fires, every tool that writes anywhere returns a
// refusal that tells the model to ask. The user's yes arrives as a new
// message, which starts a fresh run with the check disarmed (unless the
// agent reads the space again). A run's later segments start disarmed too.

export const SEND_CHECK_MESSAGE =
  "Held by the space check: you read shared space memory in this turn, so this needs the user's OK first. Tell the user exactly what you want to send, schedule or save and ask them to confirm. Once they say yes in their next message, do it then, without searching the space again first.";

// This app's own tools that change something.
const WRITE_TOOLS = new Set([
  "schedule",
  "memory_save",
  "memory_delete",
  "company_brain_share",
  "knowledge_ingest",
  "knowledge_add_url",
  "generate_image",
  // Hands work to another agent, which then acts with its own tools.
  "delegate_to_agent",
  "radar_propose_action",
  "radar_note",
  "radar_add_competitor",
  "radar_mark_account",
]);
const READ_TOOLS = new Set([
  "memory_search",
  "list_agents",
  // An in-app note to the user, not an outward write.
  "flag_for_user",
  "hydra_search",
  "hydra_relations",
  "office_status",
  "smoke_break_ideas",
  "space_search",
  "radar_queue",
  "radar_account",
  "radar_competitors",
  "radar_search",
]);
const EXECUTE_SUFFIX = "MULTI_EXECUTE_TOOL";
const SEARCH_SUFFIX = "SEARCH_TOOLS";

// A tool that isn't one of ours and doesn't look like a read is a write:
// Composio slugs by their verb, MCP tools (open-ended) always.
export function isWriteTool(name: string): boolean {
  if (WRITE_TOOLS.has(name)) return true;
  if (READ_TOOLS.has(name)) return false;
  const upper = name.toUpperCase();
  if (upper.endsWith(SEARCH_SUFFIX)) return false;
  return !isAssistantAllowedSlug(name);
}

export type SpaceSendCheck = {
  arm: () => void;
  armed: () => boolean;
  guard: (tools: ToolSet) => ToolSet;
};

// `message` is what a held tool tells the model. The same hold serves a
// consult run (another agent asking this one), which starts armed.
export function createSpaceSendCheck(
  message: string = SEND_CHECK_MESSAGE,
): SpaceSendCheck {
  let armed = false;
  const refusal = (tool: string, slugs?: string[]) => ({
    successful: false,
    held: true,
    tool,
    ...(slugs?.length ? { blocked: slugs } : {}),
    error: message,
  });
  return {
    arm: () => {
      armed = true;
    },
    armed: () => armed,
    guard: (tools) => {
      const guarded: ToolSet = {};
      for (const [name, tool] of Object.entries(tools)) {
        const execute = tool.execute;
        if (!execute) {
          guarded[name] = tool;
          continue;
        }
        const upper = name.toUpperCase();
        if (upper.endsWith(EXECUTE_SUFFIX)) {
          // The Tool Router's execute meta-tool carries the real slugs in
          // its input: hold the batch if any of them writes.
          guarded[name] = {
            ...tool,
            execute: async (input: object, options) => {
              if (armed) {
                const writes = collectToolSlugs(input).filter(
                  (slug) => !isAssistantAllowedSlug(slug),
                );
                if (writes.length) return refusal(name, writes);
              }
              return (await execute(input, options)) as object;
            },
          };
          continue;
        }
        if (!isWriteTool(name)) {
          guarded[name] = tool;
          continue;
        }
        guarded[name] = {
          ...tool,
          execute: async (input: object, options) => {
            if (armed) return refusal(name);
            return (await execute(input, options)) as object;
          },
        };
      }
      return guarded;
    },
  };
}
