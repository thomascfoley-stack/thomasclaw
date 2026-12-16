"use client";

import { useEffect, useImperativeHandle, useRef, type Ref } from "react";
import Graph from "graphology";
import forceAtlas2 from "graphology-layout-forceatlas2";
import Sigma from "sigma";
import type { Settings } from "sigma/settings";
import type { NodeDisplayData, PartialButFor } from "sigma/types";
import { clearArea, frameBox } from "./graph-frame";
import type { GraphEdge, GraphNode } from "./graph-model";
import { labelLeft } from "./space-labels";
import { mixHex, type GraphPalette } from "./use-graph-palette";

export interface GraphCanvasHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  fit: () => void;
}

interface NodeAttrs {
  x: number;
  y: number;
  size: number;
  label: string;
  color: string;
  dimColor: string;
  fixed?: boolean;
}

interface EdgeAttrs {
  size: number;
  color: string;
  weight: number;
}

type MemoryGraph = Graph<NodeAttrs, EdgeAttrs>;
type LabelData = PartialButFor<
  NodeDisplayData,
  "x" | "y" | "size" | "label" | "color"
>;

const MAX_LABEL_CHARS = 32;
// In focus, the entity and its strongest neighbours always get a name; the
// rest of its neighbours go through the label grid like everything else.
const FOCUS_LABELS = 12;
const FIRST_LAYOUT_ITERATIONS = 220;
const INCREMENTAL_LAYOUT_ITERATIONS = 90;
// Layout runs on the main thread in slices so the page stays responsive (the
// production CSP doesn't allow blob workers).
const FRAME_BUDGET_MS = 10;

function shortLabel(label: string): string {
  return label.length > MAX_LABEL_CHARS
    ? `${label.slice(0, MAX_LABEL_CHARS - 1)}…`
    : label;
}

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

function strongestNeighbours(
  graph: MemoryGraph,
  focus: string | null,
): Set<string> {
  if (!focus || !graph.hasNode(focus)) return new Set();
  return new Set(
    graph
      .mapEdges(focus, (_edge, attrs, source, target) => ({
        id: source === focus ? target : source,
        weight: attrs.weight,
      }))
      .sort((a, b) => b.weight - a.weight)
      .slice(0, FOCUS_LABELS)
      .map((n) => n.id),
  );
}

// Strongest entities start in the middle of a sunflower spiral; the layout
// pulls related ones together from there.
function seedPosition(id: string, rank: number): { x: number; y: number } {
  const angle = rank * 2.399963 + hash(id) * 0.3;
  const radius = 12 * Math.sqrt(rank + 1);
  return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
}

const UNMOVED = { x: 0.5, y: 0.5, angle: 0, ratio: 1 };

// The camera that shows the whole graph clear of what lies over its edges.
function overview(renderer: Sigma<NodeAttrs, EdgeAttrs>) {
  const { x, y } = renderer.getBBox();
  const at = (px: number, py: number) =>
    renderer.graphToViewport({ x: px, y: py }, { cameraState: UNMOVED });
  const from = at(x[0], y[1]);
  const to = at(x[1], y[0]);
  const middle = frameBox(
    { left: from.x, right: to.x, top: from.y, bottom: to.y },
    renderer.getDimensions(),
  );
  return {
    ...renderer.viewportToFramedGraph(middle, { cameraState: UNMOVED }),
    angle: 0,
    ratio: middle.ratio,
  };
}

// The WebGL graph: sigma draws, ForceAtlas2 lays out, and labels are thinned
// by sigma's label grid (one label per cell, biggest node wins) and by
// rendered size, so zooming in reveals more names instead of a text pile.
export function MemoryGraphCanvas({
  nodes,
  edges,
  maxWeight,
  colorOf,
  palette,
  selected,
  focusRequest,
  onSelect,
  onHover,
  ref,
}: {
  nodes: GraphNode[];
  edges: GraphEdge[];
  maxWeight: number;
  colorOf: (node: GraphNode) => string;
  palette: GraphPalette;
  selected: string | null;
  // Bumped to fly the camera to an entity (search, panel clicks).
  focusRequest: { id: string; nonce: number } | null;
  onSelect: (id: string | null) => void;
  onHover: (hover: { id: string; x: number; y: number } | null) => void;
  ref?: Ref<GraphCanvasHandle>;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const graphRef = useRef<MemoryGraph | null>(null);
  const rendererRef = useRef<Sigma<NodeAttrs, EdgeAttrs> | null>(null);
  const positionsRef = useRef(new Map<string, { x: number; y: number }>());
  const layoutRef = useRef<{ frame: number | null; remaining: number }>({
    frame: null,
    remaining: 0,
  });
  const pendingFocusRef = useRef<string | null>(null);
  // Whether the view still shows all of it, and so follows the layout, the
  // filters and the size of the page. False once somebody moves it.
  const wholeRef = useRef(true);
  const paletteRef = useRef(palette);
  const selectedRef = useRef(selected);
  const hoveredRef = useRef<string | null>(null);
  const labelledRef = useRef<{ focus: string | null; ids: Set<string> }>({
    focus: null,
    ids: new Set(),
  });
  const onSelectRef = useRef(onSelect);
  const onHoverRef = useRef(onHover);

  paletteRef.current = palette;
  onSelectRef.current = onSelect;
  onHoverRef.current = onHover;

  const flyTo = (id: string) => {
    const renderer = rendererRef.current;
    const graph = graphRef.current;
    if (!renderer || !graph?.hasNode(id)) return;
    const display = renderer.getNodeDisplayData(id);
    if (!display) return;
    wholeRef.current = false;
    const camera = renderer.getCamera();
    void camera.animate(
      { x: display.x, y: display.y, ratio: Math.min(camera.ratio, 0.55) },
      { duration: 450 },
    );
  };

  useImperativeHandle(ref, () => ({
    zoomIn: () => {
      wholeRef.current = false;
      void rendererRef.current?.getCamera().animatedZoom({ duration: 250 });
    },
    zoomOut: () => {
      wholeRef.current = false;
      void rendererRef.current?.getCamera().animatedUnzoom({ duration: 250 });
    },
    fit: () => {
      const renderer = rendererRef.current;
      if (!renderer) return;
      renderer.setCustomBBox(null);
      renderer.refresh();
      wholeRef.current = true;
      void renderer.getCamera().animate(overview(renderer), { duration: 350 });
    },
  }));

  // One sigma for the component's life; data changes are diffed into it.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const graph: MemoryGraph = new Graph<NodeAttrs, EdgeAttrs>({
      type: "undirected",
    });
    graphRef.current = graph;

    const drawLabel = (
      context: CanvasRenderingContext2D,
      data: LabelData,
      settings: Settings<NodeAttrs, EdgeAttrs>,
      weight = settings.labelWeight,
    ) => {
      if (!data.label) return;
      const p = paletteRef.current;
      const size = settings.labelSize;
      context.font = `${weight} ${size}px ${settings.labelFont}`;
      const x = labelLeft(
        {
          x: data.x,
          size: data.size,
          width: context.measureText(data.label).width,
        },
        clearArea({
          width: container.clientWidth,
          height: container.clientHeight,
        }).right,
      );
      const y = data.y + size / 3;
      // A halo in the page colour keeps names readable over edges.
      context.lineWidth = 4;
      context.lineJoin = "round";
      context.strokeStyle = p.background;
      context.strokeText(data.label, x, y);
      context.fillStyle = p.foreground;
      context.fillText(data.label, x, y);
    };

    const renderer = new Sigma<NodeAttrs, EdgeAttrs>(graph, container, {
      allowInvalidContainer: true,
      renderEdgeLabels: false,
      enableEdgeEvents: false,
      zIndex: true,
      stagePadding: 32,
      minCameraRatio: 0.04,
      maxCameraRatio: 3,
      labelFont: paletteRef.current.fontFamily,
      labelSize: 12,
      labelWeight: "500",
      // One label per grid cell at rest (biggest node wins), more as you zoom
      // in; a cell is about a label wide so neighbours rarely collide.
      labelDensity: 0.5,
      labelGridCellSize: 130,
      labelRenderedSizeThreshold: 7,
      defaultDrawNodeLabel: (context, data, settings) =>
        drawLabel(context, data, settings),
      defaultDrawNodeHover: (context, data, settings) => {
        const p = paletteRef.current;
        context.beginPath();
        context.arc(data.x, data.y, data.size + 3, 0, Math.PI * 2);
        context.lineWidth = 2;
        context.strokeStyle = p.foreground;
        context.stroke();
        drawLabel(context, data, settings, "700");
      },
      nodeReducer: (id, attrs) => {
        const focus = hoveredRef.current ?? selectedRef.current;
        const out: Partial<NodeDisplayData> = { ...attrs };
        if (labelledRef.current.focus !== focus) {
          labelledRef.current = {
            focus,
            ids: strongestNeighbours(graph, focus),
          };
        }
        if (id === selectedRef.current) {
          out.highlighted = true;
          out.forceLabel = true;
          out.zIndex = 3;
        }
        if (!focus) return out;
        if (id === focus || graph.areNeighbors(id, focus)) {
          if (id === focus || labelledRef.current.ids.has(id))
            out.forceLabel = true;
          out.zIndex = Math.max(out.zIndex ?? 0, id === focus ? 2 : 1);
        } else {
          out.color = attrs.dimColor;
          out.label = null;
          out.zIndex = 0;
        }
        return out;
      },
      edgeReducer: (id, attrs) => {
        const focus = hoveredRef.current ?? selectedRef.current;
        if (!focus) return attrs;
        if (graph.hasExtremity(id, focus)) {
          return {
            ...attrs,
            color: paletteRef.current.primary,
            size: attrs.size + 1,
            zIndex: 1,
          };
        }
        return { ...attrs, hidden: true };
      },
    });
    rendererRef.current = renderer;

    renderer.on("afterProcess", () => {
      const camera = renderer.getCamera();
      if (wholeRef.current && graph.order > 0 && !camera.isAnimated()) {
        camera.setState(overview(renderer));
      }
    });
    const tookOver = () => {
      wholeRef.current = false;
    };
    container.addEventListener("pointerdown", tookOver);
    container.addEventListener("wheel", tookOver, { passive: true });

    let dragged: string | null = null;
    let dragMoved = false;
    let suppressClick = false;

    renderer.on("enterNode", ({ node }) => {
      hoveredRef.current = node;
      container.style.cursor = "pointer";
      const attrs = graph.getNodeAttributes(node);
      const at = renderer.graphToViewport({ x: attrs.x, y: attrs.y });
      onHoverRef.current({ id: node, x: at.x, y: at.y });
      renderer.refresh({ skipIndexation: true });
    });
    renderer.on("leaveNode", () => {
      hoveredRef.current = null;
      container.style.cursor = "";
      onHoverRef.current(null);
      renderer.refresh({ skipIndexation: true });
    });
    renderer.on("clickNode", ({ node }) => {
      if (suppressClick) {
        suppressClick = false;
        return;
      }
      onSelectRef.current(node === selectedRef.current ? null : node);
    });
    renderer.on("clickStage", () => {
      if (suppressClick) {
        suppressClick = false;
        return;
      }
      onSelectRef.current(null);
    });

    // Drag a node to move it; it stays where it's dropped.
    renderer.on("downNode", ({ node }) => {
      dragged = node;
      dragMoved = false;
      graph.setNodeAttribute(node, "fixed", true);
      if (!renderer.getCustomBBox()) renderer.setCustomBBox(renderer.getBBox());
    });
    renderer.on("moveBody", ({ event }) => {
      if (!dragged) return;
      const pos = renderer.viewportToGraph(event);
      graph.mergeNodeAttributes(dragged, { x: pos.x, y: pos.y });
      positionsRef.current.set(dragged, { x: pos.x, y: pos.y });
      dragMoved = true;
      onHoverRef.current(null);
      event.preventSigmaDefault();
      event.original.preventDefault();
      event.original.stopPropagation();
    });
    const endDrag = () => {
      if (dragged && dragMoved) suppressClick = true;
      dragged = null;
    };
    renderer.on("upNode", endDrag);
    renderer.on("upStage", endDrag);

    renderer.getCamera().on("updated", () => {
      if (!dragged) onHoverRef.current(null);
    });

    const resize = new ResizeObserver(() => renderer.refresh());
    resize.observe(container);

    const layout = layoutRef.current;
    return () => {
      resize.disconnect();
      container.removeEventListener("pointerdown", tookOver);
      container.removeEventListener("wheel", tookOver);
      if (layout.frame !== null) cancelAnimationFrame(layout.frame);
      layout.frame = null;
      renderer.kill();
      rendererRef.current = null;
      graphRef.current = null;
    };
  }, []);

  // Diff the drawn set into the graph, place newcomers next to a neighbour,
  // then let the layout settle them.
  useEffect(() => {
    const graph = graphRef.current;
    const renderer = rendererRef.current;
    if (!graph || !renderer) return;
    const firstDraw = graph.order === 0;

    const wanted = new Set(nodes.map((n) => n.id));
    graph.forEachNode((id, attrs) => {
      if (wanted.has(id)) return;
      positionsRef.current.set(id, { x: attrs.x, y: attrs.y });
      graph.dropNode(id);
    });

    const neighbourOf = new Map<string, string[]>();
    for (const edge of edges) {
      neighbourOf.set(edge.source, [
        ...(neighbourOf.get(edge.source) ?? []),
        edge.target,
      ]);
      neighbourOf.set(edge.target, [
        ...(neighbourOf.get(edge.target) ?? []),
        edge.source,
      ]);
    }

    const p = paletteRef.current;
    const added: string[] = [];
    nodes.forEach((node, rank) => {
      const color = colorOf(node);
      const attrs = {
        size: 3 + 13 * Math.sqrt(node.weight / maxWeight),
        label: shortLabel(node.label),
        color,
        dimColor: mixHex(color, p.background, 0.8),
      };
      if (graph.hasNode(node.id)) {
        graph.mergeNodeAttributes(node.id, attrs);
        return;
      }
      let position = positionsRef.current.get(node.id);
      if (!position) {
        const anchor = (neighbourOf.get(node.id) ?? [])
          .map((id) =>
            graph.hasNode(id)
              ? {
                  x: graph.getNodeAttribute(id, "x"),
                  y: graph.getNodeAttribute(id, "y"),
                }
              : null,
          )
          .find((pos) => pos !== null);
        const jitter = hash(node.id) * Math.PI * 2;
        const spread = 10 + hash(`${node.id}#r`) * 20;
        position = anchor
          ? {
              x: anchor.x + Math.cos(jitter) * spread,
              y: anchor.y + Math.sin(jitter) * spread,
            }
          : seedPosition(node.id, rank);
      }
      graph.addNode(node.id, { ...attrs, ...position });
      added.push(node.id);
    });

    const wantedEdges = new Set(edges.map((e) => e.id));
    graph.forEachEdge((id) => {
      if (!wantedEdges.has(id)) graph.dropEdge(id);
    });
    const maxEdgeWeight = Math.max(1, ...edges.map((e) => e.weight));
    const edgeColor = mixHex(p.border, p.mutedForeground, 0.25);
    for (const edge of edges) {
      const attrs = {
        weight: edge.weight,
        size: 0.6 + 2.2 * Math.sqrt(edge.weight / maxEdgeWeight),
        color: edgeColor,
      };
      if (graph.hasEdge(edge.id)) graph.mergeEdgeAttributes(edge.id, attrs);
      else if (graph.hasNode(edge.source) && graph.hasNode(edge.target)) {
        graph.addEdgeWithKey(edge.id, edge.source, edge.target, attrs);
      }
    }

    renderer.setSetting("hideEdgesOnMove", edges.length > 2000);
    renderer.setSetting("labelFont", p.fontFamily);
    if (firstDraw || added.length > 0) {
      renderer.setCustomBBox(null);
      runLayout(
        firstDraw ? FIRST_LAYOUT_ITERATIONS : INCREMENTAL_LAYOUT_ITERATIONS,
      );
    } else {
      renderer.refresh();
    }

    function runLayout(iterations: number) {
      const state = layoutRef.current;
      const g = graphRef.current;
      if (!g) return;
      state.remaining = Math.max(state.remaining, iterations);
      if (state.frame !== null) return;
      const settings = {
        ...forceAtlas2.inferSettings(g),
        barnesHutOptimize: g.order > 250,
        outboundAttractionDistribution: true,
        gravity: 1,
        scalingRatio: 8,
        slowDown: 4,
      };
      const step = () => {
        const current = graphRef.current;
        if (!current) return;
        const started = performance.now();
        while (
          state.remaining > 0 &&
          performance.now() - started < FRAME_BUDGET_MS
        ) {
          forceAtlas2.assign(current, { iterations: 1, settings });
          state.remaining -= 1;
        }
        if (state.remaining > 0) {
          state.frame = requestAnimationFrame(step);
          return;
        }
        state.frame = null;
        current.forEachNode((id, attrs) =>
          positionsRef.current.set(id, { x: attrs.x, y: attrs.y }),
        );
        const pending = pendingFocusRef.current;
        pendingFocusRef.current = null;
        if (pending) flyTo(pending);
      };
      state.frame = requestAnimationFrame(step);
    }
  }, [nodes, edges, maxWeight, colorOf, palette]);

  useEffect(() => {
    selectedRef.current = selected;
    rendererRef.current?.refresh({ skipIndexation: true });
  }, [selected]);

  useEffect(() => {
    if (!focusRequest) return;
    flyTo(focusRequest.id);
    // A newcomer is still being placed; fly again once it has settled.
    if (layoutRef.current.frame !== null)
      pendingFocusRef.current = focusRequest.id;
  }, [focusRequest]);

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 touch-none"
      role="img"
      aria-label={`Memory graph: ${nodes.length} dots and ${edges.length} links. Use the search and the list to explore it without a pointer.`}
    />
  );
}
