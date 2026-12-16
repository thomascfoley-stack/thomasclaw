import moment from "moment-timezone";
import { db } from "~/server/clients/db";
import {
  getItems,
  instanceOwner,
  itemsFromChats,
  listMemories,
  type MemoryItemInfo,
  searchItems,
} from "~/server/memory";
import { DEFAULT_MEMORY_BUCKET } from "./memory-buckets";
import type { GetMemoryEntityOutput } from "./getMemoryEntity.schema";
import { shortenSnippet } from "./memory-graph-build";
import {
  sourceKindForDocumentType,
  sourceKindForId,
} from "./memory-graph-sources";
import { wordKey } from "./memory-graph-words";

const SHOWN = 20;
// Search reads whole texts and finds other forms of a word too, so more are
// asked for than are shown.
const SEARCHED = 200;
const SNIPPET_CHARS = 280;
const WHOLE_SNIPPET_CHARS = 1_500;

type Item = MemoryItemInfo & { text: string };

function answer(
  items: Item[],
  {
    total = items.length,
    snippet = SNIPPET_CHARS,
  }: { total?: number; snippet?: number } = {},
): GetMemoryEntityOutput {
  const shown = items.slice(0, SHOWN);
  return {
    memories: shown.flatMap((item) =>
      item.kind === "memory"
        ? [
            {
              id: item.id,
              content: item.text,
              bucket: item.bucket ?? DEFAULT_MEMORY_BUCKET,
              updatedAt: moment.utc(item.at).toISOString(),
              mentions: true,
            },
          ]
        : [],
    ),
    documents: shown.flatMap((item) =>
      item.kind === "document"
        ? [
            {
              id: item.id,
              kind:
                sourceKindForDocumentType(item.type) ??
                sourceKindForId(item.id) ??
                "knowledge",
              title: item.title || "Untitled",
              snippet: shortenSnippet(item.text, snippet),
              url: item.url,
              updatedAt: moment.utc(item.at).toISOString(),
              mentions: true,
            },
          ]
        : [],
    ),
    ...(total > shown.length ? { more: true } : {}),
  };
}

// What a node of the built-in graph stands for: the memory or file itself, or
// the memories and files a word, bucket, agent or chat links.
export async function builtInNode(params: {
  instanceId: string;
  // See nodeId in memory-graph-built-in.ts.
  node: string;
  label: string;
}): Promise<GetMemoryEntityOutput> {
  const { instanceId, node } = params;
  const owner = instanceOwner(instanceId);
  const at = node.indexOf(":");
  const type = node.slice(0, at);
  const id = node.slice(at + 1);

  if (type === "memory" || type === "document") {
    return answer(await getItems(owner, type, [id]), {
      snippet: WHOLE_SNIPPET_CHARS,
    });
  }
  if (type === "bucket") {
    const { items, total } = await listMemories(owner, {
      buckets: [id],
      page: 1,
      limit: SHOWN,
    });
    const sources = await db.knowledgeSource.findMany({
      where: { instanceId, bucketSlug: id },
      select: { hydraId: true },
      orderBy: { createdAt: "desc" },
    });
    const files = await getItems(
      owner,
      "document",
      sources.slice(0, SHOWN).map((source) => source.hydraId),
    );
    const newest = [...items, ...files].sort(
      (a, b) => b.at.getTime() - a.at.getTime(),
    );
    return answer(newest, { total: total + sources.length });
  }
  if (type === "chat") {
    const threads = await db.conversation.findMany({
      where: { instanceId, threadParentId: id },
      select: { id: true },
    });
    const ids = [id, ...threads.map((thread) => thread.id)];
    return answer(await itemsFromChats(owner, ids, SHOWN + 1));
  }
  if (type === "bot") {
    return answer(
      await searchItems(owner, {
        query: "",
        kind: "document",
        metadata: { bot: id },
        limit: SHOWN + 1,
        fill: "recent",
      }),
    );
  }
  const key = ` ${wordKey(params.label)} `;
  const found = await searchItems(owner, {
    query: params.label,
    limit: SEARCHED,
  });
  return answer(
    found.filter((hit) =>
      ` ${wordKey(`${hit.title} ${hit.text}`)} `.includes(key),
    ),
  );
}
