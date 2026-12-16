"use client";

import { useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { Brain, Network } from "lucide-react";
import { trpc } from "~/clients/trpc";
import { ErrorBoundary } from "~/components/core/error-boundary";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { MemoryList } from "../../settings/_components/memory-list";
import { GraphScopePicker } from "./graph-scope-picker";
import {
  graphScopeParam,
  graphScopeQuery,
  parseGraphScope,
  type GraphScope,
} from "./graph-scope";
import { MemoryGraphView } from "./memory-graph-view";

// The context graph, on its own page in the navigation: the entity graph to
// explore, and the stored memories to read and prune. The scope (?scope=) is
// whose graph: the user's own, a shared space they are in, or what their
// Ultra Agent runs found.
export function MemoryExplorer() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const scope = parseGraphScope(searchParams.get("scope"));
  const personal = scope.kind === "me";
  // The picker keeps this list fresh; here it only says whether the space
  // on screen is the company's.
  const { data: spaces } = trpc.office.spaces.list.useQuery(undefined, {
    staleTime: 30_000,
  });
  const company =
    scope.kind === "space" &&
    (spaces ?? []).some((s) => s.id === scope.spaceId && s.company);
  const [tab, setTab] = useState(
    searchParams.get("view") === "memories" ? "memories" : "graph",
  );

  const setScope = (next: GraphScope) => {
    const query = graphScopeQuery(searchParams.toString(), next);
    // Only the search param changes, so skip the server round trip (as the
    // Settings tabs do); useSearchParams follows the history entry.
    window.history.replaceState(
      null,
      "",
      query ? `${pathname}?${query}` : pathname,
    );
    if (next.kind !== "me") setTab("graph");
  };

  return (
    <Tabs
      value={personal ? tab : "graph"}
      onValueChange={setTab}
      className="flex h-full min-h-0 flex-col gap-0"
    >
      <header className="border-border flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-3 md:px-6">
        {/* On phones the title keeps its width, so the tabs wrap below. */}
        <div className="min-w-max flex-1 sm:min-w-0">
          <h1 className="font-heading text-foreground text-lg font-semibold tracking-tight md:text-xl">
            Context graph
          </h1>
          <p className="text-muted-foreground hidden text-sm sm:block">
            {company
              ? "What the company knows, and who added it."
              : scope.kind === "space"
                ? "What this space knows, and where it learned it."
                : scope.kind === "ultra"
                  ? "What your Ultra Agent runs found, and which run found it."
                  : "What your agent knows, and where it learned it."}
          </p>
        </div>
        <GraphScopePicker scope={scope} onChange={setScope} />
        <TabsList>
          <TabsTrigger value="graph">
            <Network className="size-4" />
            Graph
          </TabsTrigger>
          <TabsTrigger value="memories" disabled={!personal}>
            <Brain className="size-4" />
            Memories
          </TabsTrigger>
        </TabsList>
        {!personal && (
          <p className="text-muted-foreground w-full text-xs">
            {scope.kind === "ultra"
              ? "Ultra Agent findings are separate from your memories."
              : "Memories are personal. Switch to My graph to see them."}
          </p>
        )}
      </header>

      <TabsContent value="graph" className="flex min-h-0 flex-1 flex-col">
        <ErrorBoundary key={graphScopeParam(scope)}>
          <MemoryGraphView
            scope={scope}
            onOpenMemories={() => setTab("memories")}
          />
        </ErrorBoundary>
      </TabsContent>
      <TabsContent value="memories" className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl p-4 md:p-6">
          <ErrorBoundary>
            <MemoryList />
          </ErrorBoundary>
        </div>
      </TabsContent>
    </Tabs>
  );
}
