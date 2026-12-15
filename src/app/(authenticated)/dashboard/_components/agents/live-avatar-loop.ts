type Draw = (seconds: number) => void;

// About 30 frames a second: smooth enough for a face, half the work of 60.
const FRAME_MS = 33;

const drawers = new Map<Element, { draw: Draw; seen: boolean }>();
let frame = 0;
let last = 0;
let watcher: IntersectionObserver | null = null;

function tick(now: number) {
  frame = requestAnimationFrame(tick);
  if (document.hidden || now - last < FRAME_MS) return;
  last = now;
  for (const entry of drawers.values()) {
    if (entry.seen) entry.draw(now / 1000);
  }
}

// Calls `draw` on every frame while `element` is on screen and the tab is
// in front. Every live avatar on the page shares the one loop. Returns the
// function that stops it.
export function onAvatarFrame(element: Element, draw: Draw): () => void {
  if (!watcher && typeof IntersectionObserver === "function") {
    watcher = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const drawer = drawers.get(entry.target);
        if (drawer) drawer.seen = entry.isIntersecting;
      }
    });
  }
  drawers.set(element, { draw, seen: true });
  watcher?.observe(element);
  if (!frame) frame = requestAnimationFrame(tick);
  return () => {
    drawers.delete(element);
    watcher?.unobserve(element);
    if (drawers.size > 0) return;
    cancelAnimationFrame(frame);
    frame = 0;
  };
}
