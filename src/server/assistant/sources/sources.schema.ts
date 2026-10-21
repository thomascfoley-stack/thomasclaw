import { z } from "zod";
import { sourceKind } from "./kinds";

// Exclusions are adapter-specific but share one shape so the UI stays simple:
// `labels` (Gmail label ids or names) and `senders` (addresses or domains).
export const sourceExclusions = z.object({
  labels: z.array(z.string().trim().min(1).max(100)).max(50).default([]),
  senders: z.array(z.string().trim().min(1).max(320)).max(200).default([]),
});
export type SourceExclusions = z.infer<typeof sourceExclusions>;

export const backfillDays = z.union([
  z.literal(7),
  z.literal(14),
  z.literal(30),
  z.literal(90),
]);
export type BackfillDays = z.infer<typeof backfillDays>;

export const sourceStatus = z.enum([
  "active",
  "paused",
  "revoked",
  "disconnected",
]);
export type SourceStatus = z.infer<typeof sourceStatus>;

export const syncRunStatus = z.enum([
  "running",
  "succeeded",
  "partial",
  "failed",
]);

export const syncRunView = z.object({
  id: z.string(),
  trigger: z.string(),
  status: syncRunStatus,
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  fetched: z.number().int(),
  ingested: z.number().int(),
  unchanged: z.number().int(),
  deleted: z.number().int(),
  failed: z.number().int(),
  error: z.string().nullable(),
});
export type SyncRunView = z.infer<typeof syncRunView>;

export const sourceView = z.object({
  id: z.string(),
  kind: sourceKind,
  label: z.string(),
  toolkitSlug: z.string(),
  connectedAccountId: z.string(),
  status: sourceStatus,
  syncing: z.boolean(),
  backfillDays: z.number().int(),
  backfillCompletedAt: z.string().nullable(),
  exclusions: sourceExclusions,
  recordCount: z.number().int(),
  pendingDeletes: z.number().int(),
  indexing: z.number().int(),
  lastSyncStartedAt: z.string().nullable(),
  lastSyncedAt: z.string().nullable(),
  lastError: z.string().nullable(),
  lastErrorAt: z.string().nullable(),
  recentRuns: z.array(syncRunView),
});
export type SourceView = z.infer<typeof sourceView>;

export const listSourcesOutput = z.object({
  sources: z.array(sourceView),
  hydraConfigured: z.boolean(),
});
export type ListSourcesOutput = z.infer<typeof listSourcesOutput>;

export const supportLevel = z.enum(["supported", "limited", "unavailable"]);
export type SupportLevel = z.infer<typeof supportLevel>;

export const inventoryAccount = z.object({
  connectedAccountId: z.string(),
  toolkitSlug: z.string(),
  toolkitName: z.string(),
  accountStatus: z.string(),
  support: supportLevel,
  kinds: z.array(
    z.object({
      kind: sourceKind,
      label: z.string(),
      description: z.string(),
      bounds: z.array(z.string()),
      triggerSlugs: z.array(z.string()),
      enabledSourceId: z.string().nullable(),
    }),
  ),
  catalog: z.object({
    live: z.boolean(),
    toolsCount: z.number().int().nullable(),
    triggersCount: z.number().int().nullable(),
    readTools: z.array(z.string()),
    triggers: z.array(z.string()),
  }),
  notes: z.array(z.string()),
});
export type InventoryAccount = z.infer<typeof inventoryAccount>;

export const inventoryOutput = z.object({
  accounts: z.array(inventoryAccount),
  triggersWired: z.boolean(),
  generatedAt: z.string(),
});
export type InventoryOutput = z.infer<typeof inventoryOutput>;
