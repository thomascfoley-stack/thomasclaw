import { z } from "zod";
import { env } from "~/env";
import { db } from "~/server/clients/db";
import type { ItemKind } from "./items";
import {
  AUTO_LIMIT_BYTES,
  AUTO_LIMIT_ITEMS,
  DEFAULT_SITE_LIMIT_MB,
  LIMIT_MESSAGES,
  MB,
  OWNER_LIMIT_BYTES,
  OWNER_LIMIT_ITEMS,
  SITE_MARGIN_MB,
} from "./limits";
import { ownerColumns, type MemoryClient, type MemoryOwner } from "./owner";

type Amount = {
  items: number;
  bytes: number;
  limitItems: number;
  limitBytes: number;
};

// What somebody saved themselves, and beside it what machine feeds wrote,
// which has its own room and takes none of theirs.
export type MemoryUsage = Amount & { auto: Amount };

export async function memoryUsage(
  owner: MemoryOwner,
  client: MemoryClient = db,
): Promise<MemoryUsage> {
  const { ownerId } = ownerColumns(owner);
  const rows = await client.memoryItem.groupBy({
    by: ["auto"],
    where: { ownerId },
    _count: { _all: true },
    _sum: { sizeBytes: true },
  });
  const amount = (auto: boolean) => {
    const row = rows.find((r) => r.auto === auto);
    return { items: row?._count._all ?? 0, bytes: row?._sum.sizeBytes ?? 0 };
  };
  return {
    ...amount(false),
    limitItems: OWNER_LIMIT_ITEMS,
    limitBytes: OWNER_LIMIT_BYTES,
    auto: {
      ...amount(true),
      limitItems: AUTO_LIMIT_ITEMS,
      limitBytes: AUTO_LIMIT_BYTES,
    },
  };
}

const sizesRow = z.object({
  total: z.number(),
  // The passages without their indexes, and of that the part in rows.
  passages: z.number(),
  rows: z.number(),
});
type Sizes = z.infer<typeof sizesRow>;

async function readSizes(client: MemoryClient): Promise<Sizes> {
  const [sizes] = z.array(sizesRow).parse(
    await client.$queryRaw`
      SELECT
        (
          pg_total_relation_size('composio_claw_memory_item')
          + pg_total_relation_size('composio_claw_memory_passage')
        )::float8 AS total,
        pg_table_size('composio_claw_memory_passage')::float8 AS passages,
        pg_relation_size('composio_claw_memory_passage')::float8 AS rows
    `,
  );
  return sizes ?? { total: 0, passages: 0, rows: 0 };
}

const usedRow = z.object({ bytes: z.number() });
// Enough to judge the whole table by.
const SAMPLE_BYTES = 4 * MB;

// How much of the passages' table holds text, from a sample of its pages. What
// was deleted leaves room in it that Postgres never gives back but writes the
// next items into, so it isn't in use.
async function passagesInUse(
  client: MemoryClient,
  { passages, rows }: Sizes,
): Promise<number> {
  if (rows === 0) return 0;
  const percent = Math.min(100, (SAMPLE_BYTES / rows) * 100);
  const [used] = z.array(usedRow).parse(
    await client.$queryRaw`
      SELECT COALESCE(sum(
        40 + pg_column_size("ownerId") + pg_column_size("itemId")
        + pg_column_size("text") + COALESCE(pg_column_size("searchText"), 0)
        + COALESCE(pg_column_size("extraWords"), 0)
      ), 0)::float8 AS bytes
      FROM composio_claw_memory_passage TABLESAMPLE SYSTEM (${percent}::real)
    `,
  );
  return Math.min(passages, ((used?.bytes ?? 0) * 100) / percent);
}

function siteLimitBytes(): number {
  return Number(env.MEMORY_SITE_LIMIT_MB ?? DEFAULT_SITE_LIMIT_MB) * MB;
}

const MAX_AGE_MS = 60_000;
const MAX_WRITTEN_BYTES = 4 * MB;
let site: { bytes: number; readAt: number; written: number } | null = null;

// How much of the database everybody's memory takes, indexes included. Near
// the limit the room that deleted items left isn't counted. At most a minute
// old, and a few megabytes behind what this process saved.
export async function siteMemoryBytes(
  client: MemoryClient = db,
): Promise<number> {
  if (
    !site ||
    Date.now() - site.readAt > MAX_AGE_MS ||
    site.written > MAX_WRITTEN_BYTES
  ) {
    const sizes = await readSizes(client);
    const bytes =
      sizes.total < siteLimitBytes()
        ? sizes.total
        : sizes.total - sizes.passages + (await passagesInUse(client, sizes));
    site = { bytes, readAt: Date.now(), written: 0 };
  }
  return site.bytes;
}

export function countSiteWrite(bytes: number): void {
  if (site) site.written += bytes;
}

export function forgetSiteMemoryBytes(): void {
  site = null;
}

// Why the site has no room for anything more of this kind, or null.
export async function siteRefusal(
  kind: ItemKind,
  client: MemoryClient = db,
): Promise<string | null> {
  const over = (await siteMemoryBytes(client)) - siteLimitBytes();
  if (over >= SITE_MARGIN_MB * MB) return LIMIT_MESSAGES.siteFull;
  return over >= 0 && kind === "document" ? LIMIT_MESSAGES.site : null;
}
