import { db } from "~/server/clients/db";
import { Buckets } from "./buckets";
import { excerpt } from "./excerpt";
import { ownerColumns, type MemoryClient, type MemoryOwner } from "./owner";
import { listMemories, type StoredItem } from "./read";
import { type MemoryHit, searchItems } from "./search";

export type Recall = {
  memories: StoredItem[];
  // These are all the memories there are in those buckets.
  complete: boolean;
};

// What an item counts for one character of its text: up to three bytes, and up
// to nine more for what is stored next to it for searching.
const MAX_BYTES_PER_CHAR = 12;

// Of the room there is, how much one match may take at first.
const MAX_SHARE = 1 / 3;
// Less of a memory than this says nothing.
const MIN_EXCERPT_CHARS = 100;

const sameText = (text: string) =>
  text.trim().toLowerCase().replace(/\s+/g, " ");

type Options = {
  query: string;
  buckets: string[];
  maxItems: number;
  maxChars: number;
};

const charsOf = (memories: StoredItem[]) =>
  memories.reduce((sum, memory) => sum + memory.text.length, 0);

// All the memories of those buckets, newest first, or null when they don't fit
// in `maxChars`.
async function everything(
  owner: MemoryOwner,
  options: Options,
  client: MemoryClient,
): Promise<StoredItem[] | null> {
  const columns = ownerColumns(owner);
  const buckets = await Buckets.of(client, columns);
  const size = await client.memoryItem.aggregate({
    where: {
      ownerId: columns.ownerId,
      kind: "memory",
      ...buckets.where(options.buckets),
    },
    _count: { _all: true },
    _sum: { sizeBytes: true },
  });
  const count = size._count._all;
  if (count === 0) return [];
  if ((size._sum.sizeBytes ?? 0) > options.maxChars * MAX_BYTES_PER_CHAR) {
    return null;
  }
  const { items } = await listMemories(
    owner,
    { buckets: options.buckets, page: 1, limit: count },
    client,
  );
  return charsOf(items) <= options.maxChars ? items : null;
}

const search = (owner: MemoryOwner, options: Options, client: MemoryClient) =>
  searchItems(
    owner,
    {
      query: options.query,
      buckets: options.buckets,
      limit: options.maxItems * 2,
      fill: "recent",
    },
    client,
  );

// The best matches and then the newest, as many as fit. Of a long match only
// the part that answers best, marked with "…".
function asManyAsFit(found: MemoryHit[], options: Options): StoredItem[] {
  const memories: StoredItem[] = [];
  const seen = new Set<string>();
  let left = options.maxChars;
  let cut: { memory: StoredItem; whole: string } | null = null;
  for (const { relevance, ...memory } of found) {
    if (memories.length >= options.maxItems) break;
    const key = sameText(memory.text);
    if (seen.has(key)) continue;
    const room = Math.min(
      left,
      Math.max(MIN_EXCERPT_CHARS, Math.floor(options.maxChars * MAX_SHARE)),
    );
    const text =
      relevance > 0 && room >= MIN_EXCERPT_CHARS
        ? excerpt(memory.text, options.query, room)
        : memory.text;
    if (text.length > left) continue;
    seen.add(key);
    left -= text.length;
    const item = { ...memory, text };
    if (text !== memory.text) cut ??= { memory: item, whole: memory.text };
    memories.push(item);
  }
  // What nothing else needed goes to the best one that was cut.
  if (cut) {
    const room = cut.memory.text.length + left;
    cut.memory.text = excerpt(cut.whole, options.query, room);
  }
  return memories;
}

// What to remember for a message. When everything in those buckets fits in
// `maxChars`, all of it, newest first: the model then does the matching, so no
// search can miss. Otherwise the best matches and then the newest.
export async function recallMemories(
  owner: MemoryOwner,
  options: Options,
  client: MemoryClient = db,
): Promise<Recall> {
  const all = await everything(owner, options, client);
  if (all) return { memories: all, complete: true };
  const found = await search(owner, options, client);
  return { memories: asManyAsFit(found, options), complete: false };
}

// The same for two lists that share `maxChars`: each gets half, and what the
// other one doesn't need. Each is searched at most once, both at the same time:
// somebody's own HydraDB can take seconds to answer.
export async function recallBoth(
  owner: MemoryOwner,
  buckets: [string[], string[]],
  options: Omit<Options, "buckets">,
  client: MemoryClient = db,
): Promise<[Recall, Recall]> {
  const { maxChars } = options;
  const all = await Promise.all(
    buckets.map((of) => everything(owner, { ...options, buckets: of }, client)),
  );
  const chars = all.map((list) => (list ? charsOf(list) : Infinity));
  const together = chars.reduce((sum, n) => sum + n, 0);
  const found = await Promise.all(
    buckets.map(async (of, i) =>
      together <= maxChars || chars[i]! <= maxChars / 2
        ? []
        : search(owner, { ...options, buckets: of }, client),
    ),
  );
  const take = (i: 0 | 1, room: number): Recall => {
    const list = all[i];
    if (list && chars[i]! <= room) return { memories: list, complete: true };
    const of = { ...options, buckets: buckets[i], maxChars: room };
    return { memories: asManyAsFit(found[i]!, of), complete: false };
  };
  const needed = charsOf(take(1, maxChars).memories);
  const first = take(0, Math.max(maxChars / 2, maxChars - needed));
  return [first, take(1, maxChars - charsOf(first.memories))];
}
