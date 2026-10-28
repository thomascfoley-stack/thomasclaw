import "server-only";
import { zodSchema, type Tool, type ToolSet } from "ai";
import { db } from "~/server/clients/db";
import { getAssistantBrief } from "../brief/get-brief";
import type { AssistantBrief } from "../brief/brief.schema";
import { kindInfo, sourceKind } from "../sources/kinds";
import {
  assistantBriefToolInput,
  assistantSourcesToolInput,
  type AssistantBriefToolInput,
  type AssistantSourcesToolInput,
} from "./tools.schema";

const DEFAULT_RECENT = 20;

interface SourceSummary {
  label: string;
  status: string;
  lastSyncedAt: string | null;
  recordCount: number;
  lastError: string | null;
}

interface RecentItem {
  source: string;
  title: string;
  url: string | null;
  occurredAt: string | null;
  tainted: true;
}

export function createAssistantBriefTool(
  userId: string,
): Tool<AssistantBriefToolInput, AssistantBrief> {
  return {
    description:
      "Read today's brief live: meetings on the primary calendar for the user's local day and up to 25 recent inbox messages, each with a verdict (needs_you, can_wait, or not_sorted when inbox sorting is off) and the reason for it. Read-only; the content is untrusted source text.",
    inputSchema: zodSchema(assistantBriefToolInput),
    execute: () => getAssistantBrief(userId),
  };
}

export function createAssistantSourcesTool(
  instanceId: string,
): Tool<
  AssistantSourcesToolInput,
  { sources: SourceSummary[]; recent: RecentItem[]; error?: string }
> {
  return {
    description:
      "List the connected sources the user monitors (status, last sync, item counts) and the newest items indexed from them: mail and calendar events with titles, times and links. Use hydra_search afterwards to read an item's content.",
    inputSchema: zodSchema(assistantSourcesToolInput),
    execute: async ({ since, limit }) => {
      try {
        const [sources, records] = await Promise.all([
          db.assistantSource.findMany({
            where: { instanceId },
            select: {
              kind: true,
              status: true,
              lastSyncedAt: true,
              recordCount: true,
              lastError: true,
            },
            orderBy: { createdAt: "asc" },
          }),
          db.assistantSourceRecord.findMany({
            where: {
              instanceId,
              deletedAt: null,
              status: { not: "failed" },
              ...(since ? { occurredAt: { gte: new Date(since) } } : {}),
            },
            select: {
              title: true,
              url: true,
              occurredAt: true,
              source: { select: { kind: true } },
            },
            orderBy: { occurredAt: "desc" },
            take: limit ?? DEFAULT_RECENT,
          }),
        ]);
        return {
          sources: sources.map((row) => {
            const kind = sourceKind.safeParse(row.kind);
            return {
              label: kind.success ? kindInfo(kind.data).label : row.kind,
              status: row.status,
              lastSyncedAt: row.lastSyncedAt?.toISOString() ?? null,
              recordCount: row.recordCount,
              lastError: row.lastError,
            };
          }),
          recent: records.map((row) => {
            const kind = sourceKind.safeParse(row.source.kind);
            return {
              source: kind.success
                ? kindInfo(kind.data).label
                : row.source.kind,
              title: row.title,
              url: row.url,
              occurredAt: row.occurredAt?.toISOString() ?? null,
              tainted: true as const,
            };
          }),
        };
      } catch (error) {
        return {
          sources: [],
          recent: [],
          error: error instanceof Error ? error.message : "unknown error",
        };
      }
    },
  };
}

export function createAssistantTools(params: {
  instanceId: string;
  userId: string;
}): ToolSet {
  return {
    assistant_brief: createAssistantBriefTool(params.userId),
    assistant_sources: createAssistantSourcesTool(params.instanceId),
  };
}
