import "server-only";
import { hydraQuery, type HydraSearchHit } from "~/server/clients/hydradb";
import { spaceCollection, type SpaceMembership } from "./access";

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

function hitFrom(hit: HydraSearchHit): SpaceSearchHit {
  const m = hit.metadata ?? {};
  const tag = (value: string | undefined): string | null =>
    value && value.length > 0 ? value : null;
  return {
    text: hit.content,
    title: hit.title ?? null,
    relevance: hit.relevance ?? null,
    at: hit.updatedAt ?? null,
    from: {
      owner: tag(m.ownerName) ?? tag(m.owner) ?? "a member",
      bot: tag(m.bot),
      via: tag(m.via),
      kind: (tag(m.entity) ?? "space_share").replace(/^space_/, ""),
    },
  };
}

export async function searchSpace(params: {
  membership: SpaceMembership;
  query: string;
  maxResults?: number;
  mode?: "fast" | "thinking";
}): Promise<SpaceSearchHit[]> {
  const { hits } = await hydraQuery({
    query: params.query,
    type: "knowledge",
    maxResults: params.maxResults ?? 8,
    collection: spaceCollection(params.membership),
    ...(params.mode ? { mode: params.mode } : {}),
  });
  return hits.map(hitFrom);
}
