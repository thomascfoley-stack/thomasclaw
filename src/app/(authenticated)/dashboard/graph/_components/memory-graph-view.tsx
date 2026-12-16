"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { KeyRound, Network, TriangleAlert, Zap } from "lucide-react";
import { Button } from "~/components/ui/button";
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
import { AddKnowledgeDialog } from "../../_components/add-knowledge-dialog";
import { settingsHref } from "../../settings/_components/settings-tabs";
import {
  OTHER_DOT_CLASS,
  typeColorIndex,
  typeDotClass,
  typeHex,
} from "./graph-colors";
import {
  formatCount,
  indexGraph,
  visibleSubgraph,
  type GraphNode,
} from "./graph-model";
import { graphScopeInput, type GraphScope } from "./graph-scope";
import { GraphViewModeSwitch } from "./graph-view-mode";
import type { GraphCanvasHandle } from "./memory-graph-canvas";
import { MemoryEntityPanel } from "./memory-entity-panel";
import { MemoryEntitySearch } from "./memory-entity-search";
import { MemoryGraphFilters } from "./memory-graph-filters";
import { MemoryGraphLegend } from "./memory-graph-legend";
import { MemoryGraphOverview } from "./memory-graph-overview";
import { MemoryGraphTooltip } from "./memory-graph-tooltip";
import { MemoryGraphViewSkeleton } from "./memory-graph-view.skeleton";
import { MemoryGraphZoom } from "./memory-graph-zoom";
import { MemoryItemPanel } from "./memory-item-panel";
import { SpaceHint } from "./space-hint";
import {
  applyRunFilter,
  withFilteredDegree,
  NO_RUN_FILTER,
  runFilterCount,
  sessionsOfRun,
  type UltraRunFilter,
} from "./ultra-run-filter";
import { UltraRunFilters } from "./ultra-run-filters";
import { useGraphPalette } from "./use-graph-palette";
import { useGraphViewMode } from "./use-graph-view-mode";

// WebGL needs the browser; the canvas never renders on the server.
const MemoryGraphCanvas = dynamic(
  () => import("./memory-graph-canvas").then((m) => m.MemoryGraphCanvas),
  { ssr: false },
);
const MemoryGraphSpace = dynamic(
  () => import("./memory-graph-space").then((m) => m.MemoryGraphSpace),
  { ssr: false },
);

const FIRST_PASS = 400;
const FULL_PASS = 4000;
const DEFAULT_LIMIT = 150;
const MOBILE_LIMIT = 75;
const OVERVIEW_TOP = 12;
const HYDRA_KEY_HREF = settingsHref("models", "hydradb-key");

// The memory explorer's graph tab: HydraDB's entities and links, or without one
// what is saved here and the words it shares (data.builtIn), drawn with the
// strongest first, filterable, searchable, and explained in a side panel.
// Unlike the agent's recall, a HydraDB failure here is shown, not swallowed.
export function MemoryGraphView({
  scope,
  onOpenMemories,
}: {
  scope: GraphScope;
  onOpenMemories: () => void;
}) {
  const ultra = scope.kind === "ultra";
  const scopeInput = graphScopeInput(scope);
  const isMobile = useIsMobile();
  const palette = useGraphPalette();
  const [viewMode, setViewMode] = useGraphViewMode();
  const [explored, setExplored] = useState(false);
  const canvasRef = useRef<GraphCanvasHandle>(null);
  const asideRef = useRef<HTMLElement>(null);
  // Two passes. HydraDB takes about 15 s for a few hundred relation groups
  // and most of a minute for a few thousand, so asking for everything at
  // once left the page on a skeleton and then on an error. The first pass
  // draws the newest part; the second swaps in the rest when it arrives. The
  // built-in graph comes whole, and quickly enough to never show an old one.
  const first = trpc.trustclaw.getHydraGraph.useQuery(
    { limit: FIRST_PASS, ...scopeInput },
    {
      staleTime: (query) => (query.state.data?.builtIn ? 0 : 5 * 60_000),
    },
  );
  const full = trpc.trustclaw.getHydraGraph.useQuery(
    { limit: FULL_PASS, ...scopeInput },
    {
      staleTime: 5 * 60_000,
      enabled:
        first.data?.status === "ok" &&
        first.data.truncated &&
        !first.data.builtIn,
      retry: false,
    },
  );
  const fullReady = full.data?.status === "ok";
  const data = fullReady ? full.data : first.data;
  const builtIn = data?.builtIn ?? false;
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
  const [runFilter, setRunFilter] = useState<UltraRunFilter>(NO_RUN_FILTER);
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

  const allNodes = useMemo(() => data?.nodes ?? [], [data]);
  const allEdges = useMemo(() => data?.edges ?? [], [data]);
  // The Ultra Agent scope's run, session and date filter narrows the graph
  // first; kinds, sources, the limit and entity search then work on what is
  // left.
  const runFiltered = ultra && runFilterCount(runFilter) > 0;
  const { nodes, edges } = useMemo(() => {
    const kept = applyRunFilter(
      allNodes,
      allEdges,
      ultra ? runFilter : NO_RUN_FILTER,
    );
    // Under a run filter an entity's link count is its links inside the
    // filter, so the side panel ranks by what the chosen run found.
    return runFiltered ? withFilteredDegree(kept.nodes, kept.edges) : kept;
  }, [allNodes, allEdges, ultra, runFilter, runFiltered]);
  const shownTotals = useMemo(
    () =>
      runFiltered && data
        ? {
            entities: nodes.length,
            relations: edges.length,
            evidence: edges.reduce((sum, edge) => sum + edge.weight, 0),
          }
        : data?.totals,
    [runFiltered, data, nodes, edges],
  );
  const runSessions = useMemo(
    () =>
      runFilter.run === null
        ? []
        : sessionsOfRun([...allNodes, ...allEdges], runFilter.run),
    [allNodes, allEdges, runFilter.run],
  );
  const index = useMemo(() => indexGraph(nodes, edges), [nodes, edges]);
  const colorIndex = useMemo(() => typeColorIndex(data?.types ?? []), [data]);
  // The kinds without a colour of their own share one and a name.
  const restLabel = useMemo(() => {
    const rest = (data?.types ?? []).filter((t) => !colorIndex.has(t.type));
    return rest.length > 1 ? "other" : rest[0]?.type;
  }, [data, colorIndex]);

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

  // In 3D each kind the legend names is a cloud of its own, and everything
  // else shares one.
  const groupOf = useCallback(
    (node: GraphNode) => (colorIndex.has(node.type) ? node.type : "other"),
    [colorIndex],
  );
  const spaceGroups = useMemo(() => {
    if (!palette) return [];
    const named = [...colorIndex.keys()].map((type) => ({
      key: type,
      label: type.charAt(0).toUpperCase() + type.slice(1),
      color: typeHex(colorIndex, palette, type),
    }));
    return restLabel
      ? [
          ...named,
          {
            key: "other",
            label: restLabel.charAt(0).toUpperCase() + restLabel.slice(1),
            color: palette.mutedForeground,
          },
        ]
      : named;
  }, [colorIndex, palette, restLabel]);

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
    setRunFilter(NO_RUN_FILTER);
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

  if (data.status === "no_key") {
    return (
      <div className="p-4">
        <EmptyState
          icon={KeyRound}
          title="Add your HydraDB API key"
          description="Add your HydraDB API key to see what your Ultra Agent runs found."
          action={
            <Button asChild variant="outline" className="h-11 sm:h-8">
              <Link href={HYDRA_KEY_HREF}>Add your key</Link>
            </Button>
          }
        />
      </div>
    );
  }

  if (data.status === "disabled") {
    return (
      <div className="p-4">
        <EmptyState
          icon={Network}
          title="Shared spaces have no graph here"
          description="Your own graph has what you and your agents saved."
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
              {ultra
                ? "HydraDB didn't answer with your key"
                : "Memory isn't answering right now"}
            </p>
            <p className="text-muted-foreground text-sm break-words">
              {data.message}
            </p>
            <p className="text-muted-foreground text-xs">
              {ultra ? (
                <>
                  Check the key and database in{" "}
                  <Link
                    href={HYDRA_KEY_HREF}
                    className="text-foreground underline underline-offset-4"
                  >
                    Settings
                  </Link>
                  .
                </>
              ) : (
                "Your agent keeps answering, but nothing new reaches memory until this is fixed."
              )}
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (allNodes.length === 0 && builtIn) {
    return (
      <div className="p-4">
        <EmptyState
          icon={Network}
          title={
            data.totals.evidence === 0 ? "Nothing saved yet" : "No links yet"
          }
          description="This page draws what your agent remembers: your memories and files, who saved them, and the words they have in common."
          action={<AddKnowledgeDialog label="Add a file or link" />}
        />
      </div>
    );
  }
  if (allNodes.length === 0) {
    return (
      <div className="p-4">
        <EmptyState
          icon={ultra ? Zap : Network}
          title={ultra ? "No Ultra Agent runs yet" : "No connections yet"}
          description={
            ultra
              ? "No Ultra Agent runs yet. Findings from every run land here."
              : scope.kind === "space"
                ? "As members share notes, bot reports and sources with this space, the people, companies and topics in them show up here."
                : "As your agent remembers things and your sources import, the people, companies and topics in them show up here."
          }
        />
      </div>
    );
  }

  const selectedNode = selected ? index.byId.get(selected) : undefined;
  const hoverNode = hover ? index.byId.get(hover.id) : undefined;
  const topNodes = visibleNodes.slice(0, OVERVIEW_TOP);
  const panel = !selectedNode ? null : builtIn ? (
    <MemoryItemPanel
      key={selectedNode.id}
      node={selectedNode}
      index={index}
      dotClassOf={dotClassOf}
      bucketLabels={bucketLabels}
      onPick={pick}
      onClose={() => setSelected(null)}
    />
  ) : (
    <MemoryEntityPanel
      key={selectedNode.id}
      node={selectedNode}
      index={index}
      dotClassOf={dotClassOf}
      bucketLabels={bucketLabels}
      scope={scope}
      onPick={pick}
      onClose={() => setSelected(null)}
    />
  );
  const legendEntries = [
    ...[...colorIndex.keys()].map((type) => ({
      type,
      dotClass: typeDotClass(colorIndex, type),
    })),
    ...(restLabel ? [{ type: restLabel, dotClass: OTHER_DOT_CLASS }] : []),
  ];
  const totals = shownTotals ?? data.totals;
  const newestOnly = builtIn && data.truncated;
  const stats = builtIn
    ? [
        { label: "Saved", value: totals.evidence },
        { label: "Links", value: totals.relations },
        {
          label: "Shared words",
          value: data.types.find((t) => t.type === "shared word")?.count ?? 0,
        },
      ]
    : [
        { label: "Entities", value: totals.entities },
        { label: "Links", value: totals.relations },
        { label: "Evidence", value: totals.evidence },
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
            {viewMode === "space" ? (
              <MemoryGraphSpace
                ref={canvasRef}
                nodes={visibleNodes}
                edges={visible.edges}
                maxWeight={index.maxWeight}
                colorOf={colorOf}
                groupOf={groupOf}
                groups={spaceGroups}
                palette={palette}
                selected={selected}
                focusRequest={focusRequest}
                onSelect={select}
                onHover={setHover}
                onExplore={() => setExplored(true)}
                onUnsupported={() => setViewMode("flat")}
              />
            ) : (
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
            )}
          </ErrorBoundary>
        )}

        <div className="pointer-events-none absolute inset-x-0 top-0 flex flex-col gap-2 p-3 sm:flex-row sm:items-start">
          <div className="pointer-events-auto flex w-full gap-2 sm:w-auto">
            <MemoryEntitySearch
              nodes={nodes}
              builtIn={builtIn}
              dotClassOf={dotClassOf}
              onPick={pick}
              onSearchAll={newestOnly ? onOpenMemories : undefined}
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
            {ultra && (
              <UltraRunFilters
                runs={data.runs ?? []}
                sessions={runSessions}
                filter={runFilter}
                onChange={setRunFilter}
              />
            )}
          </div>
          {runFiltered && (
            <p
              role="status"
              className="border-border bg-popover text-muted-foreground pointer-events-auto w-fit rounded-lg border px-2.5 py-1.5 text-xs tabular-nums shadow-sm sm:py-2"
            >
              {formatCount(edges.length)} of {formatCount(allEdges.length)}{" "}
              relations
            </p>
          )}
        </div>

        {(full.isFetching || fullFailed) && (
          <div
            role="status"
            className={`border-border bg-popover text-muted-foreground absolute left-3 flex max-w-[calc(100%-1.5rem)] items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs shadow-sm sm:top-3 sm:right-3 sm:left-auto ${
              runFiltered ? "top-28" : ultra ? "top-[4.25rem]" : "top-14"
            }`}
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
            builtIn={builtIn}
          />
        </div>

        {viewMode === "space" && !explored && visibleNodes.length > 0 && (
          <div className="pointer-events-none absolute inset-x-3 bottom-16 flex justify-center">
            <SpaceHint />
          </div>
        )}

        <div className="absolute right-3 bottom-3 flex flex-col items-end gap-2">
          <GraphViewModeSwitch
            mode={viewMode}
            onChange={(mode) => {
              setHover(null);
              setViewMode(mode);
            }}
          />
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
            builtIn={builtIn}
          />
        )}

        {visibleNodes.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center p-6">
            <EmptyState
              title="Nothing matches these filters"
              description={
                runFiltered
                  ? "Widen the run, session or dates, turn a kind or source back on, or reset the view."
                  : "Turn a kind or source back on, or reset the view."
              }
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
            stats={stats}
            sources={data.sources}
            newestOnly={newestOnly ? totals.evidence : null}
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
              {selectedNode?.label ?? "Details"}
            </SheetTitle>
            <SheetDescription className="sr-only">
              What links to it and where it is mentioned
            </SheetDescription>
            {panel}
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}
