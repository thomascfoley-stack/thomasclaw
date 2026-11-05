import { z } from "zod";
import { sourceKind } from "./kinds";

// Per-source scope is adapter-specific but shares one shape so the UI stays
// simple: `labels` (Gmail label ids or names) and `senders` (addresses or
// domains) are exclusions; `channels` is the Slack channel allow-list (ids),
// which the Slack adapter requires to be non-empty before it reads anything.
// `allConversations` (Slack only) reads every conversation the connection
// can see, direct and group messages included, instead of `channels`.
export const sourceExclusions = z.object({
  labels: z.array(z.string().trim().min(1).max(100)).max(50).default([]),
  senders: z.array(z.string().trim().min(1).max(320)).max(200).default([]),
  channels: z.array(z.string().trim().min(1).max(64)).max(100).default([]),
  allConversations: z.boolean().optional(),
});
export type SourceExclusions = z.infer<typeof sourceExclusions>;
export const emptyExclusions: SourceExclusions = {
  labels: [],
  senders: [],
  channels: [],
};

// 0 = all time: the first pass starts at the Unix epoch, so everything the
// provider still has is imported.
export const ALL_TIME_BACKFILL = 0;
export const backfillDays = z.union([
  z.literal(ALL_TIME_BACKFILL),
  z.literal(7),
  z.literal(14),
  z.literal(30),
  z.literal(90),
]);
export type BackfillDays = z.infer<typeof backfillDays>;

// Epoch millis a first pass starts from.
export function backfillSinceMs(nowMs: number, days: number): number {
  if (days <= ALL_TIME_BACKFILL) return 0;
  return Math.max(0, nowMs - days * 24 * 60 * 60 * 1000);
}

export function backfillLabel(days: number): string {
  return days <= ALL_TIME_BACKFILL ? "All time" : `Last ${days} days`;
}

// A wider window than the one a source was imported with needs a new pass.
export function widensBackfill(from: number, to: number): boolean {
  if (from <= ALL_TIME_BACKFILL) return false;
  return to <= ALL_TIME_BACKFILL || to > from;
}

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
  shared: z.number().int(),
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
  // "Share with the company brain": the switch, what it would copy in (null:
  // never offered for this kind), and how many copies are there now.
  shareWithCompany: z.boolean(),
  companyShare: z.string().nullable(),
  companyCount: z.number().int(),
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

export const slackChannelOption = z.object({
  id: z.string(),
  name: z.string(),
  isPrivate: z.boolean(),
  memberCount: z.number().int().nullable(),
});
export type SlackChannelOption = z.infer<typeof slackChannelOption>;

export const listSlackChannelsOutput = z.object({
  channels: z.array(slackChannelOption),
  truncated: z.boolean(),
});
export type ListSlackChannelsOutput = z.infer<typeof listSlackChannelsOutput>;

export const inventoryOutput = z.object({
  accounts: z.array(inventoryAccount),
  triggersWired: z.boolean(),
  generatedAt: z.string(),
});
export type InventoryOutput = z.infer<typeof inventoryOutput>;
