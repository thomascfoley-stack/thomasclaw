import { useEffect, type RefObject } from "react";

// How far away (px) the pointer has to be for a face to look fully sideways.
const REACH = 220;
// After this long without the pointer moving, faces go back to glancing
// around on their own.
const REST_MS = 2600;

const faces = new Set<HTMLElement | SVGElement>();
let pointer: { x: number; y: number } | null = null;
let frame = 0;
let rest: ReturnType<typeof setTimeout> | undefined;

function aim() {
  frame = 0;
  for (const face of faces) {
    if (!pointer) {
      face.removeAttribute("data-tracking");
      face.style.removeProperty("--face-x");
      face.style.removeProperty("--face-y");
      continue;
    }
    const box = face.getBoundingClientRect();
    if (box.width === 0) continue;
    const dx = pointer.x - (box.left + box.width / 2);
    const dy = pointer.y - (box.top + box.height / 2);
    const distance = Math.hypot(dx, dy) || 1;
    const pull = Math.min(1, distance / REACH);
    face.style.setProperty("--face-x", ((dx / distance) * pull).toFixed(3));
    face.style.setProperty("--face-y", ((dy / distance) * pull).toFixed(3));
    face.setAttribute("data-tracking", "");
  }
}

function schedule() {
  if (!frame) frame = requestAnimationFrame(aim);
}

function look(event: PointerEvent) {
  pointer = { x: event.clientX, y: event.clientY };
  clearTimeout(rest);
  rest = setTimeout(lookAway, REST_MS);
  schedule();
}

function lookAway() {
  pointer = null;
  schedule();
}

// Makes a face's eyes follow the pointer by setting --face-x and --face-y
// (each -1 to 1) on it, and data-tracking while the pointer is about. The
// cast reads them in globals.css, a live avatar on every frame. Every face
// on the page shares one listener, and none is added under reduced motion.
export function useFaceGaze(ref: RefObject<HTMLElement | SVGElement | null>) {
  useEffect(() => {
    const face = ref.current;
    if (!face || typeof window.matchMedia !== "function") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (faces.size === 0) {
      window.addEventListener("pointermove", look, { passive: true });
      document.documentElement.addEventListener("pointerleave", lookAway);
    }
    faces.add(face);
    return () => {
      faces.delete(face);
      if (faces.size > 0) return;
      window.removeEventListener("pointermove", look);
      document.documentElement.removeEventListener("pointerleave", lookAway);
      clearTimeout(rest);
      cancelAnimationFrame(frame);
      frame = 0;
      pointer = null;
    };
  }, [ref]);
}
