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
  const str = (key: string): string | null => {
    const v = (m as Record<string, string | undefined>)[key];
    return typeof v === "string" && v ? v : null;
  };
  return {
    text: hit.content,
    title: hit.title ?? null,
    relevance: hit.relevance ?? null,
    at: hit.updatedAt ?? null,
    from: {
      owner: str("ownerName") ?? str("owner") ?? "a member",
      bot: str("bot"),
      via: str("via"),
      kind: (str("entity") ?? "space_share").replace(/^space_/, ""),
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
