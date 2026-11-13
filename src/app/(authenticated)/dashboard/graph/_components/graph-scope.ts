// Which graph the explorer shows: the user's own, or a shared space they are
// in (the company brain is one of those). Kept in the URL as
// ?scope=me | space:<id> so a view can be linked. The id is only a request:
// the server checks membership on every read.

export type GraphScope = { kind: "me" } | { kind: "space"; spaceId: string };

export const MY_SCOPE = "me";

const SPACE_PREFIX = "space:";
const SPACE_ID = /^[A-Za-z0-9_-]{1,100}$/;

export function parseGraphScope(param: string | null | undefined): GraphScope {
  if (!param?.startsWith(SPACE_PREFIX)) return { kind: "me" };
  const spaceId = param.slice(SPACE_PREFIX.length);
  return SPACE_ID.test(spaceId) ? { kind: "space", spaceId } : { kind: "me" };
}

export function graphScopeParam(scope: GraphScope): string {
  return scope.kind === "space" ? `${SPACE_PREFIX}${scope.spaceId}` : MY_SCOPE;
}

// The page's query string with the scope set. "My graph" is the default and
// leaves no parameter behind; a space scope drops ?view=, since the Memories
// tab is personal.
export function graphScopeQuery(search: string, scope: GraphScope): string {
  const params = new URLSearchParams(search);
  if (scope.kind === "space") {
    params.set("scope", graphScopeParam(scope));
    params.delete("view");
  } else {
    params.delete("scope");
  }
  return params.toString();
}
