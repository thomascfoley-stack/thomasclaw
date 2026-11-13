// Which graph the explorer shows: the user's own, a shared space they are in
// (the company brain is one of those), or what their Ultra Agent runs found.
// Kept in the URL as ?scope=me | space:<id> | ultra so a view can be linked.
// A space id is only a request: the server checks membership on every read.

export type GraphScope =
  | { kind: "me" }
  | { kind: "space"; spaceId: string }
  | { kind: "ultra" };

export const MY_SCOPE = "me";
export const ULTRA_SCOPE = "ultra";

const SPACE_PREFIX = "space:";
const SPACE_ID = /^[A-Za-z0-9_-]{1,100}$/;

export function parseGraphScope(param: string | null | undefined): GraphScope {
  if (param === ULTRA_SCOPE) return { kind: "ultra" };
  if (!param?.startsWith(SPACE_PREFIX)) return { kind: "me" };
  const spaceId = param.slice(SPACE_PREFIX.length);
  return SPACE_ID.test(spaceId) ? { kind: "space", spaceId } : { kind: "me" };
}

export function graphScopeParam(scope: GraphScope): string {
  if (scope.kind === "space") return `${SPACE_PREFIX}${scope.spaceId}`;
  return scope.kind === "ultra" ? ULTRA_SCOPE : MY_SCOPE;
}

// What the graph and entity queries take for a scope. Each scope is its own
// query key, so one scope's cached graph is never shown under another.
export function graphScopeInput(scope: GraphScope): {
  spaceId?: string;
  ultra?: true;
} {
  if (scope.kind === "space") return { spaceId: scope.spaceId };
  return scope.kind === "ultra" ? { ultra: true } : {};
}

// The page's query string with the scope set. "My graph" is the default and
// leaves no parameter behind; any other scope drops ?view=, since the
// Memories tab is personal.
export function graphScopeQuery(search: string, scope: GraphScope): string {
  const params = new URLSearchParams(search);
  if (scope.kind === "me") {
    params.delete("scope");
  } else {
    params.set("scope", graphScopeParam(scope));
    params.delete("view");
  }
  return params.toString();
}
