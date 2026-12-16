import "server-only";
import { hydraQuery, isHydraConfigured } from "~/server/clients/hydradb";
import { searchItems, spaceOwner } from "~/server/memory";
import { spaceCollection, type SpaceMembership } from "./access";
import { sourceLine } from "./documents";

// Search over a space's memory, every hit labelled with where it came from.
// Only reachable through a membership (spaceCollection takes nothing else).

export type SpaceSearchHit = {
  text: string;
  title: string | null;
  relevance: number | null;
  at: string | null;
  from: {
    owner: string;
    bot: string | null;
    via: string | null;
    kind: string;
  };
};

function fromTags(tags: Record<string, string>): SpaceSearchHit["from"] {
  const tag = (value: string | undefined): string | null =>
    value && value.length > 0 ? value : null;
  return {
    owner: tag(tags.ownerName) ?? "a member",
    bot: tag(tags.bot),
    via: tag(tags.via),
    kind: (tag(tags.entity) ?? "space_share").replace(/^space_/, ""),
  };
}

export async function searchSpace(params: {
  membership: SpaceMembership;
  query: string;
  maxResults?: number;
  mode?: "fast" | "thinking";
  // How many of a long item's best passages the built-in memory returns. A
  // model that answers from them wants a few, a card only the best.
  passages?: number;
}): Promise<SpaceSearchHit[]> {
  const limit = params.maxResults ?? 8;
  if (!isHydraConfigured()) {
    const hits = await searchItems(spaceOwner(params.membership.space.id), {
      query: params.query,
      kind: "document",
      limit,
      passages: params.passages ?? 3,
    });
    return hits.map((hit) => {
      const from = fromTags(hit.metadata);
      return {
        // `from` says the same.
        text: hit.text.replace(sourceLine(from.kind, hit.metadata), "").trim(),
        title: hit.title,
        relevance: hit.relevance,
        at: hit.at.toISOString(),
        from,
      };
    });
  }
  const { hits } = await hydraQuery({
    query: params.query,
    type: "knowledge",
    maxResults: limit,
    collection: spaceCollection(params.membership),
    ...(params.mode ? { mode: params.mode } : {}),
  });
  return hits.map((hit) => ({
    text: hit.content,
    title: hit.title ?? null,
    relevance: hit.relevance ?? null,
    at: hit.updatedAt ?? null,
    from: fromTags(hit.metadata ?? {}),
  }));
}
