// Fruchterman-Reingold force-directed layout, run to completion once instead
// of animated: the graph is small (capped at 60 nodes server-side), a settled
// picture reads better than a drifting one, and a pure function keeps the
// result identical on server and client - an animated/seeded layout would
// hydrate differently than it rendered.

export interface LayoutNode {
  id: string;
  degree: number;
}

export interface LayoutEdge {
  source: string;
  target: string;
}

export interface Point {
  x: number;
  y: number;
}

export interface LayoutOptions {
  width: number;
  height: number;
  padding: number;
  iterations?: number;
}

export function layoutGraph(
  nodes: LayoutNode[],
  edges: LayoutEdge[],
  { width, height, padding, iterations = 260 }: LayoutOptions,
): Map<string, Point> {
  const positions = new Map<string, Point>();
  if (nodes.length === 0) return positions;

  if (nodes.length === 1) {
    positions.set(nodes[0]!.id, { x: width / 2, y: height / 2 });
    return positions;
  }

  // Start on a circle rather than at random: deterministic, and an even
  // starting spread converges faster than a clumped one.
  const radius = Math.min(width, height) * 0.36;
  const pos: Point[] = nodes.map((_, i) => {
    const angle = (2 * Math.PI * i) / nodes.length;
    return {
      x: width / 2 + radius * Math.cos(angle),
      y: height / 2 + radius * Math.sin(angle),
    };
  });

  const indexOf = new Map(nodes.map((n, i) => [n.id, i]));
  // Ideal edge length for this node count in this area.
  const k = Math.sqrt((width * height) / nodes.length) * 0.55;
  const initialTemp = Math.max(width, height) * 0.08;

  for (let step = 0; step < iterations; step++) {
    const disp: Point[] = nodes.map(() => ({ x: 0, y: 0 }));

    // Repulsion between every pair.
    for (let i = 0; i < pos.length; i++) {
      for (let j = i + 1; j < pos.length; j++) {
        let dx = pos[i]!.x - pos[j]!.x;
        let dy = pos[i]!.y - pos[j]!.y;
        let distSq = dx * dx + dy * dy;
        if (distSq < 0.01) {
          // Exactly coincident nodes have no direction to separate along -
          // nudge them apart deterministically by their index.
          dx = (i - j) * 0.01 + 0.01;
          dy = 0.01;
          distSq = dx * dx + dy * dy;
        }
        const force = (k * k) / distSq;
        disp[i]!.x += dx * force;
        disp[i]!.y += dy * force;
        disp[j]!.x -= dx * force;
        disp[j]!.y -= dy * force;
      }
    }

    // Attraction along edges.
    for (const edge of edges) {
      const a = indexOf.get(edge.source);
      const b = indexOf.get(edge.target);
      if (a === undefined || b === undefined || a === b) continue;
      const dx = pos[a]!.x - pos[b]!.x;
      const dy = pos[a]!.y - pos[b]!.y;
      const dist = Math.hypot(dx, dy) || 0.01;
      const force = dist / k;
      disp[a]!.x -= dx * force;
      disp[a]!.y -= dy * force;
      disp[b]!.x += dx * force;
      disp[b]!.y += dy * force;
    }

    // Cool down so early steps rearrange freely and late ones only settle.
    const temp = initialTemp * (1 - step / iterations);

    for (let i = 0; i < pos.length; i++) {
      // Gentle pull to centre stops disconnected components drifting off.
      disp[i]!.x += (width / 2 - pos[i]!.x) * 0.012;
      disp[i]!.y += (height / 2 - pos[i]!.y) * 0.012;

      const dist = Math.hypot(disp[i]!.x, disp[i]!.y) || 1;
      const capped = Math.min(dist, temp);
      pos[i]!.x += (disp[i]!.x / dist) * capped;
      pos[i]!.y += (disp[i]!.y / dist) * capped;
      pos[i]!.x = clamp(pos[i]!.x, padding, width - padding);
      pos[i]!.y = clamp(pos[i]!.y, padding, height - padding);
    }
  }

  nodes.forEach((node, i) => positions.set(node.id, pos[i]!));
  return positions;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
