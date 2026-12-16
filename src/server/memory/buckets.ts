import { Prisma } from "~/generated/prisma/client";
import {
  DEFAULT_MEMORY_BUCKET,
  SEED_BUCKETS,
} from "~/server/api/routers/trustclaw/memory-buckets";
import type { MemoryClient, OwnerColumns } from "./owner";

// The buckets a person has. A memory whose bucket isn't one of them (deleted
// while the memory was being saved) counts as General, so none is ever lost.
export class Buckets {
  private constructor(private readonly known: string[]) {}

  static async of(client: MemoryClient, owner: OwnerColumns): Promise<Buckets> {
    if (owner.instanceId === null) return new Buckets([]);
    const rows = await client.memoryBucket.findMany({
      where: { instanceId: owner.instanceId },
      select: { slug: true },
    });
    const seeds = SEED_BUCKETS.map((b) => b.slug);
    return new Buckets(rows.length > 0 ? rows.map((r) => r.slug) : seeds);
  }

  // The bucket a stored one shows up as.
  shown(bucket: string | null): string {
    return bucket !== null && this.known.includes(bucket)
      ? bucket
      : DEFAULT_MEMORY_BUCKET;
  }

  where(wanted: string[]): Prisma.MemoryItemWhereInput {
    if (!wanted.includes(DEFAULT_MEMORY_BUCKET)) {
      return { bucket: { in: wanted } };
    }
    return {
      OR: [
        { bucket: { in: wanted } },
        { bucket: null },
        { bucket: { notIn: this.known } },
      ],
    };
  }

  // The same as where(), on the item alias `i`.
  sql(wanted: string[]): Prisma.Sql {
    if (!wanted.includes(DEFAULT_MEMORY_BUCKET)) {
      return Prisma.sql`i."bucket" = ANY(${wanted}::text[])`;
    }
    return Prisma.sql`(
      i."bucket" IS NULL
      OR i."bucket" = ANY(${wanted}::text[])
      OR NOT (i."bucket" = ANY(${this.known}::text[]))
    )`;
  }
}
