import { createHash } from "node:crypto";

export const MAX_RECORD_TEXT_CHARS = 20_000;

// Stable HydraDB id for a provider record: the same (instance, kind, provider
// id) always maps to the same id, so re-syncs upsert in place.
export function sourceRecordHydraId(
  instanceId: string,
  kind: string,
  externalId: string,
): string {
  const digest = createHash("sha256")
    .update(`${instanceId}\0${kind}\0${externalId}`)
    .digest("hex");
  return `asrc_${digest.slice(0, 32)}`;
}

// Content fingerprint used for dedup. Field order matters; callers pass the
// normalized fields in a fixed order.
export function contentHash(parts: readonly string[]): string {
  const hash = createHash("sha256");
  for (const part of parts) {
    hash.update(part);
    hash.update("\0");
  }
  return hash.digest("hex");
}

export function boundText(
  text: string,
  max: number = MAX_RECORD_TEXT_CHARS,
): string {
  const normalized = text.replace(/\r\n?/g, "\n").replace(/\u0000/g, "");
  return normalized.length > max
    ? `${normalized.slice(0, max)}\n…`
    : normalized;
}
