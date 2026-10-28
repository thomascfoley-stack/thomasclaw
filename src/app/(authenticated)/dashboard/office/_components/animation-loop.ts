// One requestAnimationFrame loop shared by every pixel canvas and the
// activity ticker on the floor; it stops when nothing is subscribed.

export type FrameRef = { current: (t: number, dt: number) => void };

const subscribers = new Set<FrameRef>();
let raf = 0;
let last = 0;

function loop(t: number) {
  const dt = last ? Math.min(100, t - last) : 16;
  last = t;
  subscribers.forEach((s) => s.current(t, dt));
  raf = subscribers.size ? requestAnimationFrame(loop) : 0;
  if (!raf) last = 0;
}

export function subscribeFrame(ref: FrameRef): () => void {
  subscribers.add(ref);
  if (!raf) raf = requestAnimationFrame(loop);
  return () => {
    subscribers.delete(ref);
    if (!subscribers.size && raf) {
      cancelAnimationFrame(raf);
      raf = 0;
      last = 0;
    }
  };
}

export function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
