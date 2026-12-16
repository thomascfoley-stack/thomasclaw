import { zodSchema, type Tool } from "ai";
import { db } from "~/server/clients/db";
import { kindInfo, sourceKind } from "~/server/knowledge/sources/kinds";
import { failureReason } from "./failure";
import {
  sourcesStatusToolInput,
  type SourcesStatusToolInput,
} from "./sources-status.schema";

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

export function createSourcesStatusTool(
  instanceId: string,
): Tool<
  SourcesStatusToolInput,
  { sources: SourceSummary[]; recent: RecentItem[]; error?: string }
> {
  return {
    description:
      "List the connected sources the user keeps in sync (status, last sync, item counts) and the newest items indexed from them: mail and calendar events with titles, times and links. Use hydra_search afterwards to read an item's content.",
    inputSchema: zodSchema(sourcesStatusToolInput),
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
        console.error(
          `[sources_status] instance=${instanceId} failed:`,
          error instanceof Error ? error.message : "unknown error",
        );
        return {
          sources: [],
          recent: [],
          error: failureReason(
            error,
            "The sources couldn't be looked up just now.",
          ),
        };
      }
    },
  };
}
