import { isHydraConfigured } from "~/server/clients/hydradb";
import {
  instanceOwner,
  recallBoth,
  type StoredItem,
  usedBuckets,
} from "~/server/memory";
import {
  getAlwaysInjectBucketSlugs,
  listInstanceBuckets,
} from "../bucket-service";
import { DEFAULT_MEMORY_BUCKET } from "../memory-buckets";
import {
  getBucketMemories,
  searchMemoriesForContext,
} from "./tools/memory-search";

// What a run remembers before it starts (the system prompt shows it): memories
// of the chat's bucket and General that fit the message, and those of the
// buckets that are always on.

export type RecalledNote = { text: string; at?: Date; bucket?: string };

export type TurnMemories = {
  relevant: RecalledNote[];
  // `relevant` is everything in the buckets of `from`, not the best matches.
  complete: boolean;
  alwaysOn: RecalledNote[];
  alwaysOnComplete: boolean;
  // Names of buckets: the ones `relevant` comes from, and the ones with
  // memories that weren't looked into. Both empty when that isn't known.
  from: string[];
  others: string[];
  // Memory didn't answer. The run is told, so it searches itself instead of
  // answering as if nothing was remembered.
  failed: boolean;
};

export const NO_MEMORIES: TurnMemories = {
  relevant: [],
  complete: false,
  alwaysOn: [],
  alwaysOnComplete: false,
  from: [],
  others: [],
  failed: false,
};

// For both lists together.
const MAX_CHARS = 6_000;
const MAX_ITEMS = 40;

async function recallBuiltIn(
  instanceId: string,
  query: string,
  activeBucket: string,
): Promise<TurnMemories> {
  const buckets = await listInstanceBuckets(instanceId);
  const always = buckets.filter((b) => b.alwaysInject);
  const searched = buckets.filter(
    (b) =>
      !b.alwaysInject &&
      (b.slug === activeBucket || b.slug === DEFAULT_MEMORY_BUCKET),
  );
  const owner = instanceOwner(instanceId);
  const [[alwaysOn, relevant], used] = await Promise.all([
    recallBoth(
      owner,
      [always.map((b) => b.slug), searched.map((b) => b.slug)],
      {
        query,
        maxItems: MAX_ITEMS,
        maxChars: MAX_CHARS,
      },
    ),
    usedBuckets(owner),
  ]);

  const name = new Map(buckets.map((b) => [b.slug, b.label]));
  const note = (memory: StoredItem): RecalledNote => ({
    text: memory.text,
    at: memory.at,
    bucket: name.get(memory.bucket ?? DEFAULT_MEMORY_BUCKET),
  });
  return {
    relevant: relevant.memories.map(note),
    complete: relevant.complete,
    alwaysOn: alwaysOn.memories.map(note),
    alwaysOnComplete: alwaysOn.complete,
    from: searched.map((b) => b.label),
    others: buckets
      .filter(
        (b) => used.has(b.slug) && !always.includes(b) && !searched.includes(b),
      )
      .map((b) => b.label),
    failed: false,
  };
}

async function recallFromHydra(
  instanceId: string,
  query: string,
  activeBucket: string,
): Promise<TurnMemories> {
  const [relevant, alwaysOn] = await Promise.all([
    searchMemoriesForContext(instanceId, query, activeBucket),
    getAlwaysInjectBucketSlugs(instanceId).then((buckets) =>
      Promise.all(
        buckets.map((bucket) => getBucketMemories(instanceId, bucket, query)),
      ),
    ),
  ]);
  return {
    ...NO_MEMORIES,
    relevant: relevant.memories.map((text) => ({ text })),
    alwaysOn: alwaysOn.flat().map((text) => ({ text })),
    failed: relevant.failed,
  };
}

export async function recallForTurn(
  instanceId: string,
  query: string,
  activeBucket: string,
): Promise<TurnMemories> {
  if (isHydraConfigured()) {
    return recallFromHydra(instanceId, query, activeBucket);
  }
  // A reply without memory is better than no reply.
  return recallBuiltIn(instanceId, query, activeBucket).catch(
    (error: Error) => {
      console.error(
        `[memory] recall failed for instance ${instanceId}: ${error.message}`,
      );
      return { ...NO_MEMORIES, failed: true };
    },
  );
}
