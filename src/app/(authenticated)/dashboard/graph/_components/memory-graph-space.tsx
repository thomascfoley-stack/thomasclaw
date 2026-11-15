"use client";

import { useEffect, useImperativeHandle, useRef, type Ref } from "react";
import type { GraphEdge, GraphNode } from "./graph-model";
import type { GraphCanvasHandle } from "./memory-graph-canvas";
import {
  createSpaceGl,
  LINE_STRIDE,
  POINT_STRIDE,
  type SpaceGl,
} from "./space-gl";
import { labelLeft, pickLabels, type LabelCandidate } from "./space-labels";
import {
  createSpaceLayout,
  groupClouds,
  seedOffset,
  type SpaceLayout,
} from "./space-layout";
import {
  add,
  aim,
  distance,
  forwardOf,
  lerp,
  nearestAngle,
  orbit,
  pixelScale,
  project,
  rayThrough,
  rightOf,
  viewProjection,
  type Camera,
  type Vec3,
} from "./space-math";
import type { GraphPalette } from "./use-graph-palette";

export interface SpaceGroup {
  key: string;
  label: string;
  color: string;
}

type Rgb = [number, number, number];

interface Scene {
  layout: SpaceLayout;
  nodes: GraphNode[];
  // Each entity's drawn radius in world units, and its colour.
  radii: Float32Array;
  colors: Float32Array;
  // Each name as drawn, and how wide it is.
  labels: string[];
  labelWidths: Float32Array;
  links: Int32Array;
  linkAlpha: Float32Array;
  neighbours: Map<number, Set<number>>;
  clouds: ReturnType<typeof groupClouds>;
  groupColors: Rgb[];
  // Unit offsets for the dust: the first `ambient` fill the whole space, the
  // rest belong to a group's cloud.
  dustOffsets: Float32Array;
  dustGroup: Int32Array;
  dust: Float32Array;
  dustCount: number;
  points: Float32Array;
  lines: Float32Array;
  screen: Float32Array;
  order: number[];
}

interface Flight {
  from: Camera;
  to: Camera;
  started: number;
  duration: number;
}

const MAX_LABEL_CHARS = 32;
const AMBIENT_DUST = 600;
const FRAME_BUDGET_MS = 8;
const DRAG_SLOP = 4;
const TURN_PER_PIXEL = 0.0045;
const FLIGHT_MS = 650;
const MOVE_KEYS = new Set([
  "w",
  "a",
  "s",
  "d",
  "q",
  "e",
  "arrowup",
  "arrowdown",
  "arrowleft",
  "arrowright",
  " ",
]);

function rgbOf(hex: string): Rgb {
  const value = parseInt(hex.slice(1), 16);
  return [
    ((value >> 16) & 255) / 255,
    ((value >> 8) & 255) / 255,
    (value & 255) / 255,
  ];
}

function luminance([r, g, b]: Rgb): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function shortLabel(label: string): string {
  return label.length > MAX_LABEL_CHARS
    ? `${label.slice(0, MAX_LABEL_CHARS - 1)}…`
    : label;
}

function ease(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

// The graph as a space to move through: each kind of entity is a cloud of
// points, links run between them, and the camera orbits, looks around and
// flies. Plain WebGL for the points and lines, a 2D canvas on top for names.
export function MemoryGraphSpace({
  nodes,
  edges,
  maxWeight,
  colorOf,
  groupOf,
  groups,
  palette,
  selected,
  focusRequest,
  onSelect,
  onHover,
  onExplore,
  onUnsupported,
  ref,
}: {
  nodes: GraphNode[];
  edges: GraphEdge[];
  maxWeight: number;
  colorOf: (node: GraphNode) => string;
  groupOf: (node: GraphNode) => string;
  // Every kind the legend shows, in its order: each gets a region of space.
  groups: SpaceGroup[];
  palette: GraphPalette;
  selected: string | null;
  // Bumped to fly the camera to an entity (search, panel clicks).
  focusRequest: { id: string; nonce: number } | null;
  onSelect: (id: string | null) => void;
  onHover: (hover: { id: string; x: number; y: number } | null) => void;
  // The first time the user moves through the space.
  onExplore: () => void;
  onUnsupported: () => void;
  ref?: Ref<GraphCanvasHandle>;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const glCanvasRef = useRef<HTMLCanvasElement>(null);
  const labelCanvasRef = useRef<HTMLCanvasElement>(null);
  const glRef = useRef<SpaceGl | null>(null);
  const sceneRef = useRef<Scene | null>(null);
  const cameraRef = useRef<Camera>({ position: [0, 0, 300], yaw: 0, pitch: 0 });
  const flightRef = useRef<Flight | null>(null);
  const framedRef = useRef(false);
  const keysRef = useRef(new Set<string>());
  const sizeRef = useRef({ width: 0, height: 0, ratio: 1 });
  const frameRef = useRef<number | null>(null);
  const lastTickRef = useRef(0);
  const settlingRef = useRef(false);
  const hoveredRef = useRef<number | null>(null);
  const keptRef = useRef(new Map<string, Vec3>());
  const exploredRef = useRef(false);
  const paletteRef = useRef(palette);
  const groupsRef = useRef(groups);
  const selectedRef = useRef(selected);
  const onSelectRef = useRef(onSelect);
  const onHoverRef = useRef(onHover);
  const onExploreRef = useRef(onExplore);
  const onUnsupportedRef = useRef(onUnsupported);
  const tickRef = useRef<(now: number) => void>(() => undefined);

  paletteRef.current = palette;
  groupsRef.current = groups;
  selectedRef.current = selected;
  onSelectRef.current = onSelect;
  onHoverRef.current = onHover;
  onExploreRef.current = onExplore;
  onUnsupportedRef.current = onUnsupported;

  const invalidate = () => {
    if (frameRef.current !== null) return;
    frameRef.current = requestAnimationFrame((now) => tickRef.current(now));
  };

  const radius = () => sceneRef.current?.layout.radius ?? 300;

  const explored = () => {
    if (exploredRef.current) return;
    exploredRef.current = true;
    onExploreRef.current();
  };

  const fly = (to: Camera) => {
    const from = cameraRef.current;
    const reduce = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    if (reduce) {
      cameraRef.current = to;
      flightRef.current = null;
    } else {
      flightRef.current = {
        from,
        to: { ...to, yaw: nearestAngle(from.yaw, to.yaw) },
        started: performance.now(),
        duration: FLIGHT_MS,
      };
    }
    invalidate();
  };

  const overview = (): Camera => {
    const r = radius();
    const position: Vec3 = [0, r * 0.35, r * 1.75];
    return { position, ...aim(position, [0, 0, 0]) };
  };

  const positionOf = (i: number): Vec3 => {
    const p = sceneRef.current!.layout.positions;
    return [p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!];
  };

  const flyToNode = (i: number) => {
    const scene = sceneRef.current;
    if (!scene) return;
    const target = positionOf(i);
    const camera = flightRef.current?.to ?? cameraRef.current;
    const standoff = 36 + scene.radii[i]! * 7;
    const gap = distance(camera.position, target);
    const position =
      gap > standoff
        ? lerp(camera.position, target, 1 - standoff / gap)
        : camera.position;
    fly({ position, ...aim(position, target) });
  };

  const step = (amount: number) => {
    const camera = cameraRef.current;
    fly({
      ...camera,
      position: add(
        camera.position,
        forwardOf(camera.yaw, camera.pitch),
        amount,
      ),
    });
  };

  useImperativeHandle(ref, () => ({
    zoomIn: () => step(radius() * 0.35),
    zoomOut: () => step(-radius() * 0.35),
    fit: () => fly(overview()),
  }));

  // One WebGL context, one loop and the input handlers for the component's
  // life; data changes rebuild the scene below.
  useEffect(() => {
    const container = containerRef.current;
    const glCanvas = glCanvasRef.current;
    const labelCanvas = labelCanvasRef.current;
    if (!container || !glCanvas || !labelCanvas) return;
    const gl = createSpaceGl(glCanvas);
    const labels = labelCanvas.getContext("2d");
    if (!gl || !labels) {
      onUnsupportedRef.current();
      return;
    }
    glRef.current = gl;

    const measure = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const width = container.clientWidth;
      const height = container.clientHeight;
      sizeRef.current = { width, height, ratio };
      gl.resize(Math.round(width * ratio), Math.round(height * ratio));
      labelCanvas.width = Math.round(width * ratio);
      labelCanvas.height = Math.round(height * ratio);
      invalidate();
    };

    const refreshDust = (scene: Scene) => {
      const p = paletteRef.current;
      const muted = rgbOf(p.mutedForeground);
      const reach = scene.layout.radius * 1.9;
      const total = scene.dustGroup.length;
      let written = 0;
      for (let k = 0; k < total; k++) {
        const g = scene.dustGroup[k]!;
        const cloud = g < 0 ? null : scene.clouds[g];
        if (g >= 0 && !cloud) continue;
        const centre: Vec3 = cloud ? cloud.centre : [0, 0, 0];
        const spread = cloud ? cloud.reach * 1.2 : reach;
        const [r, gg, b] = cloud ? (scene.groupColors[g] ?? muted) : muted;
        const at = written * POINT_STRIDE;
        scene.dust[at] = centre[0] + scene.dustOffsets[k * 3]! * spread;
        scene.dust[at + 1] = centre[1] + scene.dustOffsets[k * 3 + 1]! * spread;
        scene.dust[at + 2] = centre[2] + scene.dustOffsets[k * 3 + 2]! * spread;
        scene.dust[at + 3] = r;
        scene.dust[at + 4] = gg;
        scene.dust[at + 5] = b;
        scene.dust[at + 6] = cloud ? 0.62 : 0.5;
        scene.dust[at + 7] = cloud ? 2.1 : 2.2;
        written += 1;
      }
      scene.dustCount = written;
    };

    const settle = (scene: Scene) => {
      scene.clouds = groupClouds(scene.layout);
      refreshDust(scene);
    };

    const pickAt = (x: number, y: number): number | null => {
      const scene = sceneRef.current;
      if (!scene) return null;
      const { height } = sizeRef.current;
      const scale = pixelScale(height);
      let best: number | null = null;
      let bestDepth = Infinity;
      for (let i = 0; i < scene.nodes.length; i++) {
        const depth = scene.screen[i * 3 + 2]!;
        if (depth <= 0) continue;
        const reach = Math.max(7, (scene.radii[i]! * scale) / depth + 3);
        const dx = scene.screen[i * 3]! - x;
        const dy = scene.screen[i * 3 + 1]! - y;
        if (dx * dx + dy * dy > reach * reach) continue;
        if (depth < bestDepth) {
          best = i;
          bestDepth = depth;
        }
      }
      return best;
    };

    const draw = () => {
      const scene = sceneRef.current;
      const { width, height, ratio } = sizeRef.current;
      if (!scene || width === 0 || height === 0) return;
      const p = paletteRef.current;
      const background = rgbOf(p.background);
      const dark = luminance(background) < 0.5;
      const foreground = rgbOf(p.foreground);
      const primary = rgbOf(p.primary);
      const edgeColor = rgbOf(p.mutedForeground);
      const camera = cameraRef.current;
      const reach = scene.layout.radius;
      const matrix = viewProjection(camera, width / height, 0.5, reach * 12);
      const scale = pixelScale(height);
      const count = scene.nodes.length;
      const positions = scene.layout.positions;

      for (let i = 0; i < count; i++) {
        const at = project(
          matrix,
          positions[i * 3]!,
          positions[i * 3 + 1]!,
          positions[i * 3 + 2]!,
          width,
          height,
        );
        scene.screen[i * 3] = at?.x ?? 0;
        scene.screen[i * 3 + 1] = at?.y ?? 0;
        scene.screen[i * 3 + 2] = at?.depth ?? -1;
      }
      scene.order.sort(
        (a, b) => scene.screen[b * 3 + 2]! - scene.screen[a * 3 + 2]!,
      );

      const selectedIndex =
        selectedRef.current === null
          ? undefined
          : scene.layout.indexOf.get(selectedRef.current);
      const focus = hoveredRef.current ?? selectedIndex ?? null;
      const related = focus === null ? null : scene.neighbours.get(focus);
      const inFocus = (i: number) =>
        focus === null || i === focus || (related?.has(i) ?? false);

      let written = 0;
      for (const i of scene.order) {
        if (scene.screen[i * 3 + 2]! <= 0) continue;
        const at = written * POINT_STRIDE;
        const marked = i === focus || i === selectedIndex;
        const lift = marked ? 0.3 : 0;
        scene.points[at] = positions[i * 3]!;
        scene.points[at + 1] = positions[i * 3 + 1]!;
        scene.points[at + 2] = positions[i * 3 + 2]!;
        for (let c = 0; c < 3; c++) {
          const base = scene.colors[i * 3 + c]!;
          scene.points[at + 3 + c] = base + (foreground[c]! - base) * lift;
        }
        scene.points[at + 6] = inFocus(i) ? 0.96 : 0.14;
        // The sprite is the core plus its halo: the core is 0.42 of it.
        scene.points[at + 7] =
          ((scene.radii[i]! * 2) / 0.42) * (marked ? 1.25 : 1);
        written += 1;
      }

      const linkCount = scene.linkAlpha.length;
      for (let l = 0; l < linkCount; l++) {
        const a = scene.links[l * 2]!;
        const b = scene.links[l * 2 + 1]!;
        const lit = focus !== null && (a === focus || b === focus);
        const color = lit ? primary : edgeColor;
        const alpha = lit ? 0.85 : focus === null ? scene.linkAlpha[l]! : 0.03;
        for (let end = 0; end < 2; end++) {
          const i = end === 0 ? a : b;
          const at = (l * 2 + end) * LINE_STRIDE;
          scene.lines[at] = positions[i * 3]!;
          scene.lines[at + 1] = positions[i * 3 + 1]!;
          scene.lines[at + 2] = positions[i * 3 + 2]!;
          scene.lines[at + 3] = color[0];
          scene.lines[at + 4] = color[1];
          scene.lines[at + 5] = color[2];
          scene.lines[at + 6] = alpha;
        }
      }

      gl.draw({
        matrix,
        scale: scale * ratio,
        fogNear: reach * 1.5,
        fogFar: reach * 4.6,
        background,
        occlude: dark ? 0.3 : 1,
        dust: scene.dust,
        dustCount: scene.dustCount,
        dustMaxSize: 5 * ratio,
        lines: scene.lines,
        lineCount: linkCount,
        points: scene.points,
        pointCount: written,
      });

      labels.setTransform(ratio, 0, 0, ratio, 0, 0);
      labels.clearRect(0, 0, width, height);
      labels.lineJoin = "round";
      labels.textBaseline = "middle";
      const fogOf = (depth: number) =>
        1 -
        Math.min(1, Math.max(0, (depth - reach * 1.5) / (reach * 3.1))) * 0.75;

      const candidates: LabelCandidate[] = [];
      for (let i = 0; i < count; i++) {
        const depth = scene.screen[i * 3 + 2]!;
        if (depth <= 0) continue;
        if (focus !== null && !inFocus(i)) continue;
        candidates.push({
          id: String(i),
          x: scene.screen[i * 3]!,
          y: scene.screen[i * 3 + 1]!,
          size: (scene.radii[i]! * scale) / depth,
          width: scene.labelWidths[i]!,
          forced: i === focus || i === selectedIndex,
        });
      }
      labels.textAlign = "left";
      for (const label of pickLabels(candidates, width, height)) {
        const i = Number(label.id);
        const text = scene.labels[i];
        if (text === undefined) continue;
        const x = labelLeft(label);
        labels.font = `${label.forced ? 700 : 500} 12px ${p.fontFamily}`;
        labels.globalAlpha = label.forced ? 1 : fogOf(scene.screen[i * 3 + 2]!);
        labels.lineWidth = 4;
        labels.strokeStyle = p.background;
        labels.strokeText(text, x, label.y);
        labels.fillStyle = p.foreground;
        labels.fillText(text, x, label.y);
      }

      // The kind's name floats over its cloud, and fades as you walk in.
      scene.clouds.forEach((cloud, g) => {
        const group = groupsRef.current[g];
        if (!cloud || !group) return;
        const at = project(
          matrix,
          cloud.centre[0],
          cloud.centre[1] + cloud.reach * 1.05,
          cloud.centre[2],
          width,
          height,
        );
        if (!at) return;
        const near = Math.min(
          1,
          Math.max(0, (at.depth - cloud.reach * 0.6) / cloud.reach),
        );
        const size = Math.round(
          12 + 8 * Math.min(1, Math.max(0, 1 - at.depth / (reach * 3))),
        );
        labels.font = `600 ${size}px ${p.fontFamily}`;
        labels.textAlign = "center";
        labels.globalAlpha = near * fogOf(at.depth) * 0.9;
        labels.lineWidth = 4;
        labels.strokeStyle = p.background;
        labels.strokeText(group.label, at.x, at.y);
        labels.fillStyle = p.foreground;
        labels.fillText(group.label, at.x, at.y);
      });
      labels.globalAlpha = 1;
    };

    tickRef.current = (now) => {
      frameRef.current = null;
      const scene = sceneRef.current;
      const dt = Math.min(0.05, (now - lastTickRef.current) / 1000 || 0.016);
      lastTickRef.current = now;
      let active = false;

      if (scene && settlingRef.current) {
        const started = performance.now();
        let more = true;
        while (more && performance.now() - started < FRAME_BUDGET_MS) {
          more = scene.layout.step();
        }
        settle(scene);
        settlingRef.current = more;
        active = active || more;
      }

      const flight = flightRef.current;
      if (flight) {
        const t = Math.min(1, (now - flight.started) / flight.duration);
        const k = ease(t);
        cameraRef.current = {
          position: lerp(flight.from.position, flight.to.position, k),
          yaw: flight.from.yaw + (flight.to.yaw - flight.from.yaw) * k,
          pitch: flight.from.pitch + (flight.to.pitch - flight.from.pitch) * k,
        };
        if (t >= 1) flightRef.current = null;
        else active = true;
      }

      const keys = keysRef.current;
      if (keys.size > 0) {
        const camera = cameraRef.current;
        const speed = radius() * (keys.has("shift") ? 1.6 : 0.55) * dt;
        const forward =
          Number(keys.has("w") || keys.has("arrowup")) -
          Number(keys.has("s") || keys.has("arrowdown"));
        const side =
          Number(keys.has("d") || keys.has("arrowright")) -
          Number(keys.has("a") || keys.has("arrowleft"));
        const rise =
          Number(keys.has("e") || keys.has(" ")) - Number(keys.has("q"));
        if (forward !== 0 || side !== 0 || rise !== 0) {
          let position = add(
            camera.position,
            forwardOf(camera.yaw, camera.pitch),
            forward * speed,
          );
          position = add(position, rightOf(camera.yaw), side * speed);
          position = add(position, [0, 1, 0], rise * speed);
          cameraRef.current = { ...camera, position };
          active = true;
        }
      }

      draw();
      if (active) invalidate();
    };

    // How far ahead the point a drag turns around is: the selected entity
    // when there is one in front, else the middle of the graph.
    const pivotDistance = () => {
      const scene = sceneRef.current;
      const camera = cameraRef.current;
      const f = forwardOf(camera.yaw, camera.pitch);
      const ahead = (to: Vec3) =>
        (to[0] - camera.position[0]) * f[0] +
        (to[1] - camera.position[1]) * f[1] +
        (to[2] - camera.position[2]) * f[2];
      const id = selectedRef.current;
      const index = id === null ? undefined : scene?.layout.indexOf.get(id);
      if (scene && index !== undefined) {
        const d = ahead(positionOf(index));
        if (d > 5) return d;
      }
      return Math.max(ahead([0, 0, 0]), radius() * 0.3);
    };

    const touches = new Map<number, { x: number; y: number }>();
    let drag: {
      x: number;
      y: number;
      travelled: number;
      look: boolean;
      pivot: number;
    } | null = null;
    let pinch = 0;

    const local = (e: { clientX: number; clientY: number }) => {
      const box = container.getBoundingClientRect();
      return { x: e.clientX - box.left, y: e.clientY - box.top };
    };

    const setHover = (index: number | null, x: number, y: number) => {
      if (index === hoveredRef.current && index === null) return;
      const scene = sceneRef.current;
      hoveredRef.current = index;
      container.style.cursor = index === null ? "" : "pointer";
      const node = index === null ? undefined : scene?.nodes[index];
      onHoverRef.current(node ? { id: node.id, x, y } : null);
      invalidate();
    };

    const onPointerDown = (e: PointerEvent) => {
      container.focus({ preventScroll: true });
      container.setPointerCapture(e.pointerId);
      touches.set(e.pointerId, local(e));
      flightRef.current = null;
      if (touches.size === 1) {
        const at = local(e);
        drag = {
          ...at,
          travelled: 0,
          look: e.button === 2 || e.shiftKey || e.altKey,
          pivot: pivotDistance(),
        };
      } else {
        drag = null;
        const [a, b] = [...touches.values()];
        pinch = a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const at = local(e);
      if (touches.has(e.pointerId)) touches.set(e.pointerId, at);
      if (touches.size >= 2) {
        const [a, b] = [...touches.values()];
        if (!a || !b) return;
        const spread = Math.hypot(a.x - b.x, a.y - b.y);
        const camera = cameraRef.current;
        cameraRef.current = {
          ...camera,
          position: add(
            camera.position,
            forwardOf(camera.yaw, camera.pitch),
            (spread - pinch) * radius() * 0.006,
          ),
        };
        pinch = spread;
        explored();
        invalidate();
        return;
      }
      if (drag) {
        const dx = at.x - drag.x;
        const dy = at.y - drag.y;
        drag.x = at.x;
        drag.y = at.y;
        drag.travelled += Math.abs(dx) + Math.abs(dy);
        if (drag.travelled <= DRAG_SLOP) return;
        // Looking around turns the view with the hand; orbiting carries the
        // camera the other way round the point ahead.
        const sign = drag.look ? -1 : 1;
        cameraRef.current = orbit(
          cameraRef.current,
          sign * dx * TURN_PER_PIXEL,
          -sign * dy * TURN_PER_PIXEL,
          drag.look ? 0 : drag.pivot,
        );
        setHover(null, 0, 0);
        explored();
        invalidate();
        return;
      }
      if (e.pointerType === "mouse") setHover(pickAt(at.x, at.y), at.x, at.y);
    };

    const onPointerUp = (e: PointerEvent) => {
      const wasDrag = drag;
      const single = touches.size === 1;
      touches.delete(e.pointerId);
      drag = null;
      if (!wasDrag || !single || wasDrag.travelled > DRAG_SLOP) return;
      const at = local(e);
      const scene = sceneRef.current;
      const index = pickAt(at.x, at.y);
      const node = index === null ? undefined : scene?.nodes[index];
      if (!node || index === null) {
        onSelectRef.current(null);
        return;
      }
      if (node.id === selectedRef.current) {
        onSelectRef.current(null);
        return;
      }
      onSelectRef.current(node.id);
      flyToNode(index);
      explored();
    };

    const onPointerLeave = () => {
      if (!drag) setHover(null, 0, 0);
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const at = local(e);
      const { width, height } = sizeRef.current;
      if (width === 0 || height === 0) return;
      const camera = cameraRef.current;
      const lines = e.deltaMode === 1 ? 16 : 1;
      const amount =
        -e.deltaY * lines * radius() * (e.ctrlKey ? 0.006 : 0.0014);
      flightRef.current = null;
      cameraRef.current = {
        ...camera,
        position: add(
          camera.position,
          rayThrough(camera, at.x, at.y, width, height),
          amount,
        ),
      };
      setHover(null, 0, 0);
      explored();
      invalidate();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey) return;
      const key = e.key.toLowerCase();
      if (key === "shift") {
        keysRef.current.add(key);
        return;
      }
      if (!MOVE_KEYS.has(key)) return;
      e.preventDefault();
      flightRef.current = null;
      keysRef.current.add(key);
      explored();
      invalidate();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.key.toLowerCase());
    };
    const onBlur = () => keysRef.current.clear();
    const onContextMenu = (e: MouseEvent) => e.preventDefault();

    container.addEventListener("pointerdown", onPointerDown);
    container.addEventListener("pointermove", onPointerMove);
    container.addEventListener("pointerup", onPointerUp);
    container.addEventListener("pointercancel", onPointerUp);
    container.addEventListener("pointerleave", onPointerLeave);
    container.addEventListener("wheel", onWheel, { passive: false });
    container.addEventListener("keydown", onKeyDown);
    container.addEventListener("keyup", onKeyUp);
    container.addEventListener("blur", onBlur);
    container.addEventListener("contextmenu", onContextMenu);
    const resize = new ResizeObserver(measure);
    resize.observe(container);
    measure();

    return () => {
      resize.disconnect();
      container.removeEventListener("pointerdown", onPointerDown);
      container.removeEventListener("pointermove", onPointerMove);
      container.removeEventListener("pointerup", onPointerUp);
      container.removeEventListener("pointercancel", onPointerUp);
      container.removeEventListener("pointerleave", onPointerLeave);
      container.removeEventListener("wheel", onWheel);
      container.removeEventListener("keydown", onKeyDown);
      container.removeEventListener("keyup", onKeyUp);
      container.removeEventListener("blur", onBlur);
      container.removeEventListener("contextmenu", onContextMenu);
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
      gl.dispose();
      glRef.current = null;
    };
    // The handlers read everything through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Rebuild the scene when what is drawn changes. Entities keep their place,
  // newcomers start in their kind's cloud, and the layout settles them.
  useEffect(() => {
    const previous = sceneRef.current;
    if (previous) {
      previous.layout.ids.forEach((id, i) => {
        const p = previous.layout.positions;
        keptRef.current.set(id, [p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!]);
      });
    }
    const layout = createSpaceLayout(
      nodes.map((node) => ({ id: node.id, group: groupOf(node) })),
      edges,
      groups.map((g) => g.key),
      keptRef.current,
    );

    const count = nodes.length;
    const radii = new Float32Array(count);
    const colors = new Float32Array(count * 3);
    nodes.forEach((node, i) => {
      radii[i] = 2 + 6.5 * Math.sqrt(node.weight / maxWeight);
      colors.set(rgbOf(colorOf(node)), i * 3);
    });

    const names = nodes.map((node) => shortLabel(node.label));
    const labelWidths = new Float32Array(count);
    const measure = labelCanvasRef.current?.getContext("2d");
    if (measure) {
      measure.font = `500 12px ${paletteRef.current.fontFamily}`;
      names.forEach((name, i) => {
        labelWidths[i] = measure.measureText(name).width;
      });
    }

    const pairs: number[] = [];
    const alphas: number[] = [];
    const neighbours = new Map<number, Set<number>>();
    const maxEdgeWeight = Math.max(1, ...edges.map((e) => e.weight));
    for (const edge of edges) {
      const a = layout.indexOf.get(edge.source);
      const b = layout.indexOf.get(edge.target);
      if (a === undefined || b === undefined) continue;
      pairs.push(a, b);
      alphas.push(0.07 + 0.25 * Math.sqrt(edge.weight / maxEdgeWeight));
      neighbours.set(a, (neighbours.get(a) ?? new Set<number>()).add(b));
      neighbours.set(b, (neighbours.get(b) ?? new Set<number>()).add(a));
    }

    const perGroup = layout.groups.map(() => 0);
    for (let i = 0; i < count; i++) {
      const g = layout.groupOf[i]!;
      perGroup[g] = (perGroup[g] ?? 0) + 1;
    }
    const dustGroups: number[] = Array.from({ length: AMBIENT_DUST }, () => -1);
    perGroup.forEach((size, g) => {
      const motes = size === 0 ? 0 : Math.min(520, 110 + size * 9);
      for (let k = 0; k < motes; k++) dustGroups.push(g);
    });
    const dustOffsets = new Float32Array(dustGroups.length * 3);
    dustGroups.forEach((g, k) =>
      dustOffsets.set(seedOffset(`dust:${g}:${k}`), k * 3),
    );

    sceneRef.current = {
      layout,
      nodes,
      radii,
      colors,
      labels: names,
      labelWidths,
      links: Int32Array.from(pairs),
      linkAlpha: Float32Array.from(alphas),
      neighbours,
      clouds: groupClouds(layout),
      groupColors: groups.map((g) => rgbOf(g.color)),
      dustOffsets,
      dustGroup: Int32Array.from(dustGroups),
      dust: new Float32Array(dustGroups.length * POINT_STRIDE),
      dustCount: 0,
      points: new Float32Array(count * POINT_STRIDE),
      lines: new Float32Array(alphas.length * 2 * LINE_STRIDE),
      screen: new Float32Array(count * 3),
      order: Array.from({ length: count }, (_, i) => i),
    };
    hoveredRef.current = null;
    // The first scene sets the camera back far enough to see all of it.
    if (!framedRef.current && count > 0) {
      framedRef.current = true;
      const r = layout.radius;
      const position: Vec3 = [0, r * 0.35, r * 1.75];
      cameraRef.current = { position, ...aim(position, [0, 0, 0]) };
    }
    settlingRef.current = true;
    invalidate();
  }, [nodes, edges, maxWeight, colorOf, groupOf, groups]);

  useEffect(() => {
    invalidate();
  }, [selected, palette]);

  useEffect(() => {
    if (!focusRequest) return;
    const index = sceneRef.current?.layout.indexOf.get(focusRequest.id);
    if (index !== undefined) flyToNode(index);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest]);

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      role="application"
      aria-label="Context graph in 3D. Drag to orbit, scroll or use W, A, S and D to fly, click an entity to open it."
      className="focus-visible:ring-ring absolute inset-0 touch-none outline-none select-none focus-visible:ring-1 focus-visible:ring-inset"
    >
      <canvas ref={glCanvasRef} className="absolute inset-0 size-full" />
      <canvas
        ref={labelCanvasRef}
        className="pointer-events-none absolute inset-0 size-full"
      />
    </div>
  );
}
