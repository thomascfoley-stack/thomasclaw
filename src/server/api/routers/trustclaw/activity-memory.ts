import { randomUUID } from "node:crypto";
import moment from "moment-timezone";
import { db } from "~/server/clients/db";
import { extractEmails, peopleTag } from "~/server/knowledge/people";
import {
  hydraCollectionFor,
  hydraIngestTextDocument,
  isHydraConfigured,
} from "~/server/clients/hydradb";

// Everything that happens in the app, remembered in HydraDB: every chat turn
// (what the user said, what the agent answered, which tools it called and
// what they touched) and every change the user makes (settings, skills,
// schedules, knowledge, integrations, Radar actions). Each record is one
// knowledge document in the user's own collection, so hydra_search and
// knowledge recall find it next to the user's documents; memories (distilled
// facts) stay separate in the memory corpus.
//
// Never throws and never blocks the caller: a context-layer hiccup must not
// fail a settings change or a reply. Nothing is written to Neon.

export const ACTIVITY_KINDS = [
  "settings",
  "skill",
  "schedule",
  "memory",
  "knowledge",
  "integration",
  "model",
  "personality",
  "conversation",
  "onboarding",
  "radar",
  "space",
] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

const TITLE_MAX = 160;
const TEXT_MAX = 24_000;
const TOOL_PART_MAX = 800;
const TOOLS_MAX = 12_000;

function clamp(s: string, max: number): string {
  const t = s.trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function stamp(at: Date): string {
  return moment.utc(at).format("YYYY-MM-DD HH:mm");
}

export type ActivityRecord = {
  kind: ActivityKind;
  // One line, e.g. "Switched model to DeepSeek Pro".
  title: string;
  // What changed, in plain words. Never a secret.
  text?: string;
  // Stable per subject (e.g. a skill id) so an update replaces the earlier
  // record instead of piling up; omitted = a new record every time.
  key?: string;
  url?: string;
  at?: Date;
};

export function activityHydraId(key: string | undefined): string {
  return `act_${key ?? randomUUID()}`;
}

async function ingestActivity(
  instanceId: string,
  a: ActivityRecord,
): Promise<void> {
  const at = a.at ?? new Date();
  const title = clamp(a.title, TITLE_MAX);
  const text = clamp(
    `${stamp(at)} UTC - ${title}.${a.text ? `\n${a.text}` : ""}`,
    TEXT_MAX,
  );
  const written = await hydraIngestTextDocument({
    collection: hydraCollectionFor(instanceId),
    source: {
      id: activityHydraId(a.key),
      type: "app_activity",
      title,
      ...(a.url ? { url: a.url } : {}),
      timestamp: at.toISOString(),
      text,
      additionalMetadata: {
        entity: "activity",
        kind: a.kind,
        ...peopleTag(extractEmails(text)),
      },
    },
  });
  // A refused item is a 2xx with status "failed"; the callers log a throw.
  if (written.status === "failed") {
    throw new Error(written.error ?? "HydraDB refused the record");
  }
}

// Fire-and-forget: the caller's response never waits on HydraDB.
export function recordActivity(instanceId: string, a: ActivityRecord): void {
  if (!isHydraConfigured()) return;
  void ingestActivity(instanceId, a).catch((error: Error) => {
    console.error(
      `[activity] couldn't record "${a.title}" for ${instanceId}: ${error.message}`,
    );
  });
}

// For callers that know the user, not the instance (Radar's action ledger).
export function recordActivityForUser(userId: string, a: ActivityRecord): void {
  if (!isHydraConfigured()) return;
  void db.composioClawInstance
    .findUnique({ where: { userId }, select: { id: true } })
    .then((instance) => (instance ? ingestActivity(instance.id, a) : undefined))
    .catch((error: Error) => {
      console.error(
        `[activity] couldn't record "${a.title}" for user ${userId}: ${error.message}`,
      );
    });
}

// The assistant message parts prepareAgentRun persists: tool calls with
// their inputs and outputs, then the reply text.
export type TurnPart =
  | {
      type: "dynamic-tool";
      toolName: string;
      input: Record<string, unknown>;
      output?: Record<string, unknown>;
      // Set instead of output when the call failed or was interrupted.
      errorText?: string;
    }
  | { type: "text"; text: string };

export function turnHydraId(assistantMessageId: string): string {
  return `turn_${assistantMessageId}`;
}

function compactJson(value: unknown, max: number): string {
  let json: string;
  try {
    json = JSON.stringify(value) ?? "";
  } catch {
    json = "[unserialisable]";
  }
  return clamp(json, max);
}

// Plain prose for retrieval: who said what, then each tool the agent used
// with what it was given and what came back (bounded, so one big Gmail read
// cannot crowd out the turn).
export function renderTurn(t: {
  conversationTitle: string | null;
  source: string;
  userText: string;
  parts: TurnPart[];
  at: Date;
}): { title: string; text: string } {
  const where =
    t.source === "telegram"
      ? "Telegram"
      : t.source === "cron"
        ? "a scheduled task"
        : "web chat";
  const trimmed = t.conversationTitle?.trim() ?? "";
  const conversation = trimmed.length > 0 ? trimmed : "Chat";
  const title = clamp(`${conversation} (${stamp(t.at)} UTC)`, TITLE_MAX);
  const tools = t.parts.filter(
    (p): p is Extract<TurnPart, { type: "dynamic-tool" }> =>
      p.type === "dynamic-tool",
  );
  const reply = t.parts
    .filter((p): p is Extract<TurnPart, { type: "text" }> => p.type === "text")
    .map((p) => p.text)
    .join("\n\n");

  let toolsText = "";
  for (const tool of tools) {
    const line = `- ${tool.toolName}: input ${compactJson(tool.input, TOOL_PART_MAX)}; result ${compactJson(tool.errorText !== undefined ? { error: tool.errorText } : tool.output, TOOL_PART_MAX)}`;
    if (toolsText.length + line.length > TOOLS_MAX) {
      toolsText += `\n- …and ${tools.length - toolsText.split("\n").filter(Boolean).length} more tool call(s)`;
      break;
    }
    toolsText += (toolsText ? "\n" : "") + line;
  }

  const text = [
    `Conversation "${conversation}" via ${where}, ${stamp(t.at)} UTC.`,
    `User: ${clamp(t.userText, 8000)}`,
    reply ? `Assistant: ${clamp(reply, 8000)}` : "Assistant: (no text reply)",
    tools.length > 0
      ? `Tools the assistant used (${tools.length}):\n${toolsText}`
      : null,
  ]
    .filter((s): s is string => typeof s === "string")
    .join("\n\n");
  return { title, text: clamp(text, TEXT_MAX) };
}

// One record per assistant reply, upserted by the message id so a regenerated
// or continued turn replaces its earlier copy. Never throws.
export async function recordTurn(t: {
  instanceId: string;
  conversationId: string;
  conversationTitle: string | null;
  assistantMessageId: string;
  source: string;
  userText: string;
  parts: TurnPart[];
  at?: Date;
}): Promise<void> {
  if (!isHydraConfigured()) return;
  const at = t.at ?? new Date();
  const { title, text } = renderTurn({
    conversationTitle: t.conversationTitle,
    source: t.source,
    userText: t.userText,
    parts: t.parts,
    at,
  });
  try {
    const written = await hydraIngestTextDocument({
      collection: hydraCollectionFor(t.instanceId),
      source: {
        id: turnHydraId(t.assistantMessageId),
        type: "conversation_turn",
        title,
        timestamp: at.toISOString(),
        text,
        additionalMetadata: {
          entity: "turn",
          source: t.source,
          conversation: t.conversationId,
          // Everyone the turn names by address: the anchor that joins this
          // turn to their mail, meetings and CRM rows in the graph.
          ...peopleTag(extractEmails(text)),
        },
      },
    });
    // A refused item is a 2xx with status "failed", not a thrown error.
    if (written.status === "failed") {
      console.error(
        `[activity] HydraDB refused turn ${t.assistantMessageId} for ${t.instanceId}: ${
          written.error ?? "unknown error"
        }`,
      );
    }
  } catch (error) {
    console.error(
      `[activity] couldn't record turn ${t.assistantMessageId} for ${t.instanceId}: ${
        error instanceof Error ? error.message : "unknown error"
      }`,
    );
  }
}
