"use client";

import { useEffect, useRef } from "react";
import { createAvatarEngine } from "~/lib/live-avatar/engine";
import {
  poseAt,
  REST_POSE,
  settlePose,
  type AvatarMood,
  type AvatarPose,
} from "~/lib/live-avatar/pose";
import { wavesOf, type AvatarRig } from "~/lib/live-avatar/rig";
import { onAvatarFrame } from "./live-avatar-loop";
import { loadAvatarPixels } from "./live-avatar-pixels";
import { useFaceGaze } from "./use-face-gaze";

// The most pixels a side is drawn at, however large it is shown.
const MAX_SIDE = 512;

interface LiveAvatarProps {
  // The picture: a URL on this site or a data URL.
  src: string;
  rig: AvatarRig;
  size: number;
  // Left out, it takes the mood of the agent character it sits in.
  mood?: AvatarMood;
  // Seconds its clock runs ahead, so a roster doesn't blink in unison.
  offset?: number;
}

// An uploaded picture brought to life: a canvas the avatar engine redraws
// about 30 times a second, in the pose for this moment (poseAt). It looks
// at the pointer and smiles when it, or the row it sits in, is pointed at.
// Under reduced motion it is drawn once, at rest.
export function LiveAvatar({
  src,
  rig,
  size,
  mood,
  offset = 0,
}: LiveAvatarProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const moodRef = useRef(mood);
  useFaceGaze(ref);

  useEffect(() => {
    moodRef.current = mood;
  }, [mood]);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let stop: (() => void) | undefined;
    let cancelled = false;
    const side = Math.min(
      MAX_SIDE,
      Math.max(48, Math.round(size * (window.devicePixelRatio || 1))),
    );
    void loadAvatarPixels(src, side).then((pixels) => {
      const context = canvas.getContext("2d");
      if (cancelled || !pixels || !context) return;
      canvas.width = side;
      canvas.height = side;
      const engine = createAvatarEngine(pixels, side, rig);
      const frame = context.createImageData(side, side);
      const host = canvas.closest("a, button, .agent-char");
      const character = canvas.closest(".agent-char");
      const waves = wavesOf(rig);
      let pose: AvatarPose | null = null;
      const draw = (seconds: number) => {
        const worn = character?.getAttribute("data-mood");
        const next = poseAt({
          time: seconds + offset,
          mood:
            moodRef.current ??
            (worn === "working" || worn === "alert" ? worn : "idle"),
          look: canvas.hasAttribute("data-tracking")
            ? {
                x: Number(canvas.style.getPropertyValue("--face-x")),
                y: Number(canvas.style.getPropertyValue("--face-y")),
              }
            : null,
          beaming: host?.matches(":hover") ?? false,
          sways: rig.sways.length,
          waves,
          energy: rig.energy,
        });
        pose = pose ? settlePose(pose, next) : next;
        engine.render(pose, frame.data);
        context.putImageData(frame, 0, 0);
      };
      const still =
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (still) {
        // Any other moment could catch it with its eyes shut.
        engine.render(
          { ...REST_POSE, sways: rig.sways.map(() => 0) },
          frame.data,
        );
        context.putImageData(frame, 0, 0);
        return;
      }
      draw(0);
      stop = onAvatarFrame(canvas, draw);
    });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [src, rig, size, offset]);

  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      className="agent-live shrink-0"
      style={{ width: size, height: size }}
    />
  );
}
