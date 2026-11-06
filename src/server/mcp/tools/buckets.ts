export type BucketChoice = { slug: string; label: string };

// A bucket named by the client: its slug, or its label in any case.
export function resolveBucket(
  name: string,
  buckets: readonly BucketChoice[],
): BucketChoice | null {
  const wanted = name.trim().toLowerCase();
  if (!wanted) return null;
  return (
    buckets.find((b) => b.slug === wanted) ??
    buckets.find(
      (b) => b.slug.toLowerCase() === wanted || b.label.toLowerCase() === wanted,
    ) ??
    null
  );
}

export function unknownBucketMessage(
  name: string,
  buckets: readonly BucketChoice[],
): string {
  const known = buckets.map((b) => `${b.slug} (${b.label})`).join(", ");
  return `There is no memory bucket "${name}". Buckets: ${known}.`;
}
