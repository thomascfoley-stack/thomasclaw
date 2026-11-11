import type { Prisma } from "~/generated/prisma/client";
import type { SourceKind } from "../kinds";
import type { SourceExclusions } from "../sources.schema";
import type { SourceReader } from "../composio-reader";

export interface SourceItem {
  externalId: string;
  // Provider version marker (timestamp, etag, label set). Changes force a
  // re-ingest even when the hash is equal in theory; the hash is the final
  // dedup guard.
  version: string;
  title: string;
  text: string;
  url: string | null;
  occurredAt: Date | null;
  // Few short tags; HydraDB caps additional metadata at 1 KiB.
  metadata: Record<string, string>;
}

export interface SourcePage {
  items: SourceItem[];
  deletedExternalIds: string[];
  // Persisted once this page's items are durably recorded.
  checkpoint: Prisma.InputJsonValue;
  // More pages remain in the current pass.
  hasMore: boolean;
  // True when this page completed a full pass over the backfill window.
  passCompleted: boolean;
  notices: string[];
}

export interface FetchPageInput {
  reader: SourceReader;
  checkpoint: Prisma.JsonValue | Prisma.InputJsonValue | null;
  backfillDays: number;
  exclusions: SourceExclusions;
  now: Date;
  timezone: string;
}

export interface SourceAdapter {
  kind: SourceKind;
  toolkitSlug: string;
  readSlugs: readonly string[];
  fetchPage(input: FetchPageInput): Promise<SourcePage>;
}
