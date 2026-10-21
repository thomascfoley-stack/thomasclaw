import type { HydraMemoryMetadata } from "~/server/clients/hydradb";
import { memoryProvenanceSchema, type MemoryProvenance } from "./memory.schema";

// What we write next to the bucket on every Assistant-authorized item.
export function provenanceTags(params: {
  userId: string;
  at: Date;
  correctedAt?: Date;
}): Omit<HydraMemoryMetadata, "bucket"> {
  return {
    origin: "assistant",
    source: "assistant_page",
    authorized_by: params.userId,
    authorized_at: params.at.toISOString(),
    ...(params.correctedAt
      ? { corrected_at: params.correctedAt.toISOString() }
      : {}),
  };
}

// Positive provenance only: every field read back, and authorized by this
// caller. Anything less is null, and the UI says "unknown".
export function readProvenance(
  metadata: HydraMemoryMetadata | undefined,
  userId: string,
): MemoryProvenance | null {
  if (!metadata) return null;
  const parsed = memoryProvenanceSchema.safeParse({
    origin: metadata.origin,
    source: metadata.source,
    authorizedBy: metadata.authorized_by,
    authorizedAt: metadata.authorized_at,
    correctedAt: metadata.corrected_at ?? null,
  });
  if (!parsed.success || parsed.data.authorizedBy !== userId) return null;
  return parsed.data;
}
