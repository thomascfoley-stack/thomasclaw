"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Network, TriangleAlert } from "lucide-react";
import { Spinner } from "~/components/ui/spinner";
import { trpc } from "~/clients/trpc";
import { EmptyState } from "~/components/core/empty-state";
import { ErrorBoundary } from "~/components/core/error-boundary";
import { ErrorDisplay } from "~/components/core/error-display";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "~/components/ui/sheet";
import { useIsMobile } from "~/lib/use-is-mobile";
import type { MemorySourceKind } from "~/server/api/routers/trustclaw/getHydraGraph.schema";
import { typeColorIndex, typeDotClass, typeHex } from "./graph-colors";
import { indexGraph, visibleSubgraph, type GraphNode } from "./graph-model";
import type { GraphCanvasHandle } from "./memory-graph-canvas";
import { MemoryEntityPanel } from "./memory-entity-panel";
import { MemoryEntitySearch } from "./memory-entity-search";
import { MemoryGraphFilters } from "./memory-graph-filters";
import { MemoryGraphLegend } from "./memory-graph-legend";
import { MemoryGraphOverview } from "./memory-graph-overview";
import { MemoryGraphTooltip } from "./memory-graph-tooltip";
import { MemoryGraphViewSkeleton } from "./memory-graph-view.skeleton";
import { MemoryGraphZoom } from "./memory-graph-zoom";
import { useGraphPalette } from "./use-graph-palette";

// WebGL needs the browser; the canvas never renders on the server.
const MemoryGraphCanvas = dynamic(
  () => import("./memory-graph-canvas").then((m) => m.MemoryGraphCanvas),
  { ssr: false },
);

const FIRST_PASS = 400;
const FULL_PASS = 4000;
const DEFAULT_LIMIT = 150;
const MOBILE_LIMIT = 75;
const OVERVIEW_TOP = 12;

// The memory explorer's graph tab: HydraDB's entities and links, drawn with
// the strongest first, filterable, searchable, and explained in a side panel.
// Unlike the agent's recall, a HydraDB failure here is shown, not swallowed.
export function MemoryGraphView({ spaceId }: { spaceId?: string }) {
  const isMobile = useIsMobile();
  const palette = useGraphPalette();
  const canvasRef = useRef<GraphCanvasHandle>(null);
  const asideRef = useRef<HTMLElement>(null);
  // Two passes. HydraDB takes about 15 s for a few hundred relation groups
  // and most of a minute for a few thousand, so asking for everything at
  // once left the page on a skeleton and then on an error. The first pass
  // draws the newest part; the second swaps in the rest when it arrives.
  const first = trpc.trustclaw.getHydraGraph.useQuery(
    { limit: FIRST_PASS, ...(spaceId ? { spaceId } : {}) },
    { staleTime: 5 * 60_000 },
  );
  const full = trpc.trustclaw.getHydraGraph.useQuery(
    { limit: FULL_PASS, ...(spaceId ? { spaceId } : {}) },
    {
      staleTime: 5 * 60_000,
      enabled: first.data?.status === "ok" && first.data.truncated,
      retry: false,
    },
  );
  const fullReady = full.data?.status === "ok";
  const data = fullReady ? full.data : first.data;
  const { isLoading, error, refetch } = first;
  const fullFailed =
    !fullReady && (full.isError || full.data?.status === "error");
  const { data: bucketData } = trpc.trustclaw.getBuckets.useQuery();
  const bucketLabels = useMemo(
    () => new Map((bucketData?.buckets ?? []).map((b) => [b.slug, b.label])),
    [bucketData],
  );

  const [limit, setLimit] = useState<number | null | undefined>(undefined);
  const [types, setTypes] = useState<Set<string> | null>(null);
  const [sources, setSources] = useState<Set<MemorySourceKind> | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [pinned, setPinned] = useState<Set<string>>(() => new Set());
  const [hover, setHover] = useState<{
    id: string;
    x: number;
    y: number;
  } | null>(null);
  const [focusRequest, setFocusRequest] = useState<{
    id: string;
    nonce: number;
  } | null>(null);
  const effectiveLimit =
    limit === undefined ? (isMobile ? MOBILE_LIMIT : DEFAULT_LIMIT) : limit;

  const nodes = useMemo(() => data?.nodes ?? [], [data]);
  const edges = useMemo(() => data?.edges ?? [], [data]);
  const index = useMemo(() => indexGraph(nodes, edges), [nodes, edges]);
  const colorIndex = useMemo(() => typeColorIndex(data?.types ?? []), [data]);

  const visible = useMemo(
    () =>
      visibleSubgraph(
        nodes,
        index,
        { types, sources, limit: effectiveLimit },
        pinned,
      ),
    [nodes, index, types, sources, effectiveLimit, pinned],
  );
  const visibleNodes = useMemo(
    () => nodes.filter((n) => visible.nodeIds.has(n.id)),
    [nodes, visible],
  );

  const dotClassOf = useCallback(
    (node: GraphNode) => typeDotClass(colorIndex, node.type),
    [colorIndex],
  );
  const colorOf = useCallback(
    (node: GraphNode) =>
      palette ? typeHex(colorIndex, palette, node.type) : "#888888",
    [colorIndex, palette],
  );

  const select = useCallback((id: string | null) => {
    setSelected(id);
    if (id) setPinned((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
  }, []);
  const pick = useCallback(
    (id: string) => {
      select(id);
      setFocusRequest((prev) => ({ id, nonce: (prev?.nonce ?? 0) + 1 }));
    },
    [select],
  );
  const reset = () => {
    setSelected(null);
    setPinned(new Set());
    setTypes(null);
    setSources(null);
    setLimit(undefined);
    canvasRef.current?.fit();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelected(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // A newly opened entity starts at its header, not where the last one was
  // scrolled to.
  useEffect(() => {
    asideRef.current?.scrollTo({ top: 0 });
  }, [selected]);

  if (error) {
    return (
      <div className="p-4">
        <ErrorDisplay
          message={error.message || "Failed to load the memory graph"}
          retryText="Try again"
          onRetry={() => void refetch()}
        />
      </div>
    );
  }
  if (isLoading || !data) return <MemoryGraphViewSkeleton />;

  if (data.status === "disabled") {
    return (
      <div className="p-4">
        <EmptyState
          icon={Network}
          title="The memory graph is off"
          description="Set HYDRADB_API_KEY and HYDRADB_DATABASE to turn on the HydraDB context layer."
        />
      </div>
    );
  }

  // Configured but unreachable: the case the agent's own recall hides on
  // purpose, so it is loud here.
  if (data.status === "error") {
    return (
      <div className="p-4">
        <div
          role="alert"
          className="border-destructive/40 bg-destructive/5 flex items-start gap-2 rounded-lg border p-3"
        >
          <TriangleAlert
            className="text-destructive mt-0.5 size-4 shrink-0"
            aria-hidden="true"
          />
          <div className="min-w-0 space-y-1">
            <p className="text-foreground text-sm font-medium">
              HydraDB is configured but not answering
            </p>
            <p className="text-muted-foreground text-sm break-words">
              {data.message}
            </p>
            <p className="text-muted-foreground text-xs">
              Your agent keeps answering, but nothing new reaches the context
              layer until this is fixed.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (nodes.length === 0) {
    return (
      <div className="p-4">
        <EmptyState
          icon={Network}
          title="No connections yet"
          description={
            spaceId
              ? "HydraDB is connected. As members share notes, bot reports and sources with this space, the people, companies and topics in them show up here."
              : "HydraDB is connected. As your agent remembers things and your sources import, the people, companies and topics in them show up here."
          }
        />
      </div>
    );
  }

  const selectedNode = selected ? index.byId.get(selected) : undefined;
  const hoverNode = hover ? index.byId.get(hover.id) : undefined;
  const topNodes = visibleNodes.slice(0, OVERVIEW_TOP);
  const panel = selectedNode ? (
    <MemoryEntityPanel
      key={selectedNode.id}
      node={selectedNode}
      index={index}
      dotClassOf={dotClassOf}
      bucketLabels={bucketLabels}
      spaceId={spaceId}
      onPick={pick}
      onClose={() => setSelected(null)}
    />
  ) : null;
  const legendEntries = [
    ...[...colorIndex.keys()].map((type) => ({
      type,
      dotClass: typeDotClass(colorIndex, type),
    })),
    ...(data.types.some((t) => !colorIndex.has(t.type))
      ? [{ type: "other", dotClass: typeDotClass(colorIndex, "other") }]
      : []),
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
      <div className="bg-muted/20 relative h-[62dvh] min-h-80 shrink-0 overflow-hidden lg:h-auto lg:min-h-0 lg:flex-1">
        {palette && (
          <ErrorBoundary
            fallback={
              <p className="text-muted-foreground p-4 text-sm">
                The graph couldn&apos;t be drawn in this browser.
              </p>
            }
          >
            <MemoryGraphCanvas
              ref={canvasRef}
              nodes={visibleNodes}
              edges={visible.edges}
              maxWeight={index.maxWeight}
              colorOf={colorOf}
              palette={palette}
              selected={selected}
              focusRequest={focusRequest}
              onSelect={select}
              onHover={setHover}
            />
          </ErrorBoundary>
        )}

        <div className="pointer-events-none absolute inset-x-0 top-0 flex flex-col gap-2 p-3 sm:flex-row sm:items-start">
          <div className="pointer-events-auto flex w-full gap-2 sm:w-auto">
            <MemoryEntitySearch
              nodes={nodes}
              dotClassOf={dotClassOf}
              onPick={pick}
            />
            <MemoryGraphFilters
              types={data.types}
              sources={data.sources}
              typeFilter={types}
              sourceFilter={sources}
              limit={effectiveLimit}
              dotClassOf={(type) => typeDotClass(colorIndex, type)}
              onTypes={setTypes}
              onSources={setSources}
              onLimit={setLimit}
            />
          </div>
        </div>

        {(full.isFetching || fullFailed) && (
          <div
            role="status"
            className="border-border bg-popover text-muted-foreground absolute top-14 left-3 flex max-w-[calc(100%-1.5rem)] items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs shadow-sm sm:top-3 sm:right-3 sm:left-auto"
          >
            {full.isFetching ? (
              <>
                <Spinner className="size-3" />
                Showing the newest part. Loading the rest...
              </>
            ) : (
              <>
                Showing the newest part. The rest took too long to load.
                <button
                  type="button"
                  onClick={() => void full.refetch()}
                  className="text-primary font-medium hover:underline"
                >
                  Try again
                </button>
              </>
            )}
          </div>
        )}

        <div className="pointer-events-none absolute bottom-3 left-3">
          <MemoryGraphLegend
            entries={legendEntries}
            shown={visibleNodes.length}
            total={data.totals.entities}
            links={visible.edges.length}
            truncated={data.truncated}
          />
        </div>

        <div className="absolute right-3 bottom-3">
          <MemoryGraphZoom
            onZoomIn={() => canvasRef.current?.zoomIn()}
            onZoomOut={() => canvasRef.current?.zoomOut()}
            onFit={() => canvasRef.current?.fit()}
            onReset={reset}
          />
        </div>

        {hover && hoverNode && !isMobile && (
          <MemoryGraphTooltip
            node={hoverNode}
            x={hover.x}
            y={hover.y}
            dotClass={dotClassOf(hoverNode)}
          />
        )}

        {visibleNodes.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center p-6">
            <EmptyState
              title="Nothing matches these filters"
              description="Turn a kind or source back on, or reset the view."
              className="bg-background/90"
            />
          </div>
        )}
      </div>

      <aside
        ref={asideRef}
        className="border-border w-full overflow-y-auto border-t p-4 lg:w-[400px] lg:shrink-0 lg:border-t-0 lg:border-l lg:p-5"
      >
        {panel && !isMobile ? (
          panel
        ) : (
          <MemoryGraphOverview
            topNodes={topNodes}
            totals={data.totals}
            sources={data.sources}
            dotClassOf={dotClassOf}
            onPick={pick}
          />
        )}
      </aside>

      {isMobile && (
        <Sheet
          open={Boolean(panel)}
          onOpenChange={(open) => !open && setSelected(null)}
        >
          <SheetContent
            side="bottom"
            showCloseButton={false}
            className="bg-card max-h-[75dvh] overflow-y-auto p-4 pt-5 backdrop-blur-none"
          >
            <SheetTitle className="sr-only">
              {selectedNode?.label ?? "Entity"}
            </SheetTitle>
            <SheetDescription className="sr-only">
              Links, sources and mentions for this entity
            </SheetDescription>
            {panel}
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}
