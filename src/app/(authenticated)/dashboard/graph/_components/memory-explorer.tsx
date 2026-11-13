"use client";

import { useSearchParams } from "next/navigation";
import { Brain, Network } from "lucide-react";
import { ErrorBoundary } from "~/components/core/error-boundary";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { MemoryList } from "../../settings/_components/memory-list";
import { MemoryGraphView } from "./memory-graph-view";

// The context graph, on its own page in the navigation: the entity graph to
// explore, and the stored memories to read and prune.
export function MemoryExplorer() {
  const view = useSearchParams().get("view");
  return (
    <Tabs
      defaultValue={view === "memories" ? "memories" : "graph"}
      className="flex h-full min-h-0 flex-col gap-0"
    >
      <header className="border-border flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-3 md:px-6">
        <div className="min-w-0 flex-1">
          <h1 className="font-heading text-foreground text-lg font-semibold tracking-tight md:text-xl">
            Context graph
          </h1>
          <p className="text-muted-foreground hidden text-sm sm:block">
            What your agent knows, and where it learned it.
          </p>
        </div>
        <TabsList>
          <TabsTrigger value="graph">
            <Network className="size-4" />
            Graph
          </TabsTrigger>
          <TabsTrigger value="memories">
            <Brain className="size-4" />
            Memories
          </TabsTrigger>
        </TabsList>
      </header>

      <TabsContent value="graph" className="flex min-h-0 flex-1 flex-col">
        <ErrorBoundary>
          <MemoryGraphView />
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
